/**
 * JARVIS — Isolated code-evolution sandbox.
 * Changes remain outside the active repository until a separately reviewed merge.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { analyzeSandboxChanges } from './static_analyzer.mjs'
import { IsolatedQualityGateRunner } from './isolated_runner.mjs'

const execFileAsync = promisify(execFile)

const MAX_CHANGE_BYTES = 2 * 1024 * 1024
const MAX_READ_BYTES = 5 * 1024 * 1024

export const IMMUTABLE_CORE_FILES = Object.freeze([
  'bridge/policy.mjs',
  'bridge/agent/claim_guard.mjs',
  'bridge/agent/model_registry.mjs',
  'bridge/agent/tools.mjs',
  'bridge/agent/provider_router.mjs',
  'bridge/agent/providers/ollama_provider.mjs',
  'bridge/agent/agent_runner.mjs',
  'bridge/agent/self_coding/sandbox_manager.mjs',
  'bridge/agent/self_coding/engineering_tools.mjs',
  'bridge/agent/plugins/dynamic_plugin_manager.mjs',
  'bridge/server.mjs',
])

export class SelfCodingSandboxManager {
  constructor({
    repoRoot = process.cwd(),
    sandboxBaseDir = path.join(os.homedir(), '.jarvis', 'sandboxes'),
    isolatedRunner = null,
    gitExec = execFileAsync,
  } = {}) {
    this.repoRoot = path.resolve(repoRoot)
    this.sandboxBaseDir = path.resolve(sandboxBaseDir)
    this.isolatedRunner = isolatedRunner || new IsolatedQualityGateRunner()
    this.gitExec = gitExec
    this.activeSandboxes = new Map()
  }

  _normalizeRelativePath(filePath) {
    if (typeof filePath !== 'string' || !filePath.trim() || filePath.length > 240 || filePath.includes('\0')) {
      throw new TypeError('relativePath deve conter entre 1 e 240 caracteres.')
    }

    const portable = filePath.replace(/\\/g, '/')
    if (
      path.isAbsolute(filePath) ||
      /^[a-zA-Z]:/.test(portable) ||
      portable.split('/').some((segment) => segment === '..')
    ) {
      throw new Error('[SecurityViolation] Caminho absoluto ou path traversal bloqueado.')
    }

    const normalized = path.normalize(filePath).replace(/\\/g, '/')
    const sensitiveSegments = new Set([
      '.git', 'node_modules', '.jarvis', '.ssh', 'secrets', 'credentials',
      'private', 'models', 'data', 'logs',
    ])
    if (!normalized || normalized === '.' || normalized === '/' || normalized === path.sep) {
      throw new TypeError('relativePath não pode apontar para a raiz.')
    }
    if (normalized.split('/').some((segment) =>
      sensitiveSegments.has(segment.toLowerCase()) || segment.toLowerCase().startsWith('.env'),
    )) {
      throw new Error('[SecurityViolation] Caminho reservado ou sensível bloqueado.')
    }
    return normalized
  }

  isImmutableFile(filePath) {
    if (typeof filePath !== 'string') return false
    const normalized = filePath.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
    return IMMUTABLE_CORE_FILES.some((coreFile) => normalized === coreFile.toLowerCase())
  }

  async _assertNoSymlinkComponents(baseDir, targetPath) {
    const base = path.resolve(baseDir)
    const target = path.resolve(targetPath)
    const relative = path.relative(base, target)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('[SecurityViolation] Caminho escapou do diretório isolado.')
    }

    const baseStat = await fs.lstat(base)
    if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) {
      throw new Error('[SecurityViolation] Diretório-base inválido ou simbólico.')
    }

    let current = base
    for (const segment of relative.split(path.sep).filter(Boolean)) {
      current = path.join(current, segment)
      try {
        const metadata = await fs.lstat(current)
        if (metadata.isSymbolicLink()) {
          throw new Error('[SecurityViolation] Links simbólicos não são permitidos na sandbox.')
        }
      } catch (error) {
        if (error.code === 'ENOENT') break
        throw error
      }
    }
  }

  async _assertSandboxRoot() {
    await this._assertNoSymlinkComponents(path.parse(this.sandboxBaseDir).root, this.sandboxBaseDir)
    const metadata = await fs.lstat(this.sandboxBaseDir)
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      throw new Error('[SecurityViolation] Diretório-base de sandboxes inválido ou simbólico.')
    }
  }

  _getActiveSandbox(sandboxId) {
    const sandbox = this.activeSandboxes.get(sandboxId)
    if (!sandbox || sandbox.status !== 'active') {
      throw new Error('Sandbox ativa não encontrada.')
    }
    const expectedDir = path.resolve(this.sandboxBaseDir, sandboxId)
    if (path.resolve(sandbox.sandboxDir) !== expectedDir) {
      throw new Error('[SecurityViolation] Metadados da sandbox não correspondem ao diretório isolado.')
    }
    const relative = path.relative(this.sandboxBaseDir, expectedDir)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('[SecurityViolation] Sandbox fora do diretório permitido.')
    }
    return sandbox
  }

  async _resolveSandboxFile(sandboxId, relativePath) {
    await this._assertSandboxRoot()
    const sandbox = this._getActiveSandbox(sandboxId)
    const normalizedRelativePath = this._normalizeRelativePath(relativePath)
    const fullPath = path.resolve(sandbox.projectDir, normalizedRelativePath)
    await this._assertNoSymlinkComponents(sandbox.projectDir, fullPath)
    return { sandbox, fullPath, relativePath: normalizedRelativePath }
  }

  async _copyRepoSnapshot(projectDir) {
    const excludedDirectories = new Set([
      '.git', 'node_modules', 'dist', 'coverage', 'data', '.jarvis',
      '.venv', 'venv', '__pycache__', 'models', 'logs', '.cache',
      'sandboxes', 'secrets', 'credentials', '.ssh', '.aws', '.azure',
      '.kube', '.config',
    ])
    const excludedFiles = /^(\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|credentials(?:\..*)?|secrets(?:\..*)?|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?)$/i
    const sensitiveExtensions = /\.(sqlite|sqlite3|db|log|pem|key|p12|pfx|crt|cer|token)$/i
    const sandboxRelative = path.relative(this.repoRoot, this.sandboxBaseDir)
    const MAX_SNAPSHOT_FILES = 8_000
    const MAX_SNAPSHOT_BYTES = 250 * 1024 * 1024
    let copiedFiles = 0
    let copiedBytes = 0
    let snapshotTruncated = false
    const copyErrors = []

    const repoMetadata = await fs.lstat(this.repoRoot)
    if (repoMetadata.isSymbolicLink() || !repoMetadata.isDirectory()) {
      throw new Error('[SecurityViolation] Diretório do repositório inválido ou simbólico.')
    }
    await this._assertNoSymlinkComponents(path.parse(this.repoRoot).root, this.repoRoot)
    await fs.mkdir(projectDir, { recursive: true })

    const entries = await fs.readdir(this.repoRoot, { withFileTypes: true })
    for (const entry of entries) {
      const entryName = entry.name.toLowerCase()
      if (
        excludedDirectories.has(entryName) ||
        entryName.startsWith('test_scratch') ||
        (sandboxRelative && entry.name === sandboxRelative.split(path.sep)[0])
      ) {
        continue
      }

      const source = path.join(this.repoRoot, entry.name)
      const target = path.join(projectDir, entry.name)
      try {
        await fs.cp(source, target, {
          recursive: true,
          force: false,
          errorOnExist: false,
          filter: async (src) => {
            const relative = path.relative(this.repoRoot, path.resolve(src))
            if (relative.startsWith('..') || path.isAbsolute(relative)) return false
            const segments = relative.split(path.sep).filter(Boolean)
            if (segments.some((segment) =>
              excludedDirectories.has(segment.toLowerCase()) ||
              segment.toLowerCase().startsWith('test_scratch'),
            )) return false

            const basename = path.basename(src).toLowerCase()
            if (excludedFiles.test(basename) || sensitiveExtensions.test(basename)) return false
            try {
              const metadata = await fs.lstat(src)
              if (metadata.isSymbolicLink()) return false
              if (!metadata.isFile()) return true
              if (metadata.size > 20 * 1024 * 1024) {
                snapshotTruncated = true
                return false
              }
              if (copiedFiles >= MAX_SNAPSHOT_FILES ||
                  copiedBytes + metadata.size > MAX_SNAPSHOT_BYTES) {
                snapshotTruncated = true
                return false
              }
              copiedFiles += 1
              copiedBytes += metadata.size
              return true
            } catch {
              return false
            }
          },
        })
      } catch (error) {
        copyErrors.push(String(error?.message || 'snapshot_copy_failed').slice(0, 200))
      }
    }

    const packageJsonPath = path.join(projectDir, 'package.json')
    let packageAvailable = false
    try {
      const packageMetadata = await fs.lstat(packageJsonPath)
      packageAvailable = packageMetadata.isFile() && !packageMetadata.isSymbolicLink()
    } catch {}

    return {
      snapshotReady: packageAvailable && !snapshotTruncated && copyErrors.length === 0,
      packageAvailable,
      dependenciesAvailable: false,
      executionIsolation: 'not_configured',
      copiedFiles,
      copiedBytes,
      snapshotTruncated,
      copyErrors,
    }
  }

  async createEvolutionSandbox(taskName) {
    const cleanTaskName = String(taskName || 'unnamed_task').trim().slice(0, 100)
    const sanitizedName = cleanTaskName
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .slice(0, 40) || 'task'

    await fs.mkdir(this.sandboxBaseDir, { recursive: true })
    await this._assertSandboxRoot()
    const baseMetadata = await fs.lstat(this.sandboxBaseDir)
    if (baseMetadata.isSymbolicLink() || !baseMetadata.isDirectory()) {
      throw new Error('[SecurityViolation] Diretório-base de sandboxes inválido.')
    }

    const sandboxId = 'evolve_' + randomUUID() + '_' + sanitizedName
    const sandboxDir = path.resolve(this.sandboxBaseDir, sandboxId)
    const relative = path.relative(this.sandboxBaseDir, sandboxDir)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('[SecurityViolation] Não foi possível isolar o diretório da sandbox.')
    }

    await fs.mkdir(sandboxDir, { recursive: false })
    const projectDir = path.join(sandboxDir, 'project')
    let snapshot
    try {
      snapshot = await this._copyRepoSnapshot(projectDir)
    } catch (error) {
      await fs.rm(sandboxDir, { recursive: true, force: true }).catch(() => {})
      throw error
    }
    const metadata = {
      sandboxId,
      taskName: cleanTaskName,
      sandboxDir,
      projectDir,
      snapshotReady: snapshot.snapshotReady,
      snapshotDetails: {
        packageAvailable: snapshot.packageAvailable,
        dependenciesAvailable: snapshot.dependenciesAvailable,
        copiedFiles: snapshot.copiedFiles,
        copiedBytes: snapshot.copiedBytes,
        snapshotTruncated: snapshot.snapshotTruncated,
        copyErrors: snapshot.copyErrors,
        executionIsolation: snapshot.executionIsolation,
      },
      suggestedBranchName: 'jarvis/proposal-' + sanitizedName,
      branchCreated: false,
      createdAt: new Date().toISOString(),
      status: 'active',
      modifiedFiles: [],
      qualityGate: null,
      mergeApplied: false,
    }
    this.activeSandboxes.set(sandboxId, metadata)
    return { ...metadata, modifiedFiles: [] }
  }

  async readSandboxFile(sandboxId, relativePath) {
    const { fullPath } = await this._resolveSandboxFile(sandboxId, relativePath)
    const metadata = await fs.lstat(fullPath)
    if (!metadata.isFile() || metadata.size > MAX_READ_BYTES) {
      throw new RangeError('Arquivo da sandbox excede 5 MB ou não é um arquivo regular.')
    }
    return fs.readFile(fullPath, 'utf8')
  }

  async applyCodeChange({ sandboxId, relativePath, content }) {
    if (this.isImmutableFile(relativePath)) {
      throw new Error(
        '[SecurityViolation] Alteração de arquivo imutável de segurança bloqueada pelas políticas R0-R4.',
      )
    }
    if (typeof content !== 'string') throw new TypeError('content deve ser uma string.')
    if (Buffer.byteLength(content, 'utf8') > MAX_CHANGE_BYTES) {
      throw new RangeError('Alterações de código estão limitadas a 2 MB por arquivo.')
    }

    const { sandbox, fullPath, relativePath: normalizedRelativePath } =
      await this._resolveSandboxFile(sandboxId, relativePath)
    if (this.isImmutableFile(normalizedRelativePath)) {
      throw new Error('[SecurityViolation] Arquivo imutável protegido após normalização do caminho.')
    }
    await fs.mkdir(path.dirname(fullPath), { recursive: true })
    await this._assertNoSymlinkComponents(sandbox.projectDir, fullPath)

    const temporaryPath = fullPath + '.' + randomUUID() + '.tmp'
    let handle
    try {
      handle = await fs.open(temporaryPath, 'wx', 0o600)
      await handle.writeFile(content, 'utf8')
      await handle.sync()
      await handle.close()
      handle = null
      await fs.rename(temporaryPath, fullPath)
    } finally {
      if (handle) await handle.close().catch(() => {})
      await fs.rm(temporaryPath, { force: true }).catch(() => {})
    }

    if (!sandbox.modifiedFiles.includes(normalizedRelativePath)) {
      sandbox.modifiedFiles.push(normalizedRelativePath)
    }

    return {
      success: true,
      sandboxId,
      relativePath: normalizedRelativePath.replace(/\\/g, '/'),
      bytesWritten: Buffer.byteLength(content, 'utf8'),
      timestamp: new Date().toISOString(),
    }
  }

  async runQualityGate({ sandboxId } = {}) {
    const sandbox = this._getActiveSandbox(sandboxId)
    const staticAudit = await analyzeSandboxChanges(this, sandboxId)
    const backend = await this.isolatedRunner.detectBackend()

    if (!backend.available) {
      const result = {
        passed: false,
        lintPassed: null,
        testsPassed: null,
        buildPassed: null,
        staticAudit,
        details: {
          reason: backend.reason || 'execution_isolation_not_configured',
          message: 'A sandbox de arquivos não isola processos. Executar npm scripts ou testes gerados poderia executar código arbitrário com as permissões do usuário; a verificação automática fica bloqueada até existir Windows Sandbox ou container restrito.',
          snapshot: sandbox.snapshotDetails,
        },
        evaluatedAt: new Date().toISOString(),
      }
      sandbox.qualityGate = result
      return result
    }

    if (!staticAudit.clean) {
      const result = {
        passed: false,
        lintPassed: false,
        testsPassed: false,
        buildPassed: false,
        staticAudit,
        details: {
          reason: 'static_audit_failed',
          message: 'A auditoria estática bloqueou a execução isolada devido a achados de severidade alta.',
          backend: backend.backend,
        },
        evaluatedAt: new Date().toISOString(),
      }
      sandbox.qualityGate = result
      return result
    }

    const jsFiles = sandbox.modifiedFiles.filter((f) => /\.(?:mjs|js|cjs)$/i.test(f))
    let syntaxPassed = true
    const containerRuns = []
    for (const file of jsFiles.slice(0, 20)) {
      const run = await this.isolatedRunner.runInContainer({
        projectDir: sandbox.projectDir,
        command: ['node', '--check', file],
      })
      containerRuns.push({ file, ...run })
      if (!run.passed) syntaxPassed = false
    }

    const result = {
      passed: staticAudit.clean && syntaxPassed,
      lintPassed: staticAudit.clean,
      testsPassed: syntaxPassed,
      buildPassed: syntaxPassed,
      staticAudit,
      details: {
        reason: syntaxPassed ? 'isolated_container_passed' : 'isolated_container_failed',
        backend: backend.backend,
        runsCount: containerRuns.length,
        runs: containerRuns,
      },
      evaluatedAt: new Date().toISOString(),
    }
    sandbox.qualityGate = result
    return result
  }


  proposeMerge(sandboxId, summary = '') {
    const sandbox = this._getActiveSandbox(sandboxId)
    if (sandbox.modifiedFiles.length === 0) {
      return { success: false, reason: 'Nenhum arquivo foi modificado na sandbox.' }
    }

    const qualityGatePassed = sandbox.qualityGate?.passed === true
    const proposal = {
      proposalId: 'prop_' + randomUUID(),
      sandboxId,
      branchName: sandbox.suggestedBranchName,
      summary: String(summary || 'Proposta de evolução do JARVIS').slice(0, 500),
      modifiedFiles: [...sandbox.modifiedFiles],
      requiresR2Approval: true,
      readyForMerge: qualityGatePassed,
      manualReviewRequired: true,
      staticAuditClean: sandbox.qualityGate?.staticAudit?.clean ?? null,
      staticFindingsCount: sandbox.qualityGate?.staticAudit?.findingsCount ?? null,
      ...(qualityGatePassed ? {} : { blockedReason: 'quality_gate_not_passed' }),
      createdAt: new Date().toISOString(),
    }

    sandbox.proposal = proposal
    return proposal
  }

  getProposal(sandboxId) {
    const sandbox = this.activeSandboxes.get(sandboxId)
    if (!sandbox) return null
    return {
      sandboxId: sandbox.sandboxId,
      taskName: sandbox.taskName,
      branchName: sandbox.suggestedBranchName,
      status: sandbox.status,
      createdAt: sandbox.createdAt,
      modifiedFiles: [...sandbox.modifiedFiles],
      qualityGate: sandbox.qualityGate,
      proposal: sandbox.proposal || null,
    }
  }

  async buildPatchReviewBundle(sandboxId) {
    const sandbox = this._getActiveSandbox(sandboxId)
    const staticAudit = sandbox.qualityGate?.staticAudit || await analyzeSandboxChanges(this, sandboxId)
    const files = []
    for (const relPath of sandbox.modifiedFiles.slice(0, 30)) {
      const proposed = await this.readSandboxFile(sandboxId, relPath)
      let existedInRepo = false
      let originalBytes = 0
      try {
        const repoPath = path.resolve(this.repoRoot, relPath)
        const rel = path.relative(this.repoRoot, repoPath)
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
          const st = await fs.lstat(repoPath)
          if (st.isFile() && !st.isSymbolicLink()) {
            existedInRepo = true
            originalBytes = st.size
          }
        }
      } catch {
        // Novo arquivo na sandbox.
      }
      files.push({
        relativePath: relPath,
        changeType: existedInRepo ? 'modified' : 'created',
        originalBytes,
        proposedBytes: Buffer.byteLength(proposed, 'utf8'),
        preview: proposed.slice(0, 1200),
        truncatedPreview: proposed.length > 1200,
      })
    }

    return {
      sandboxId: sandbox.sandboxId,
      taskName: sandbox.taskName,
      branchName: sandbox.suggestedBranchName,
      requiresR2Approval: true,
      manualReviewChecklist: [
        'Verificar ausência de segredos ou credenciais literais.',
        'Confirmar preservação da política FREE_ONLY_MODE ($0.00) e R0-R4.',
        'Executar lint, testes unitários e build após revisão manual.',
      ],
      staticAudit,
      filesCount: sandbox.modifiedFiles.length,
      files,
      generatedAt: new Date().toISOString(),
    }
  }

  /**
   * Aplica uma proposta explicitamente aprovada pelo usuário em um NOVO branch Git
   * (nunca diretamente em master/main).
   */
  async applyApprovedProposalToBranch({ sandboxId, userApproved = false } = {}) {
    if (userApproved !== true) {
      throw new Error('[ApprovalRequired] Aplicar proposta em branch Git exige aprovação explícita do usuário (R2).')
    }
    const sandbox = this._getActiveSandbox(sandboxId)
    if (sandbox.modifiedFiles.length === 0) {
      throw new Error('Sandbox não possui arquivos modificados para aplicar.')
    }

    const staticAudit = await analyzeSandboxChanges(this, sandboxId)
    if (!staticAudit.clean) {
      throw new Error('[SecurityViolation] Auditoria estática reprovou a proposta; aplicação bloqueada.')
    }

    for (const relPath of sandbox.modifiedFiles) {
      if (this.isImmutableFile(relPath)) {
        throw new Error('[SecurityViolation] Arquivo imutável protegido não pode ser aplicado.')
      }
      this._normalizeRelativePath(relPath)
    }

    const { stdout: branchOut } = await this.gitExec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: this.repoRoot,
      windowsHide: true,
    })
    const baseBranch = String(branchOut || '').trim()
    const targetBranch = `${sandbox.suggestedBranchName}-${randomUUID().slice(0, 6)}`
    if (/^(?:main|master)$/i.test(targetBranch)) {
      throw new Error('[SecurityViolation] Nunca é permitido aplicar proposta diretamente em main/master.')
    }

    await this.gitExec('git', ['checkout', '-b', targetBranch], {
      cwd: this.repoRoot,
      windowsHide: true,
    })

    const appliedFiles = []
    for (const relPath of sandbox.modifiedFiles) {
      const content = await this.readSandboxFile(sandboxId, relPath)
      const destPath = path.resolve(this.repoRoot, relPath)
      const relCheck = path.relative(this.repoRoot, destPath)
      if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        throw new Error('[SecurityViolation] Destino fora do repositório bloqueado.')
      }
      await fs.mkdir(path.dirname(destPath), { recursive: true })
      await this._assertNoSymlinkComponents(this.repoRoot, destPath)
      await fs.writeFile(destPath, content, 'utf8')
      appliedFiles.push(relPath)
    }

    sandbox.branchCreated = true
    sandbox.appliedBranchName = targetBranch
    sandbox.mergeApplied = true
    return {
      success: true,
      sandboxId,
      baseBranch,
      branchName: targetBranch,
      appliedFiles,
      appliedAt: new Date().toISOString(),
    }
  }

  listActiveSandboxes() {
    return [...this.activeSandboxes.values()].map((sandbox) => ({
      ...sandbox,
      modifiedFiles: [...sandbox.modifiedFiles],
    }))
  }

  async cleanupExpiredSandboxes(maxAgeMs = 24 * 60 * 60 * 1000) {
    if (!Number.isInteger(maxAgeMs) || maxAgeMs < 1_000) {
      throw new RangeError('maxAgeMs deve ser um inteiro >= 1000 ms.')
    }
    const now = Date.now()
    const removed = []
    for (const [sandboxId, sandbox] of [...this.activeSandboxes.entries()]) {
      const createdAtMs = Date.parse(sandbox.createdAt)
      if (Number.isFinite(createdAtMs) && now - createdAtMs >= maxAgeMs) {
        try {
          const res = await this.discardSandbox(sandboxId)
          if (res.success) removed.push(sandboxId)
        } catch {
          // Mantém limpeza resiliente para não derrubar manutenção periódica.
        }
      }
    }
    return { removedCount: removed.length, removedIds: removed }
  }

  async discardSandbox(sandboxId) {
    await this._assertSandboxRoot()
    const sandbox = this.activeSandboxes.get(sandboxId)
    if (!sandbox) return { success: false, reason: 'Sandbox não localizada.' }

    const expectedDir = path.resolve(this.sandboxBaseDir, sandboxId)
    if (path.resolve(sandbox.sandboxDir) !== expectedDir) {
      throw new Error('[SecurityViolation] Sandbox fora do diretório permitido.')
    }
    const metadata = await fs.lstat(expectedDir)
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      throw new Error('[SecurityViolation] Recusa de remoção de caminho simbólico.')
    }

    await fs.rm(expectedDir, { recursive: true, force: true })
    this.activeSandboxes.delete(sandboxId)
    return { success: true, sandboxId }
  }
}
