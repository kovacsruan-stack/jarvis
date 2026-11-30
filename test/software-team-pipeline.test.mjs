import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { SoftwareEngineeringTeam } from '../bridge/agent/self_coding/software_team_pipeline.mjs';
import { SelfCodingSandboxManager } from '../bridge/agent/self_coding/sandbox_manager.mjs';

const testDir = path.resolve('test_scratch_team');

test.before(async () => {
  await fs.mkdir(testDir, { recursive: true });
});

test.after(async () => {
  await fs.rm(testDir, { recursive: true, force: true }).catch(() => {});
});

test('SoftwareEngineeringTeam: conduz ciclo completo (Planejamento -> Dev -> Auditoria)', async () => {
  const sandboxManager = new SelfCodingSandboxManager({
    repoRoot: testDir,
    sandboxBaseDir: path.join(testDir, 'sandboxes'),
  });

  const team = new SoftwareEngineeringTeam({ sandboxManager });

  const executedAgents = [];
  const result = await team.developFeature({
    taskDescription: 'Criar microserviço de relatórios financeiros',
    executeAgentTurn: async (agent, prompt) => {
      executedAgents.push(agent.name);
      return { text: `Resposta gerada por ${agent.name} para: ${prompt.slice(0, 30)}` };
    },
  });

  assert.equal(result.success, false);
  assert.equal(result.completed, true);
  assert.equal(result.status, 'planning_only');
  assert.equal(result.implementationProduced, false);
  assert.equal(result.phasesCount, 3);
  assert.deepEqual(executedAgents, ['Jarvis Planner', 'Jarvis Developer', 'Jarvis Analyst']);
  assert.equal(result.qualityGate.passed, false);
  assert.equal(result.readyForUserApproval, false);
});

test('SoftwareEngineeringTeam não simula execução quando não há agente conectado', async () => {
  const team = new SoftwareEngineeringTeam()
  await assert.rejects(
    () => team.developFeature({ taskDescription: 'Criar uma API' }),
    /executeAgentTurn é obrigatório/,
  )
})
