import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import {
  ProcessSupervisor,
  portOpen,
  waitForPort,
} from '../desktop/process_supervisor.mjs';

test('ProcessSupervisor — Gerenciador Central de Processos', async (t) => {
  const supervisor = new ProcessSupervisor();

  await t.test('Inicializa supervisor com lista vazia e estado ativo', () => {
    assert.equal(supervisor.list().length, 0);
    assert.equal(supervisor.isShuttingDown, false);
  });

  await t.test('Spawna processo e registra metadados completos (PID, propósito, status)', async () => {
    const nodeBin = process.execPath;
    const record = supervisor.spawn(
      'mock_worker',
      nodeBin,
      ['-e', 'setInterval(() => {}, 1000)'],
      {
        purpose: 'Processo mock para teste de supervisão',
        stdio: ['pipe', 'pipe', 'ignore'],
      }
    );

    assert.ok(record.pid > 0);
    assert.equal(record.name, 'mock_worker');
    assert.equal(record.purpose, 'Processo mock para teste de supervisão');
    assert.equal(record.status, 'running');
    assert.equal(supervisor.isAlive('mock_worker'), true);

    const list = supervisor.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'mock_worker');
    assert.equal(list[0].pid, record.pid);
  });

  await t.test('Encerra processo individualmente de forma limpa', async () => {
    assert.equal(supervisor.isAlive('mock_worker'), true);
    await supervisor.stop('mock_worker', 1000);
    assert.equal(supervisor.isAlive('mock_worker'), false);
    const rec = supervisor.get('mock_worker');
    assert.equal(rec.status, 'stopped');
  });

  await t.test('Spawna múltiplos processos e executa shutdownAll() ordenado', async () => {
    const nodeBin = process.execPath;
    supervisor.spawn(
      'worker_alpha',
      nodeBin,
      ['-e', 'setInterval(() => {}, 1000)'],
      { purpose: 'Alpha worker' }
    );
    supervisor.spawn(
      'worker_beta',
      nodeBin,
      ['-e', 'setInterval(() => {}, 1000)'],
      { purpose: 'Beta worker' }
    );

    assert.equal(supervisor.isAlive('worker_alpha'), true);
    assert.equal(supervisor.isAlive('worker_beta'), true);

    await supervisor.shutdownAll(1500);

    assert.equal(supervisor.isShuttingDown, true);
    assert.equal(supervisor.isAlive('worker_alpha'), false);
    assert.equal(supervisor.isAlive('worker_beta'), false);

    assert.throws(
      () => supervisor.spawn('worker_gamma', nodeBin, ['-e', '']),
      /Não é possível iniciar/
    );
  });

  await t.test('Funções de porta detectam corretamente portas abertas e fechadas', async () => {
    // Porta improvável de estar em uso
    const unusedPort = 59876;
    const isOpen = await portOpen('127.0.0.1', unusedPort, 100);
    assert.equal(isOpen, false);

    const isClosed = await waitForPort('127.0.0.1', unusedPort, false, 500);
    assert.equal(isClosed, true);
  });
});
