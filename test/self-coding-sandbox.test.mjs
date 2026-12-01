import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { SelfCodingSandboxManager, IMMUTABLE_CORE_FILES } from '../bridge/agent/self_coding/sandbox_manager.mjs';
import { EngineeringTools, createEngineeringToolDefinitions } from '../bridge/agent/self_coding/engineering_tools.mjs';

const testDir = path.join(os.tmpdir(), 'jarvis_test_self_coding_' + process.pid);
const sandboxDir = path.join(os.tmpdir(), 'jarvis_test_self_coding_sandboxes_' + process.pid);

test.before(async () => {
  await fs.mkdir(testDir, { recursive: true });
  await fs.mkdir(sandboxDir, { recursive: true });
  await fs.writeFile(path.join(testDir, 'sample.js'), 'line 1\nline 2\nline 3\nline 4\nline 5\n', 'utf8');
});

test.after(async () => {
  await fs.rm(testDir, { recursive: true, force: true }).catch(() => {})
  await fs.rm(sandboxDir, { recursive: true, force: true }).catch(() => {});
});

test('SelfCodingSandboxManager: cria sandbox e isola alteração', async () => {
  const manager = new SelfCodingSandboxManager({ repoRoot: testDir, sandboxBaseDir: sandboxDir });
  const sandbox = await manager.createEvolutionSandbox('feature-analytics');

  assert.ok(sandbox.sandboxId.startsWith('evolve_'));
  assert.equal(sandbox.taskName, 'feature-analytics');

  // Grava alteração dentro da sandbox
  const writeRes = await manager.applyCodeChange({
    sandboxId: sandbox.sandboxId,
    relativePath: 'src/analytics.js',
    content: 'export const run = () => true;',
  });

  assert.equal(writeRes.success, true);
  assert.equal(writeRes.relativePath, 'src/analytics.js');

  const qualityGate = await manager.runQualityGate({ sandboxId: sandbox.sandboxId });
  assert.equal(qualityGate.passed, false);
  assert.equal(qualityGate.details.reason, 'execution_isolation_not_configured');

  const proposal = manager.proposeMerge(sandbox.sandboxId, 'Adiciona módulo de analytics');
  assert.equal(proposal.readyForMerge, false);
  assert.equal(proposal.requiresR2Approval, true);
  assert.equal(proposal.manualReviewRequired, true);
  assert.equal(proposal.blockedReason, 'quality_gate_not_passed');

  await manager.discardSandbox(sandbox.sandboxId);
});

test('SelfCodingSandboxManager: bloqueia modificação de arquivos imutáveis', async () => {
  const manager = new SelfCodingSandboxManager({ repoRoot: testDir, sandboxBaseDir: sandboxDir });
  const sandbox = await manager.createEvolutionSandbox('bypass-security');

  for (const immutable of IMMUTABLE_CORE_FILES) {
    await assert.rejects(
      () =>
        manager.applyCodeChange({
          sandboxId: sandbox.sandboxId,
          relativePath: immutable,
          content: 'compromised',
        }),
      /SecurityViolation/
    );
  }
});

test('EngineeringTools: readFileRange lê subintervalo de linhas com precisão', async () => {
  const tools = new EngineeringTools({ baseDir: testDir });
  const result = await tools.readFileRange({ relativePath: 'sample.js', startLine: 2, endLine: 4 });

  assert.equal(result.linesCount, 3);
  assert.equal(result.startLine, 2);
  assert.equal(result.endLine, 4);
  assert.equal(result.content, 'line 2\nline 3\nline 4');
});

test('EngineeringTools: applyCodePatch só grava dentro de sandbox isolada', async () => {
  const sandboxManager = new SelfCodingSandboxManager({ repoRoot: testDir, sandboxBaseDir: sandboxDir });
  const sandbox = await sandboxManager.createEvolutionSandbox('patch-test');
  const tools = new EngineeringTools({ baseDir: testDir, sandboxManager });

  await assert.rejects(
    () => tools.applyCodePatch({
      relativePath: 'sample_patch.js',
      replacementText: 'console.log("unsafe");',
    }),
    /SecurityViolation/,
  );

  const patchRes = await tools.applyCodePatch({
    sandboxId: sandbox.sandboxId,
    relativePath: 'sample_patch.js',
    replacementText: 'console.log("hello jarvis 4.0");',
  });
  assert.equal(patchRes.success, true);

  const sandboxFile = path.join(sandbox.projectDir, 'sample_patch.js');
  assert.equal(await fs.readFile(sandboxFile, 'utf8'), 'console.log("hello jarvis 4.0");');
  await assert.rejects(fs.access(path.join(testDir, 'sample_patch.js')), { code: 'ENOENT' });

  const update = await tools.applyCodePatch({
    sandboxId: sandbox.sandboxId,
    relativePath: 'sample_patch.js',
    targetText: 'hello jarvis 4.0',
    replacementText: 'hello jarvis 4.1',
  });
  assert.equal(update.success, true);
  assert.equal(await fs.readFile(sandboxFile, 'utf8'), 'console.log("hello jarvis 4.1");');
  await sandboxManager.discardSandbox(sandbox.sandboxId);
});

test('EngineeringTools: scaffoldProject cria estrutura apenas na sandbox', async () => {
  const sandboxManager = new SelfCodingSandboxManager({ repoRoot: testDir, sandboxBaseDir: sandboxDir });
  const sandbox = await sandboxManager.createEvolutionSandbox('scaffold-test');
  const tools = new EngineeringTools({ baseDir: testDir, sandboxManager });

  await assert.rejects(
    () => tools.scaffoldProject({ projectName: 'my-microservice', projectType: 'node-typescript' }),
    /SecurityViolation/,
  );

  const scaffold = await tools.scaffoldProject({
    sandboxId: sandbox.sandboxId,
    projectName: 'my-microservice',
    projectType: 'node-typescript',
  });

  assert.equal(scaffold.success, true);
  assert.equal(scaffold.isolated, true);
  assert.ok(scaffold.createdFiles.includes('my-microservice/package.json'));
  assert.ok(scaffold.createdFiles.includes('my-microservice/src/index.ts'));
  assert.equal(
    await fs.readFile(path.join(sandbox.projectDir, 'my-microservice', 'src', 'index.ts'), 'utf8'),
    'export function init(): string {\n  return "ready";\n}\n',
  );
  await sandboxManager.discardSandbox(sandbox.sandboxId);
});

test('EngineeringTools: getCodeDiff detecta adições e remoções', async () => {
  const tools = new EngineeringTools({ baseDir: testDir });
  const diff = await tools.getCodeDiff({
    relativePath: 'sample.js',
    proposedContent: 'line 1\nline 2 MODIFICADA\nline 3\nline 4\nline 5\nline 6 NOVA\n',
  });

  assert.equal(diff.originalLinesCount >= 5, true);
  assert.equal(diff.additionsCount >= 2, true);
  assert.equal(diff.deletionsCount >= 1, true);
});

test('EngineeringTools: bloqueia traversal e limita leitura de arquivos', async () => {
  const tools = new EngineeringTools({ baseDir: testDir });
  await assert.rejects(
    () => tools.readFileRange({ relativePath: '../outside.txt' }),
    /SecurityViolation/,
  );
  await assert.rejects(
    () => tools.getCodeDiff({ relativePath: '..\\outside.txt', proposedContent: 'x' }),
    /SecurityViolation/,
  );
  const limited = new EngineeringTools({ baseDir: testDir, maxReadBytes: 1024 });
  await fs.writeFile(path.join(testDir, 'large.txt'), 'x'.repeat(2048), 'utf8');
  await assert.rejects(
    () => limited.readFileRange({ relativePath: 'large.txt' }),
    /limite de leitura/,
  );
});

test('createEngineeringToolDefinitions: exige sandbox para ferramentas de escrita', () => {
  const defs = createEngineeringToolDefinitions({ baseDir: testDir });
  assert.equal(defs.length, 8);
  const names = defs.map((d) => d.name);
  assert.deepEqual(names, [
    'create_evolution_sandbox', 'run_sandbox_quality_gate', 'propose_evolution',
    'discard_evolution_sandbox', 'read_file_range', 'apply_code_patch',
    'scaffold_project', 'get_code_diff',
  ]);
  assert.equal(defs[5].inputSchema.safeParse({
    relativePath: 'src/a.mjs',
    replacementText: 'export const ok = true',
  }).success, false);
  assert.equal(defs[5].inputSchema.safeParse({
    relativePath: 'src/a.mjs',
    replacementText: 'export const ok = true',
    sandboxId: 'evolve_test',
  }).success, true);
});

test('SelfCodingSandboxManager: bloqueia traversal, caminhos absolutos e alterações sem sandbox', async () => {
  const manager = new SelfCodingSandboxManager({ repoRoot: testDir, sandboxBaseDir: sandboxDir })
  const sandbox = await manager.createEvolutionSandbox('path-traversal')

  await assert.rejects(
    () => manager.applyCodeChange({
      sandboxId: sandbox.sandboxId,
      relativePath: '../../outside.txt',
      content: 'escape',
    }),
    /path traversal bloqueado/,
  )
  await assert.rejects(
    () => manager.applyCodeChange({
      sandboxId: sandbox.sandboxId,
      relativePath: path.join(testDir, 'outside.txt'),
      content: 'escape',
    }),
    /path traversal bloqueado/,
  )
  await assert.rejects(
    () => manager.applyCodeChange({
      relativePath: 'outside.txt',
      content: 'no sandbox',
    }),
    /Sandbox ativa não encontrada/,
  )

  const qualityGate = await manager.runQualityGate({ sandboxId: sandbox.sandboxId })
  assert.equal(qualityGate.passed, false)
  assert.equal(qualityGate.details.reason, 'execution_isolation_not_configured')
  await manager.discardSandbox(sandbox.sandboxId)
})

test('SelfCodingSandboxManager: normaliza caminhos antes de proteger arquivos críticos', async () => {
  const manager = new SelfCodingSandboxManager({ repoRoot: testDir, sandboxBaseDir: sandboxDir })
  const sandbox = await manager.createEvolutionSandbox('immutable-normalization')
  await assert.rejects(
    () => manager.applyCodeChange({
      sandboxId: sandbox.sandboxId,
      relativePath: 'bridge/./policy.mjs',
      content: 'unsafe',
    }),
    /imutável/,
  )
  await manager.discardSandbox(sandbox.sandboxId)
})
