// desktop/process_supervisor.mjs
// Supervisor centralizado de processos para o JARVIS Desktop.

import { spawn, execSync } from 'node:child_process';
import net from 'node:net';
import process from 'node:process';

export function portOpen(host, port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

export async function waitForPort(host, port, targetOpen, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const isOpen = await portOpen(host, port, 300);
    if (isOpen === targetOpen) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

export function findProcessHoldingPort(port) {
  if (process.platform !== 'win32') return null;
  try {
    const output = execSync(`netstat -ano -p tcp | findstr :${port}`, {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    for (const line of output.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 5 && parts[1].endsWith(`:${port}`) && parts[3] === 'LISTENING') {
        const pid = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(pid) && pid > 0 && pid !== process.pid) {
          return pid;
        }
      }
    }
  } catch {
    // Porta livre ou erro de execução.
  }
  return null;
}

export function killProcessTree(pid) {
  if (!pid || pid === process.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${pid} /T /F`, {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {
    // Processo já encerrado.
  }
}

export class ProcessSupervisor {
  constructor(options = {}) {
    this.processes = new Map();
    this.isShuttingDown = false;
    this.projectRoot = options.projectRoot || process.cwd();
  }

  register(name, childProcess, metadata = {}) {
    const record = {
      name,
      process: childProcess,
      pid: childProcess?.pid ?? null,
      command: metadata.command || '',
      args: metadata.args || [],
      cwd: metadata.cwd || this.projectRoot,
      purpose: metadata.purpose || name,
      port: metadata.port ?? null,
      status: 'running',
      startTime: Date.now(),
      exitCode: null,
      exitSignal: null,
    };

    this.processes.set(name, record);
    return record;
  }

  get(name) {
    return this.processes.get(name);
  }

  list() {
    return Array.from(this.processes.values()).map((p) => ({
      name: p.name,
      pid: p.pid,
      purpose: p.purpose,
      port: p.port,
      status: p.status,
      uptimeMs: p.startTime ? Date.now() - p.startTime : 0,
      exitCode: p.exitCode,
    }));
  }

  isAlive(name) {
    const record = this.processes.get(name);
    if (!record || !record.process) return false;
    return !record.process.killed && record.process.exitCode === null;
  }

  spawn(name, command, args = [], options = {}) {
    if (this.isShuttingDown) {
      throw new Error(`Não é possível iniciar [${name}] durante o desligamento do sistema.`);
    }

    if (this.isAlive(name)) {
      this.stopSync(name);
    }

    const {
      cwd = this.projectRoot,
      env = process.env,
      purpose = name,
      port = null,
      stdio = 'ignore',
      windowsHide = true,
      onLine = null,
      onExit = null,
      onError = null,
    } = options;

    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      windowsHide,
      stdio: Array.isArray(stdio) ? stdio : stdio,
    });

    const record = {
      name,
      process: child,
      pid: child.pid,
      command,
      args,
      cwd,
      purpose,
      port,
      status: 'running',
      startTime: Date.now(),
      exitCode: null,
      exitSignal: null,
    };

    this.processes.set(name, record);
    console.log(`[ProcessSupervisor] Iniciado [${name}] (PID: ${child.pid}) — ${purpose}`);

    if (onLine && child.stdout) {
      child.stdout.setEncoding('utf8');
      let buffer = '';
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        for (const line of lines) {
          if (line.trim()) onLine(line.trim());
        }
      });
    }

    child.once('error', (error) => {
      record.status = 'failed';
      console.error(`[ProcessSupervisor] Erro em [${name}]: ${error.message}`);
      onError?.(error);
    });

    child.once('exit', (code, signal) => {
      record.status = 'stopped';
      record.exitCode = code;
      record.exitSignal = signal;
      console.log(`[ProcessSupervisor] [${name}] encerrou (código: ${code}, sinal: ${signal})`);
      onExit?.(code, signal);
    });

    return record;
  }

  async stop(name, timeoutMs = 2500) {
    const record = this.processes.get(name);
    if (!record || !record.process) return;

    const child = record.process;
    if (child.killed || child.exitCode !== null) {
      record.status = 'stopped';
      return;
    }

    record.status = 'stopping';
    const pid = child.pid;

    // 1. Tentar parada graciosa via stdin
    try {
      if (child.stdin && child.stdin.writable) {
        child.stdin.write(JSON.stringify({ action: 'stop' }) + '\n');
        child.stdin.end();
      }
    } catch {
      // Ignora erro de escrita
    }

    try {
      child.kill('SIGTERM');
    } catch {
      // Já encerrado
    }

    // 2. Aguarda até timeoutMs para liberação voluntária
    const exited = await new Promise((resolve) => {
      let resolved = false;
      const onChildExit = () => {
        if (!resolved) {
          resolved = true;
          resolve(true);
        }
      };
      child.once('exit', onChildExit);

      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          child.removeListener('exit', onChildExit);
          resolve(false);
        }
      }, timeoutMs);
    });

    // 3. Se ainda ativo, forçar terminação em árvore
    if (!exited && pid) {
      console.warn(`[ProcessSupervisor] [${name}] (PID: ${pid}) não encerrou em ${timeoutMs}ms. Forçando encerramento.`);
      killProcessTree(pid);
    }

    record.status = 'stopped';
  }

  stopSync(name) {
    const record = this.processes.get(name);
    if (!record || !record.process) return;
    const child = record.process;
    const pid = child.pid;
    try {
      if (child.stdin && child.stdin.writable) {
        child.stdin.write(JSON.stringify({ action: 'stop' }) + '\n');
        child.stdin.end();
      }
    } catch {}
    try {
      child.kill('SIGTERM');
    } catch {}
    if (pid) {
      killProcessTree(pid);
    }
    record.status = 'stopped';
  }

  async shutdownAll(timeoutMs = 2500) {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;
    console.log('[ProcessSupervisor] Iniciando encerramento coordenado de todos os processos...');

    // Ordem inversa: voz -> holograma -> bridge -> frontend
    const entries = Array.from(this.processes.entries()).reverse();
    for (const [name] of entries) {
      await this.stop(name, timeoutMs);
    }

    // Libera portas registradas
    for (const [, record] of this.processes.entries()) {
      if (record.port) {
        const freed = await waitForPort('127.0.0.1', record.port, false, 3000);
        if (!freed) {
          const orphanPid = findProcessHoldingPort(record.port);
          if (orphanPid) {
            console.warn(`[ProcessSupervisor] Porta ${record.port} retida pelo PID ${orphanPid}. Forçando liberação.`);
            killProcessTree(orphanPid);
          }
        }
      }
    }

    console.log('[ProcessSupervisor] Todos os processos supervisionados foram encerrados.');
  }
}
