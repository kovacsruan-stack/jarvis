import test from 'node:test';
import assert from 'node:assert/strict';
import { ProactiveScheduler, createSchedulerToolDefinitions } from '../bridge/agent/scheduler/proactive_scheduler.mjs';

test('ProactiveScheduler: registra, executa jobs e encerra sem pendências', async () => {
  let executedCount = 0;
  const scheduler = new ProactiveScheduler({ tickIntervalMs: 20 });

  scheduler.registerJob('test_job', {
    intervalMs: 15,
    runOnStart: true,
    handler: async () => {
      executedCount += 1;
    },
  });

  scheduler.start();
  assert.equal(scheduler.isRunning, true);

  await new Promise((r) => setTimeout(r, 60));

  scheduler.stop();
  assert.equal(scheduler.isRunning, false);
  assert.equal(executedCount >= 1, true);

  const status = scheduler.getJobsStatus();
  assert.equal(status.length, 1);
  assert.equal(status[0].id, 'test_job');
  assert.equal(status[0].runsCount >= 1, true);
});

test('ProactiveScheduler: emite alerta quando hardware manager reporta alta pressão', async () => {
  const alerts = [];
  const mockHardware = {
    getSnapshot: async () => ({
      pressure: 'HIGH',
      gpu: { vramUsedPercent: 88 },
      ram: { usedPercent: 82 },
    }),
  };

  const scheduler = new ProactiveScheduler({
    tickIntervalMs: 20,
    hardwareManager: mockHardware,
    onAlert: (alert) => alerts.push(alert),
  });

  scheduler.start();
  await new Promise((r) => setTimeout(r, 45));
  scheduler.stop();

  assert.equal(alerts.length >= 1, true);
  assert.equal(alerts[0].type, 'hardware_pressure');
  assert.equal(alerts[0].pressure, 'HIGH');
});

test('ProactiveScheduler valida jobs, registra falhas e permite pausar ou remover tarefas', async () => {
  const scheduler = new ProactiveScheduler({ tickIntervalMs: 10 })
  assert.throws(() => new ProactiveScheduler({ tickIntervalMs: 5 }), /tickIntervalMs/)
  assert.throws(() => scheduler.registerJob('bad id', { handler: async () => {} }), /id/)
  assert.throws(() => scheduler.registerJob('bad_handler', { intervalMs: 10 }), /handler/)
  scheduler.registerJob('failure_job', {
    intervalMs: 1,
    runOnStart: true,
    handler: async () => { throw new Error('falha simulada') },
  })
  assert.throws(
    () => scheduler.registerJob('failure_job', { handler: async () => {} }),
    /Já existe/,
  )
  assert.equal(scheduler.setJobEnabled('failure_job', false), true)
  assert.equal(scheduler.setJobEnabled('missing_job', true), false)
  scheduler.start()
  await new Promise((resolve) => setTimeout(resolve, 35))
  scheduler.stop()
  await scheduler.waitForIdle()
  const [job] = scheduler.getJobsStatus()
  assert.equal(job.runsCount, 0)
  assert.equal(job.failuresCount, 0)
  assert.equal(scheduler.setJobEnabled('failure_job', true), true)
  scheduler.start()
  await new Promise((resolve) => setTimeout(resolve, 35))
  scheduler.stop()
  await scheduler.waitForIdle()
  const [failedJob] = scheduler.getJobsStatus()
  assert.ok(failedJob.failuresCount >= 1)
  assert.equal(failedJob.lastError, 'falha simulada')
  assert.equal(scheduler.removeJob('failure_job'), true)
  assert.equal(scheduler.removeJob('failure_job'), false)
})

test('ProactiveScheduler tenta novamente alertas cujo callback falhou', async () => {
  let attempts = 0
  const scheduler = new ProactiveScheduler({
    tickIntervalMs: 10,
    hardwareManager: {
      getSnapshot: async () => ({ pressure: 'HIGH', gpu: {}, ram: {} }),
    },
    onAlert: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('canal indisponível')
    },
  })
  scheduler.start()
  await new Promise((resolve) => setTimeout(resolve, 55))
  scheduler.stop()
  await scheduler.waitForIdle()
  assert.ok(attempts >= 2)
})

test('createSchedulerToolDefinitions: exporta ferramentas de listagem e controle de tarefas', async () => {
  const scheduler = new ProactiveScheduler({ tickIntervalMs: 50 })
  scheduler.registerJob('task_daily_check', {
    intervalMs: 1000,
    handler: async () => {},
  })

  const defs = createSchedulerToolDefinitions(scheduler)
  assert.equal(defs.length, 2)
  assert.equal(defs[0].name, 'list_scheduled_tasks')
  assert.equal(defs[1].name, 'toggle_scheduled_task')

  const listRes = await defs[0].handler({})
  assert.equal(listRes.tasks.length, 1)
  assert.equal(listRes.tasks[0].id, 'task_daily_check')

  const toggleRes = await defs[1].handler({ taskId: 'task_daily_check', enabled: false })
  assert.equal(toggleRes.success, true)
  assert.equal(toggleRes.enabled, false)
})
