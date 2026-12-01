import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { createLogger, createCorrelationId, redactLogValue } from '../bridge/logger.mjs'
import { IsolatedQualityGateRunner } from '../bridge/agent/self_coding/isolated_runner.mjs'
import { SelfCodingSandboxManager } from '../bridge/agent/self_coding/sandbox_manager.mjs'

const tmpRoot = path.join(os.tmpdir(), 'jarvis_test_iso_' + process.pid)
const tmpSandboxes = path.join(os.tmpdir(), 'jarvis_test_iso_sb_' + process.pid)

test.before(async () => {
  await fs.mkdir(tmpRoot, { recursive: true })
  await fs.mkdir(tmpSandboxes, { recursive: true })
  await fs.writeFile(path.join(tmpRoot, 'package.json'), '{"name":"iso-test","type":"module"}\n', 'utf8')
})

test.after(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
  await fs.rm(tmpSandboxes, { recursive: true, force: true }).catch(() => {})
})

test('Logger estruturado: gera correlationId e redige segredos automaticamente', () => {
  const cid = createCorrelationId('turn')
  assert.match(cid, /^turn_[a-f0-9]{8}$/)

  const scrubbed = redactLogValue({
    apiKey: 'secret-value',
    text: 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test',
    gemini: 'AIzaSyD1234567890abcdefghijklmnopqrs',
  })
  assert.equal(scrubbed.apiKey, '[REDACTED]')
  assert.equal(scrubbed.text.includes('eyJhbGci'), false)
  assert.equal(scrubbed.gemini, '[REDACTED]')

  const log = createLogger('test-comp').child({ correlationId: cid })
  const rec = log.info('sample_event', { token: 'should-hide', ok: true })
  assert.equal(rec.correlationId, cid)
  assert.equal(rec.token, '[REDACTED]')
  assert.equal(rec.ok, true)
})

test('IsolatedQualityGateRunner: bloqueado por padrão e usa flags restritas quando Docker está habilitado', async () => {
  const disabledRunner = new IsolatedQualityGateRunner({ enabled: false })
  const detDisabled = await disabledRunner.detectBackend()
  assert.equal(detDisabled.available, false)
  assert.equal(detDisabled.reason, 'execution_isolation_not_configured')

  const calls = []
  const enabledRunner = new IsolatedQualityGateRunner({
    enabled: true,
    dockerImage: 'node:22-alpine',
    execFileImpl: async (cmd, args) => {
      calls.push({ cmd, args })
      return { stdout: 'ok', stderr: '' }
    },
  })

  const runRes = await enabledRunner.runInContainer({
    projectDir: tmpRoot,
    command: ['node', '--check', 'src/index.mjs'],
  })
  assert.equal(runRes.executed, true)
  assert.equal(runRes.passed, true)
  assert.equal(runRes.backend, 'docker_restricted')
  const runCall = calls.find((c) => c.args[0] === 'run')
  assert.ok(runCall.args.includes('--network=none'))
  assert.ok(runCall.args.includes('--cap-drop=ALL'))
  assert.ok(runCall.args.includes('--read-only'))
  assert.ok(runCall.args.includes('--memory=512m'))
})

test('SelfCodingSandboxManager: quality gate isolado e aplicação em novo branch Git sob R2', async () => {
  const gitCalls = []
  const mockRunner = new IsolatedQualityGateRunner({
    enabled: true,
    execFileImpl: async () => ({ stdout: 'syntax ok', stderr: '' }),
  })
  const manager = new SelfCodingSandboxManager({
    repoRoot: tmpRoot,
    sandboxBaseDir: tmpSandboxes,
    isolatedRunner: mockRunner,
    gitExec: async (cmd, args) => {
      gitCalls.push([cmd, ...args])
      if (args[0] === 'rev-parse') return { stdout: 'master\n', stderr: '' }
      return { stdout: '', stderr: '' }
    },
  })

  const sb = await manager.createEvolutionSandbox('feature-math')
  await manager.applyCodeChange({
    sandboxId: sb.sandboxId,
    relativePath: 'src/double.mjs',
    content: 'export const double = (n) => n * 2\n',
  })

  const gate = await manager.runQualityGate({ sandboxId: sb.sandboxId })
  assert.equal(gate.passed, true)
  assert.equal(gate.staticAudit.clean, true)
  assert.equal(gate.details.reason, 'isolated_container_passed')

  // Sem aprovação explícita deve rejeitar
  await assert.rejects(
    () => manager.applyApprovedProposalToBranch({ sandboxId: sb.sandboxId, userApproved: false }),
    /ApprovalRequired/,
  )

  // Com aprovação explícita cria novo branch (nunca master) e grava arquivo
  const applied = await manager.applyApprovedProposalToBranch({
    sandboxId: sb.sandboxId,
    userApproved: true,
  })
  assert.equal(applied.success, true)
  assert.equal(applied.baseBranch, 'master')
  assert.match(applied.branchName, /^jarvis\/proposal-feature-math-[a-f0-9]{6}$/)
  assert.ok(gitCalls.some((c) => c[1] === 'checkout' && c[2] === '-b' && c[3] === applied.branchName))
  const written = await fs.readFile(path.join(tmpRoot, 'src', 'double.mjs'), 'utf8')
  assert.equal(written, 'export const double = (n) => n * 2\n')

  await manager.discardSandbox(sb.sandboxId)
})
