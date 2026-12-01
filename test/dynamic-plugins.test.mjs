import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { DynamicPluginManager, createPluginToolDefinitions } from '../bridge/agent/plugins/dynamic_plugin_manager.mjs';
import { ToolRegistry } from '../bridge/agent/tools.mjs';
import { z } from 'zod';

const testDir = path.join(os.tmpdir(), 'jarvis_test_plugins_' + process.pid);

test.before(async () => {
  await fs.mkdir(testDir, { recursive: true });
});

test.after(async () => {
  await fs.rm(testDir, { recursive: true, force: true }).catch(() => {});
});

test('DynamicPluginManager: carrega, executa e descarrega plugin com hot-reload', async () => {
  const toolRegistry = new ToolRegistry({ allowWrites: true });
  const manager = new DynamicPluginManager({ toolRegistry, pluginsDir: testDir });

  const customPlugin = {
    name: 'fitness_tracker',
    description: 'Plugin de acompanhamento de treinos e métricas corporais',
    tools: [
      {
        name: 'log_workout',
        description: 'Registra sessão de treino',
        inputSchema: z.object({
          exercise: z.string().min(1),
          sets: z.number().int().min(1).max(100),
        }),
        handler: async ({ exercise, sets }) => `Treino registrado: ${sets} séries de ${exercise}`,
      },
    ],
  };

  // 1. Carrega plugin
  await assert.rejects(
    () => manager.loadPlugin(customPlugin, { persist: true }),
    /ApprovalRequired/,
  );
  const loadRes = await manager.loadPlugin(customPlugin, { persist: true, approved: true });
  assert.equal(loadRes.success, true);
  assert.equal(loadRes.toolsCount, 1);
  assert.equal(loadRes.tools[0], 'fitness_tracker_log_workout');

  // 2. Executa a ferramenta registrada no ToolRegistry
  const execRes = await toolRegistry.executeTool('fitness_tracker_log_workout', {
    exercise: 'Supino',
    sets: 4,
  });
  assert.equal(execRes.isError, false);
  assert.equal(execRes.content, 'Treino registrado: 4 séries de Supino');

  // 3. Lista plugins ativos
  const list = manager.listActivePlugins();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'fitness_tracker');

  // 4. Descarrega o plugin
  const unloadRes = manager.unloadPlugin('fitness_tracker');
  assert.equal(unloadRes.success, true);
  assert.equal(toolRegistry.tools.has('fitness_tracker_log_workout'), false);
});

test('DynamicPluginManager: rejeita definições de plugin inválidas', async () => {
  const manager = new DynamicPluginManager({ toolRegistry: new ToolRegistry() });

  await assert.rejects(() => manager.loadPlugin(null), /Definição de plugin deve ser um objeto/);
  await assert.rejects(() => manager.loadPlugin({ name: 'INVALID NAME!' }), /Nome do plugin deve conter/);
  await assert.rejects(() => manager.loadPlugin({ name: 'valid_name' }), /Plugin deve conter uma descrição/);
  await assert.rejects(
    () => manager.loadPlugin({ name: 'valid_name', description: 'desc', tools: [] }),
    /de 1 a 20 ferramentas/
  );
});

test('DynamicPluginManager: exige write mode e valida argumentos antes de executar handler', async () => {
  let executed = false
  const plugin = {
    name: 'safe_plugin',
    description: 'Plugin de teste',
    tools: [{
      name: 'write_record',
      description: 'Grava um registro',
      inputSchema: z.object({ value: z.string().min(1) }),
      handler: async ({ value }) => {
        executed = true
        return value
      },
    }],
  }

  const readOnlyRegistry = new ToolRegistry({ allowWrites: false })
  const readOnlyManager = new DynamicPluginManager({ toolRegistry: readOnlyRegistry, pluginsDir: testDir })
  await readOnlyManager.loadPlugin(plugin, { approved: true })
  const denied = await readOnlyRegistry.executeTool('safe_plugin_write_record', { value: 'ok' })
  assert.equal(denied.isError, true)
  assert.equal(executed, false)

  const writableRegistry = new ToolRegistry({ allowWrites: true })
  const writableManager = new DynamicPluginManager({ toolRegistry: writableRegistry, pluginsDir: testDir })
  await writableManager.loadPlugin(plugin, { approved: true })
  const invalid = await writableRegistry.executeTool('safe_plugin_write_record', { value: '' })
  assert.equal(invalid.isError, true)
  assert.equal(executed, false)

  const valid = await writableRegistry.executeTool('safe_plugin_write_record', { value: 'ok' })
  assert.equal(valid.isError, false)
  assert.equal(valid.content, 'ok')
  assert.equal(executed, true)
})

test('createPluginToolDefinitions: exporta definições de ferramentas funcionais', async () => {
  const toolRegistry = new ToolRegistry({ allowWrites: true })
  const manager = new DynamicPluginManager({ toolRegistry, pluginsDir: testDir })
  const defs = createPluginToolDefinitions(manager)

  assert.equal(defs.length, 2)
  assert.equal(defs[0].name, 'list_active_plugins')
  assert.equal(defs[1].name, 'unload_plugin')

  const listRes = await defs[0].handler({})
  assert.deepEqual(listRes, { plugins: [] })

  const unloadRes = await defs[1].handler({ pluginName: 'inexistente' })
  assert.equal(unloadRes.success, false)
})
