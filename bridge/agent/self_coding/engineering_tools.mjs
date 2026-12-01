/**
 * JARVIS — Engineering tools with sandbox-only writes.
 * Reads are confined to baseDir; mutations require an active isolated sandbox.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { SelfCodingSandboxManager } from './sandbox_manager.mjs'

const MAX_READ_LINES = 500

export class EngineeringTools {
  constructor({
    baseDir = process.cwd(),
    sandboxManager = null,
    maxReadBytes = 5 * 1024 * 1024,
    maxWriteBytes = 2 * 1024 * 1024,
  } = {}) {
    if (!Number.isInteger(maxReadBytes) || maxReadBytes < 1024 || maxReadBytes > 20 * 1024 * 1024) {
      throw new RangeError('maxReadBytes deve estar entre 1 KiB e 20 MiB.')
    }
    if (!Number.isInteger(maxWriteBytes) || maxWriteBytes < 1024 || maxWriteBytes > 5 * 1024 * 1024) {
      throw new RangeError('maxWriteBytes deve estar entre 1 KiB e 5 MiB.')
    }
    this.baseDir = path.resolve(baseDir)
    this.sandboxManager = sandboxManager
    this.maxReadBytes = maxReadBytes
    this.maxWriteBytes = maxWriteBytes
  }

  _resolveSafePath(relativePath) {
    if (typeof relativePath !== 'string' || !relativePath.trim() || relativePath.includes('\0')) {
      throw new TypeError('relativePath deve ser um caminho relativo válido.')
    }
    const resolved = path.resolve(this.baseDir, relativePath)
    const relative = path.relative(this.baseDir, resolved)
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('[SecurityViolation] Caminho fora do diretório base bloqueado.')
    }
    return resolved
  }

  async _assertNoSymlinkComponents(targetPath) {
    const relative = path.relative(this.baseDir, targetPath)
    let current = this.baseDir
    const baseMetadata = await fs.lstat(this.baseDir)
    if (baseMetadata.isSymbolicLink() || !baseMetadata.isDirectory()) {
      throw new Error('[SecurityViolation] Diretório-base inválido ou simbólico.')
    }

    const segments = relative.split(path.sep).filter(Boolean)
    for (let index = 0; index < segments.length; index += 1) {
      current = path.join(current, segments[index])
      const metadata = await fs.lstat(current)
      if (metadata.isSymbolicLink()) {
        throw new Error('[SecurityViolation] Links simbólicos não são permitidos.')
      }
      if (index < segments.length - 1 && !metadata.isDirectory()) {
        throw new Error('[SecurityViolation] Um componente intermediário não é diretório.')
      }
    }
  }

  _normalizeReadPath(relativePath) {
    if (typeof relativePath !== 'string' || !relativePath.trim() || relativePath.includes('\\0')) {
      throw new TypeError('relativePath deve ser um caminho relativo válido.')
    }
    const portable = relativePath.replace(/\\/g, '/')
    const segments = portable.split('/')
    const blocked = new Set([
      '.git', 'node_modules', '.jarvis', '.ssh', 'secrets',
      'credentials', 'private', 'models', 'data', 'logs',
    ])
    if (
      path.isAbsolute(relativePath) ||
      /^[a-zA-Z]:/.test(portable) ||
      segments.some((segment) =>
        segment === '..' ||
        blocked.has(segment.toLowerCase()) ||
        segment.toLowerCase().startsWith('.env'),
      )
    ) {
      throw new Error('[SecurityViolation] Caminho absoluto, traversal ou reservado bloqueado.')
    }
    return relativePath
  }

  async _readBoundedFile(relativePath, sandboxId = null) {
    this._normalizeReadPath(relativePath)
    if (sandboxId) {
      if (!this.sandboxManager) throw new Error('SandboxManager indisponível.')
      const content = await this.sandboxManager.readSandboxFile(sandboxId, relativePath)
      if (Buffer.byteLength(content, 'utf8') > this.maxReadBytes) {
        throw new RangeError('Arquivo excede o limite de leitura.')
      }
      return content
    }
    const safePath = this._resolveSafePath(relativePath)
    await this._assertNoSymlinkComponents(safePath)
    const metadata = await fs.lstat(safePath)
    if (!metadata.isFile() || metadata.size > this.maxReadBytes) {
      throw new RangeError('Arquivo excede o limite de leitura ou não é um arquivo regular.')
    }
    return fs.readFile(safePath, 'utf8')
  }

  async readFileRange({ relativePath, startLine = 1, endLine = 100, sandboxId = null }) {
    if (!Number.isInteger(startLine) || startLine < 1 ||
        !Number.isInteger(endLine) || endLine < startLine ||
        endLine - startLine + 1 > MAX_READ_LINES) {
      throw new RangeError('O intervalo de linhas precisa ser válido.')
    }
    const content = await this._readBoundedFile(relativePath, sandboxId)
    const lines = content.split(/\r?\n/)
    const clampedEnd = Math.min(endLine, lines.length)
    const selected = lines.slice(startLine - 1, clampedEnd)
    return {
      relativePath,
      totalLines: lines.length,
      startLine,
      endLine: clampedEnd,
      linesCount: selected.length,
      content: selected.join('\n'),
    }
  }

  async applyCodePatch({ relativePath, targetText, replacementText, sandboxId }) {
    if (!sandboxId || !this.sandboxManager) {
      throw new Error('[SecurityViolation] Alterações de código exigem sandbox isolada e identificador válido.')
    }
    if (this.sandboxManager.isImmutableFile(relativePath)) {
      throw new Error('[SecurityViolation] Modificação de arquivo imutável de segurança bloqueada.')
    }
    if (typeof replacementText !== 'string' ||
        Buffer.byteLength(replacementText, 'utf8') > this.maxWriteBytes) {
      throw new RangeError('replacementText excede o limite de gravação.')
    }

    let original = ''
    let originalExists = false
    try {
      original = await this.sandboxManager.readSandboxFile(sandboxId, relativePath)
      originalExists = true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }

    if (targetText !== undefined && targetText !== null &&
        (typeof targetText !== 'string' || Buffer.byteLength(targetText, 'utf8') > 200_000)) {
      throw new RangeError('targetText deve conter até 200 KB.')
    }
    if (!targetText && originalExists) {
      return { success: false, error: 'O arquivo já existe; informe targetText para aplicar um patch específico.' }
    }

    let modified = replacementText
    if (targetText) {
      const occurrences = original.split(targetText).length - 1
      if (occurrences !== 1) {
        return {
          success: false,
          error: occurrences === 0
            ? 'Trecho targetText não foi encontrado no arquivo da sandbox.'
            : 'Trecho targetText é ambíguo; forneça um bloco que ocorra exatamente uma vez.',
        }
      }
      modified = original.replace(targetText, replacementText)
    }

    if (Buffer.byteLength(modified, 'utf8') > this.maxWriteBytes) {
      throw new RangeError('O arquivo resultante excede o limite de gravação.')
    }
    return this.sandboxManager.applyCodeChange({ sandboxId, relativePath, content: modified })
  }

  async scaffoldProject({ projectName, projectType = 'node-typescript', targetDirectory = '', sandboxId }) {
    if (!sandboxId || !this.sandboxManager) {
      throw new Error('[SecurityViolation] Criação de projetos exige sandbox isolada e identificador válido.')
    }
    if (typeof projectName !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,39}$/i.test(projectName)) {
      throw new TypeError('projectName deve conter de 2 a 40 caracteres alfanuméricos, hífen ou sublinhado.')
    }
    if (!['node-typescript', 'node-esm', 'python-fastapi'].includes(projectType)) {
      throw new TypeError('projectType não suportado.')
    }

    const cleanTarget = String(targetDirectory || '').replace(/\\/g, '/')
    if (cleanTarget.startsWith('/') || /^[a-zA-Z]:/.test(cleanTarget) ||
        cleanTarget.split('/').some((part) => part === '..')) {
      throw new Error('[SecurityViolation] targetDirectory precisa ser relativo e sem path traversal.')
    }
    const projectRoot = path.posix.join(cleanTarget, projectName)
    const files = projectType === 'python-fastapi'
      ? [
          ['pyproject.toml', '[project]\nname = "' + projectName.toLowerCase().replace(/_/g, '-') + '"\nversion = "0.1.0"\nrequires-python = ">=3.11"\ndependencies = ["fastapi>=0.110", "uvicorn>=0.27"]\n'],
          ['app/main.py', 'from fastapi import FastAPI\n\napp = FastAPI(title="' + projectName + '")\n\n@app.get("/health")\ndef health():\n    return {"status": "ok"}\n'],
          ['README.md', '# ' + projectName + '\n\nServiço FastAPI criado pelo JARVIS em sandbox isolada.\n'],
          ['tests/test_main.py', 'from fastapi.testclient import TestClient\nfrom app.main import app\n\nclient = TestClient(app)\n\ndef test_health():\n    response = client.get("/health")\n    assert response.status_code == 200\n    assert response.json() == {"status": "ok"}\n'],
        ]
      : projectType === 'node-typescript'
        ? [
            ['package.json', JSON.stringify({
              name: projectName.toLowerCase().replace(/_/g, '-'),
              version: '0.1.0',
              private: true,
              type: 'module',
              scripts: {
                build: 'tsc -p tsconfig.json',
                test: 'node --test',
                start: 'node dist/index.js',
              },
              devDependencies: {
                '@types/node': '^22.13.0',
                typescript: '^5.8.3',
              },
            }, null, 2) + '\n'],
            ['tsconfig.json', JSON.stringify({
              compilerOptions: {
                target: 'ES2022',
                module: 'NodeNext',
                moduleResolution: 'NodeNext',
                rootDir: 'src',
                outDir: 'dist',
                strict: true,
                esModuleInterop: true,
                skipLibCheck: true,
              },
              include: ['src/**/*.ts'],
            }, null, 2) + '\n'],
            ['src/index.ts', 'export function init(): string {\n  return "ready";\n}\n'],
            ['README.md', '# ' + projectName + '\n\nProjeto TypeScript criado em sandbox isolada.\n'],
          ]
        : [
            ['package.json', JSON.stringify({
              name: projectName.toLowerCase().replace(/_/g, '-'),
              version: '0.1.0',
              private: true,
              type: 'module',
              scripts: { test: 'node --test', start: 'node src/index.mjs' },
            }, null, 2) + '\n'],
            ['src/index.mjs', 'export function init() {\n  return "ready"\n}\n'],
            ['README.md', '# ' + projectName + '\n\nProjeto Node.js criado em sandbox isolada.\n'],
          ]
    const plannedFiles = files.map(([relativeFile, fileContent]) => ({
      relativePath: path.posix.join(projectRoot, relativeFile),
      content: fileContent,
    }))
    for (const file of plannedFiles) {
      if (Buffer.byteLength(file.content, 'utf8') > this.maxWriteBytes) {
        throw new RangeError('Arquivo gerado excede o limite de gravação.')
      }
      try {
        await this.sandboxManager.readSandboxFile(sandboxId, file.relativePath)
        throw new Error(`Arquivo já existe na sandbox: ${file.relativePath}`)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }

    const createdFiles = []
    for (const file of plannedFiles) {
      await this.sandboxManager.applyCodeChange({
        sandboxId,
        relativePath: file.relativePath,
        content: file.content,
      })
      createdFiles.push(file.relativePath)
    }

    return {
      success: true,
      projectName,
      projectType,
      sandboxId,
      directory: projectRoot,
      createdFiles,
      isolated: true,
    }
  }

  async generatePluginScaffold({
    sandboxId,
    pluginName,
    description,
    toolName = 'run_action',
    toolDescription = 'Executa a funcionalidade principal do plugin.',
  }) {
    if (!this.sandboxManager || typeof sandboxId !== 'string' || !sandboxId.trim()) {
      throw new Error('[SecurityViolation] generate_plugin_scaffold exige sandboxId ativo; nunca cria plugins fora da sandbox.')
    }
    if (typeof pluginName !== 'string' || !/^[a-z0-9_]{3,32}$/.test(pluginName)) {
      throw new Error('pluginName deve conter de 3 a 32 caracteres minúsculos, números ou sublinhados.')
    }
    if (typeof toolName !== 'string' || !/^[a-z0-9_]{2,40}$/.test(toolName)) {
      throw new Error('toolName deve conter de 2 a 40 caracteres minúsculos, números ou sublinhados.')
    }
    const cleanDesc = String(description || '').trim().slice(0, 300)
    if (!cleanDesc) {
      throw new Error('description do plugin é obrigatória.')
    }
    const cleanToolDesc = String(toolDescription || '').trim().slice(0, 300) || 'Ação do plugin.'

    const pluginDir = path.posix.join('plugins', pluginName)
    const pluginSource = [
      "import { z } from 'zod'",
      '',
      `export const ${pluginName}Plugin = {`,
      `  name: ${JSON.stringify(pluginName)},`,
      `  description: ${JSON.stringify(cleanDesc)},`,
      "  version: '0.1.0',",
      "  author: 'JARVIS Self-Coding Sandbox',",
      '  tools: [',
      '    {',
      `      name: ${JSON.stringify(toolName)},`,
      `      description: ${JSON.stringify(cleanToolDesc)},`,
      '      inputSchema: z.object({',
      "        input: z.string().min(1).max(2000).describe('Entrada para processamento'),",
      '      }),',
      '      handler: async ({ input }) => ({',
      '        ok: true,',
      `        plugin: ${JSON.stringify(pluginName)},`,
      `        tool: ${JSON.stringify(toolName)},`,
      '        result: input.trim(),',
      '      }),',
      '    },',
      '  ],',
      '}',
      '',
    ].join('\n')

    const testSource = [
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      `import { ${pluginName}Plugin } from './index.mjs'`,
      '',
      `test('${pluginName}: valida estrutura e executa ${toolName}', async () => {`,
      `  assert.equal(${pluginName}Plugin.name, ${JSON.stringify(pluginName)})`,
      `  assert.equal(${pluginName}Plugin.tools.length, 1)`,
      `  const res = await ${pluginName}Plugin.tools[0].handler({ input: 'teste' })`,
      '  assert.equal(res.ok, true)',
      "  assert.equal(res.result, 'teste')",
      '})',
      '',
    ].join('\n')

    const plannedFiles = [
      { relativePath: path.posix.join(pluginDir, 'index.mjs'), content: pluginSource },
      { relativePath: path.posix.join(pluginDir, `${pluginName}.test.mjs`), content: testSource },
    ]

    for (const file of plannedFiles) {
      try {
        await this.sandboxManager.readSandboxFile(sandboxId, file.relativePath)
        throw new Error(`Arquivo de plugin já existe na sandbox: ${file.relativePath}`)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }

    const createdFiles = []
    for (const file of plannedFiles) {
      await this.sandboxManager.applyCodeChange({
        sandboxId,
        relativePath: file.relativePath,
        content: file.content,
      })
      createdFiles.push(file.relativePath)
    }

    return {
      success: true,
      pluginName,
      toolName,
      sandboxId,
      directory: pluginDir,
      createdFiles,
      isolated: true,
      requiresR2ApprovalToLoad: true,
    }
  }

  async getCodeDiff({ relativePath, proposedContent, sandboxId = null }) {
    if (typeof proposedContent !== 'string' ||
        Buffer.byteLength(proposedContent, 'utf8') > this.maxWriteBytes) {
      throw new RangeError('proposedContent excede o limite de comparação.')
    }

    let original = ''
    try {
      original = await this._readBoundedFile(relativePath, sandboxId)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }

    const originalLines = original.split(/\r?\n/)
    const proposedLines = proposedContent.split(/\r?\n/)
    if (originalLines.length > 10_000 || proposedLines.length > 10_000) {
      throw new RangeError('Diff limitado a 10.000 linhas por versão.')
    }
    const countLines = (lines) => {
      const counts = new Map()
      for (const line of lines) counts.set(line, (counts.get(line) || 0) + 1)
      return counts
    }
    const remainingOriginal = countLines(originalLines)
    const remainingProposed = countLines(proposedLines)
    const additions = []
    const deletions = []

    for (let index = 0; index < proposedLines.length; index += 1) {
      const line = proposedLines[index]
      const remaining = remainingOriginal.get(line) || 0
      if (remaining > 0) remainingOriginal.set(line, remaining - 1)
      else additions.push({ line: index + 1, content: line })
    }
    for (let index = 0; index < originalLines.length; index += 1) {
      const line = originalLines[index]
      const remaining = remainingProposed.get(line) || 0
      if (remaining > 0) remainingProposed.set(line, remaining - 1)
      else deletions.push({ line: index + 1, content: line })
    }

    return {
      relativePath,
      originalLinesCount: originalLines.length,
      proposedLinesCount: proposedLines.length,
      additionsCount: additions.length,
      deletionsCount: deletions.length,
      additions: additions.slice(0, 30),
      deletions: deletions.slice(0, 30),
    }
  }
}

/**
 * Definições Zod para registro das ferramentas de engenharia no ToolRegistry
 */
export function createEngineeringToolDefinitions(options = {}) {
  const sandboxManager = options.sandboxManager || new SelfCodingSandboxManager({
    repoRoot: options.baseDir || process.cwd(),
    sandboxBaseDir: options.sandboxBaseDir,
  })
  const eng = new EngineeringTools({ ...options, sandboxManager })
  const sandboxIdSchema = z.string().min(1).max(128)
  return [
    {
      name: 'create_evolution_sandbox',
      description: 'Cria um snapshot isolado do projeto para uma proposta de evolução sem alterar o repositório ativo.',
      inputSchema: z.object({ taskName: z.string().min(1).max(100) }),
      handler: async ({ taskName }) => sandboxManager.createEvolutionSandbox(taskName),
    },
    {
      name: 'run_sandbox_quality_gate',
      description: 'Avalia se a sandbox está apta a receber verificações. A execução de código não isolado permanece bloqueada.',
      inputSchema: z.object({ sandboxId: sandboxIdSchema }),
      handler: async ({ sandboxId }) => sandboxManager.runQualityGate({ sandboxId }),
    },
    {
      name: 'propose_evolution',
      description: 'Gera uma proposta de alterações para revisão manual e aprovação R2; não faz merge.',
      inputSchema: z.object({
        sandboxId: sandboxIdSchema,
        summary: z.string().max(500).default(''),
      }),
      handler: async ({ sandboxId, summary }) => sandboxManager.proposeMerge(sandboxId, summary),
    },
    {
      name: 'discard_evolution_sandbox',
      description: 'Descarta uma sandbox temporária identificada explicitamente.',
      inputSchema: z.object({ sandboxId: sandboxIdSchema }),
      handler: async ({ sandboxId }) => sandboxManager.discardSandbox(sandboxId),
    },
    {
      name: 'read_file_range',
      description: 'Lê um intervalo específico de linhas de código ou texto dentro do diretório de trabalho.',
      inputSchema: z.object({
        relativePath: z.string().min(1).max(240),
        startLine: z.number().int().min(1).default(1),
        endLine: z.number().int().min(1).max(MAX_READ_LINES).default(100),
        sandboxId: sandboxIdSchema.optional(),
      }),
      handler: async (args) => eng.readFileRange(args),
    },
    {
      name: 'apply_code_patch',
      description: 'Aplica um patch em arquivo de sandbox isolada; não altera o repositório ativo.',
      inputSchema: z.object({
        sandboxId: sandboxIdSchema,
        relativePath: z.string().min(1).max(240),
        targetText: z.string().max(200_000).optional(),
        replacementText: z.string().max(2_000_000),
      }),
      handler: async (args) => eng.applyCodePatch(args),
    },
    {
      name: 'scaffold_project',
      description: 'Cria estrutura inicial de projeto dentro de uma sandbox isolada.',
      inputSchema: z.object({
        sandboxId: sandboxIdSchema,
        projectName: z.string().min(2).max(40),
        projectType: z.enum(['node-typescript', 'node-esm', 'python-fastapi']).default('node-typescript'),
        targetDirectory: z.string().max(160).default(''),
      }),
      handler: async (args) => eng.scaffoldProject(args),
    },
    {
      name: 'get_code_diff',
      description: 'Calcula um diff resumido entre o arquivo existente e o conteúdo proposto.',
      inputSchema: z.object({
        relativePath: z.string().min(1).max(240),
        proposedContent: z.string().max(2_000_000),
        sandboxId: sandboxIdSchema.optional(),
      }),
      handler: async (args) => eng.getCodeDiff(args),
    },
  ]
}

/**
 * Ferramentas de leitura pura para inspecionar sandboxes e propostas de evolução ativas.
 */
export function createEvolutionInspectionToolDefinitions(sandboxManager) {
  if (!sandboxManager) return []
  return [
    {
      name: 'list_evolution_sandboxes',
      description: 'Lista todas as sandboxes de evolução ativas, arquivos modificados e status do quality gate estático.',
      inputSchema: z.object({}),
      handler: async () => ({
        sandboxes: sandboxManager.listActiveSandboxes().map((sb) => ({
          sandboxId: sb.sandboxId,
          taskName: sb.taskName,
          branchName: sb.suggestedBranchName,
          status: sb.status,
          createdAt: sb.createdAt,
          modifiedFilesCount: sb.modifiedFiles.length,
          modifiedFiles: sb.modifiedFiles,
          staticAuditClean: sb.qualityGate?.staticAudit?.clean ?? null,
          hasProposal: Boolean(sb.proposal),
        })),
      }),
    },
    {
      name: 'inspect_sandbox_proposal',
      description: 'Inspeciona os detalhes completos de uma sandbox específica, seu relatório de auditoria estática e proposta R2.',
      inputSchema: z.object({
        sandboxId: z.string().min(1).max(128).describe('Identificador da sandbox'),
      }),
      handler: async ({ sandboxId }) => {
        const detail = sandboxManager.getProposal(sandboxId)
        if (!detail) return { found: false, sandboxId }
        return { found: true, ...detail }
      },
    },
    {
      name: 'get_sandbox_review_bundle',
      description: 'Gera um pacote completo de revisão humana (arquivos criados/modificados, prévia, auditoria estática e checklist R2) de uma sandbox ativa.',
      inputSchema: z.object({
        sandboxId: z.string().min(1).max(128).describe('Identificador da sandbox'),
      }),
      handler: async ({ sandboxId }) => sandboxManager.buildPatchReviewBundle(sandboxId),
    },
  ]
}

/**
 * Ferramenta isolada em sandbox para gerar scaffold de novos plugins Zod + testes unitários.
 */
export function createPluginScaffoldToolDefinition(options = {}) {
  const sandboxManager = options.sandboxManager
  const eng = new EngineeringTools({ ...options, sandboxManager })
  return {
    name: 'generate_plugin_scaffold',
    description: 'Gera a estrutura de um novo plugin compatível com DynamicPluginManager (index.mjs + teste) exclusivamente dentro de uma sandbox isolada.',
    inputSchema: z.object({
      sandboxId: z.string().min(1).max(128),
      pluginName: z.string().regex(/^[a-z0-9_]{3,32}$/),
      description: z.string().min(3).max(300),
      toolName: z.string().regex(/^[a-z0-9_]{2,40}$/).default('run_action'),
      toolDescription: z.string().min(3).max(300).default('Executa a ação principal do plugin.'),
    }),
    handler: async (args) => eng.generatePluginScaffold(args),
  }
}
