// test/voice-worker.test.mjs
// Testes automatizados de ciclo de vida e protocolo JSON para o voice_worker.py

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const pythonExecutable = process.env.JARVIS_VOICE_PYTHON
  || process.env.JARVIS_PYTHON_EXECUTABLE
  || path.join(projectRoot, 'core', 'python', '.runtime', 'python', 'python.exe');
const workerScript = path.join(projectRoot, 'desktop', 'voice_worker.py');

/**
 * Helper para interagir com o voice_worker.py via JSON linhas
 */
class VoiceWorkerClient {
  constructor() {
    this.process = spawn(pythonExecutable, ['-u', workerScript], {
      cwd: projectRoot,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUTF8: '1' },
    });

    this.process.stdout.setEncoding('utf8');
    this.stdoutBuffer = '';
    this.eventQueue = [];
    this.pendingResolvers = [];

    this.process.stdout.on('data', (chunk) => {
      this.stdoutBuffer += chunk;
      const lines = this.stdoutBuffer.split(/\r?\n/);
      this.stdoutBuffer = lines.pop();

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line.trim());
          if (this.pendingResolvers.length > 0) {
            const resolver = this.pendingResolvers.shift();
            resolver(parsed);
          } else {
            this.eventQueue.push(parsed);
          }
        } catch {
          // Ignora linhas não-JSON
        }
      }
    });
  }

  readNextEvent(timeoutMs = 6000) {
    if (this.eventQueue.length > 0) {
      return Promise.resolve(this.eventQueue.shift());
    }
    return new Promise((resolve, reject) => {
      let resolver;
      const timer = setTimeout(() => {
        const idx = this.pendingResolvers.indexOf(resolver);
        if (idx >= 0) this.pendingResolvers.splice(idx, 1);
        reject(new Error(`Timeout aguardando evento do voice worker (${timeoutMs}ms)`));
      }, timeoutMs);

      resolver = (event) => {
        clearTimeout(timer);
        resolve(event);
      };
      this.pendingResolvers.push(resolver);
    });
  }

  waitForEvent(expectedEvent, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timeout aguardando evento '${expectedEvent}' do voice worker (${timeoutMs}ms)`));
      }, timeoutMs);

      const check = (ev) => {
        if (ev && ev.event === expectedEvent) {
          clearTimeout(timer);
          resolve(ev);
        } else {
          this.readNextEvent(timeoutMs).then(check, reject);
        }
      };

      this.readNextEvent(timeoutMs).then(check, reject);
    });
  }

  send(command) {
    this.process.stdin.write(JSON.stringify(command) + '\n');
  }

  async stop() {
    this.send({ action: 'stop' });
    return new Promise((resolve) => {
      this.process.once('exit', (code) => {
        resolve(code);
      });
    });
  }
}

test('Motor de Voz Local — voice_worker.py', async (t) => {
  let client;

  await t.test('Inicializa com evento ready e propriedades completas', async () => {
    client = new VoiceWorkerClient();
    const readyEvent = await client.readNextEvent(8000);

    assert.equal(readyEvent.event, 'ready');
    assert.ok(typeof readyEvent.device === 'string');
    assert.ok(['vosk', 'openwakeword', 'hybrid_vosk_openwakeword', 'energy_fallback'].includes(readyEvent.wake_detector));
    assert.equal(readyEvent.has_whisper, true);
    assert.equal(readyEvent.initial_mode, 'waking');
    assert.equal(typeof readyEvent.audio_active, 'boolean');
  });

  await t.test('Responde a ping com pong e timestamp', async () => {
    client.send({ action: 'ping' });
    const pongEvent = await client.readNextEvent();

    assert.equal(pongEvent.event, 'pong');
    assert.ok(typeof pongEvent.timestamp === 'number');
  });

  await t.test('Consulta status em tempo real', async () => {
    client.send({ action: 'get_status' });
    const statusEvent = await client.waitForEvent('status');

    assert.equal(statusEvent.event, 'status');
    assert.equal(statusEvent.mode, 'waking');
    assert.equal(statusEvent.has_whisper, true);
  });

  await t.test('Altera modos de escuta (waking -> listening -> deaf -> waking)', async () => {
    client.send({ action: 'set_mode', mode: 'listening' });
    const listeningEvent = await client.waitForEvent('mode_changed');
    assert.equal(listeningEvent.event, 'mode_changed');
    assert.equal(listeningEvent.mode, 'listening');

    client.send({ action: 'set_mode', mode: 'deaf' });
    const deafEvent = await client.waitForEvent('mode_changed');
    assert.equal(deafEvent.event, 'mode_changed');
    assert.equal(deafEvent.mode, 'deaf');

    client.send({ action: 'set_mode', mode: 'standby' });
    const standbyEvent = await client.waitForEvent('mode_changed');
    assert.equal(standbyEvent.event, 'mode_changed');
    assert.equal(standbyEvent.mode, 'waking');
  });

  await t.test('Lista dispositivos de entrada de áudio do sistema', async () => {
    client.send({ action: 'get_devices' });
    const devEvent = await client.waitForEvent('devices');

    assert.equal(devEvent.event, 'devices');
    assert.ok(Array.isArray(devEvent.devices));
  });

  await t.test('Executa diagnóstico de calibração acústica', async () => {
    client.send({ action: 'calibrate' });
    const calibEvent = await client.waitForEvent('calibration_result', 12000);

    assert.equal(calibEvent.event, 'calibration_result');
    assert.ok(calibEvent.report);
    assert.ok(typeof calibEvent.report.noise_rms === 'number');
    assert.ok(typeof calibEvent.report.recommended_clap_peak === 'number');
  });

  await t.test('Consulta diagnósticos detalhados de áudio (get_diagnostics)', async () => {
    client.send({ action: 'get_diagnostics' });
    const diagEvent = await client.waitForEvent('diagnostics');

    assert.equal(diagEvent.event, 'diagnostics');
    assert.ok(typeof diagEvent.device === 'string');
    assert.ok(typeof diagEvent.callbacks_received === 'number');
    assert.ok(typeof diagEvent.last_rms === 'number');
    assert.ok(typeof diagEvent.noise_floor === 'number');
  });

  await t.test('Encerra graciosamente com exit code 0 ao receber stop', async () => {
    const exitCode = await client.stop();
    assert.equal(exitCode, 0);
  });

  await t.test('Encerra processo sem ficar órfão quando stdin é desconectado', async () => {
    const orphanTestProcess = spawn(pythonExecutable, ['-u', workerScript], {
      cwd: projectRoot,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUTF8: '1' },
    });

    // Aguarda iniciar
    await new Promise((resolve) => {
      orphanTestProcess.stdout.once('data', () => resolve(true));
    });

    // Fecha o stdin abruptamente (como se o Electron tivesse crashado)
    orphanTestProcess.stdin.end();

    const exitCode = await new Promise((resolve) => {
      orphanTestProcess.once('exit', (code) => resolve(code));
    });

    assert.equal(exitCode, 0);
  });
});
