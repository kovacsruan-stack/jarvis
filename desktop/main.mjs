import { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, shell } from 'electron';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isPackaged = app.isPackaged;
const defaultPort = 5173;
const bridgePort = 8787;
const nodeExecutable = process.env.JARVIS_NODE_EXECUTABLE || (process.platform === 'win32' ? 'node.exe' : 'node');

let mainWindow = null;
let tray = null;
let hologramProcess = null;
let voiceProcess = null;
let quitting = false;
const ownedProcesses = [];

app.setAppUserModelId('com.ruan.jarvis');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

function portOpen(host, port, timeoutMs = 500) {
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

async function findJarvisVite() {
  for (let port = defaultPort; port < defaultPort + 27; port += 1) {
    const url = 'http://localhost:' + port;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(800) });
      if (!response.ok) continue;
      const html = await response.text();
      if (html.includes('J.A.R.V.I.S.') && html.includes('pt-BR')) return { url, port };
    } catch {
      // No server on this port.
    }
  }
  return null;
}

function spawnOwned(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: projectRoot,
    windowsHide: true,
    stdio: 'ignore',
    ...options,
  });
  ownedProcesses.push(child);
  child.once('error', (error) => {
    console.error('[jarvis-desktop] Processo auxiliar falhou:', error.message);
  });
  return child;
}

async function ensureBridge(frontendPort) {
  if (await portOpen('127.0.0.1', bridgePort) || await portOpen('localhost', bridgePort)) {
    return;
  }

  const bridgePath = path.join(projectRoot, 'bridge', 'server.mjs');
  spawnOwned(nodeExecutable, [bridgePath], {
    env: {
      ...process.env,
      JARVIS_ALLOWED_ORIGINS: [
        'http://localhost:' + frontendPort,
        'http://127.0.0.1:' + frontendPort,
      ].join(','),
    },
  });

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (await portOpen('127.0.0.1', bridgePort) || await portOpen('localhost', bridgePort)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('O serviço local do JARVIS não iniciou na porta ' + bridgePort + '.');
}

async function ensureFrontend() {
  if (isPackaged) {
    return null;
  }

  const existing = await findJarvisVite();
  if (existing) {
    return existing;
  }

  let port = defaultPort;
  while (port < defaultPort + 27 && (await portOpen('localhost', port))) port += 1;
  if (port >= defaultPort + 27) {
    throw new Error('Não há porta disponível para iniciar a interface do JARVIS.');
  }

  const vitePath = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  spawnOwned(nodeExecutable, [vitePath, '--host', 'localhost', '--port', String(port), '--strictPort'], {
    env: { ...process.env, PORT: String(port) },
  });

  const url = 'http://localhost:' + port;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      const html = await response.text();
      if (response.ok && html.includes('J.A.R.V.I.S.') && html.includes('pt-BR')) {
        return { url, port };
      }
    } catch {
      // Vite is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('A interface local do JARVIS não iniciou em ' + url + '.');
}

function sendHologram(payload) {
  if (!hologramProcess || hologramProcess.killed || !hologramProcess.stdin.writable) return;
  try {
    hologramProcess.stdin.write(JSON.stringify(payload) + '\n');
  } catch (error) {
    console.warn('[jarvis-desktop] Não foi possível atualizar o holograma:', error.message);
  }
}

function startHologramWorker() {
  const python = process.env.JARVIS_HOLOGRAM_PYTHON
    || 'C:\\ProgramData\\SentinelX\\workspace\\jarvis\\.venv\\Scripts\\python.exe';
  const worker = path.join(projectRoot, 'desktop', 'hologram_worker.py');

  hologramProcess = spawn(python, ['-u', worker], {
    cwd: projectRoot,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      ...process.env,
      PYTHONUTF8: '1',
      JARVIS_LEGACY_HOLOGRAM_FILE: process.env.JARVIS_LEGACY_HOLOGRAM_FILE
        || 'D:\\GitHub\\jarvis-main\\jarvis-main\\desktop\\hologram.py',
    },
  });

  hologramProcess.stdout.setEncoding('utf8');
  hologramProcess.stdout.on('data', (chunk) => {
    for (const line of chunk.split(/\r?\n/).filter(Boolean)) {
      try {
        const status = JSON.parse(line);
        if (status.ready === false) console.error('[jarvis-desktop] Holograma indisponível:', status.error);
      } catch {
        // Ignore non-JSON worker output.
      }
    }
  });
  hologramProcess.once('error', (error) => {
    console.error('[jarvis-desktop] Não foi possível iniciar o overlay holográfico:', error.message);
    hologramProcess = null;
  });
  hologramProcess.once('exit', () => {
    hologramProcess = null;
  });
}

const isOpenPanelCommand = (value) =>
  /^(?:(?:por favor|pode|poderia|quero|gostaria de|me)\s+)*(?:que\s+)?(?:(?:abra|abrir|abre|mostre|mostrar|mostra|exiba|exibir|exibe|acesse|acessar|ver|veja|visualizar)\s+)?(?:(?:o|a|meu|minha)\s+)?(?:painel|dashboard|interface|janela principal|tela principal)(?:\s+(?:principal|do jarvis|do sistema|do pc|do computador)){0,2}$/i.test(
    String(value || '').trim(),
  );

const isClosePanelCommand = (value) =>
  /^(?:(?:por favor|pode|poderia|quero|gostaria de|me)\s+)*(?:(?:feche|fecha|fechar|oculte|ocultar|esconda|esconder|minimize|minimizar)\s+)?(?:(?:o|a|meu|minha)\s+)?(?:painel|dashboard|interface|janela principal|tela principal)(?:\s+(?:principal|do jarvis|do sistema|do pc|do computador)){0,2}$/i.test(
    String(value || '').trim(),
  );

function sendVoice(payload) {
  if (!voiceProcess || voiceProcess.killed || !voiceProcess.stdin.writable) return;
  try {
    voiceProcess.stdin.write(JSON.stringify(payload) + '\n');
  } catch (error) {
    console.warn('[jarvis-desktop] Não foi possível enviar comando para o voice worker:', error.message);
  }
}

function handleVoiceEvent(ev) {
  if (!ev || !ev.event) return;

  // Notifica o renderer via IPC
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('jarvis:voice:event', ev);
  }

  const isPanelVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());

  if (ev.event === 'clap_detected') {
    if (!isPanelVisible) {
      sendHologram({
        action: 'state',
        state: 'listening',
        message: 'Palmas detectadas! Ouvindo...',
      });
    }
  } else if (ev.event === 'wake_detected') {
    if (!isPanelVisible) {
      sendHologram({
        action: 'state',
        state: 'listening',
        message: 'Ouvindo...',
      });
    }
  } else if (ev.event === 'speech_start') {
    if (!isPanelVisible) {
      sendHologram({
        action: 'state',
        state: 'listening',
        message: 'Captando voz...',
      });
    }
  } else if (ev.event === 'transcription') {
    const text = String(ev.text || '').trim();
    if (!text) return;

    if (isOpenPanelCommand(text)) {
      showPanel();
    } else if (isClosePanelCommand(text)) {
      hidePanel();
      sendHologram({
        action: 'state',
        state: 'speaking',
        message: 'Painel fechado. Responderei pelo holograma.',
      });
    } else {
      if (!isPanelVisible) {
        sendHologram({
          action: 'state',
          state: 'processing',
          message: text.slice(0, 120),
        });
      }
    }
  }
}

function startVoiceWorker() {
  const python = process.env.JARVIS_VOICE_PYTHON
    || process.env.JARVIS_HOLOGRAM_PYTHON
    || 'C:\\ProgramData\\SentinelX\\workspace\\jarvis\\.venv\\Scripts\\python.exe';
  const worker = path.join(projectRoot, 'desktop', 'voice_worker.py');

  voiceProcess = spawn(python, ['-u', worker], {
    cwd: projectRoot,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
    env: {
      ...process.env,
      PYTHONUTF8: '1',
    },
  });

  voiceProcess.stdout.setEncoding('utf8');
  let buffer = '';

  voiceProcess.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line.trim());
        handleVoiceEvent(event);
      } catch (err) {
        console.warn('[jarvis-desktop] Mensagem não-JSON do voice worker:', line);
      }
    }
  });

  voiceProcess.once('error', (error) => {
    console.error('[jarvis-desktop] Erro no voice worker:', error.message);
    voiceProcess = null;
  });

  voiceProcess.once('exit', (code) => {
    console.log('[jarvis-desktop] Voice worker encerrou com código:', code);
    voiceProcess = null;
    if (!quitting) {
      setTimeout(() => {
        if (!quitting && !voiceProcess) startVoiceWorker();
      }, 2000);
    }
  });
}

function notifyPanelVisibility() {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('jarvis:panel:visibility', mainWindow.isVisible());
  }
}

function showPanel() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  sendHologram({ action: 'hide' });
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  notifyPanelVisibility();
}

function hidePanel() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
    notifyPanelVisibility();
  }
}
function createTray() {
  const icon = nativeImage.createFromPath(path.join(projectRoot, 'desktop', 'jarvis-tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('JARVIS — assistente em execução');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir painel do JARVIS', click: showPanel },
    { type: 'separator' },
    {
      label: 'Sair do JARVIS',
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]));
  tray.on('double-click', showPanel);
}

function createMainWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    show: false,
    title: 'J.A.R.V.I.S.',
    autoHideMenuBar: true,
    backgroundColor: '#01060c',
    webPreferences: {
      preload: path.join(projectRoot, 'desktop', 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    try {
      const parsed = new URL(target);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(target);
      }
    } catch {
      // Invalid external target.
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      mainWindow.hide();
      notifyPanelVisibility();
    }
  });

  mainWindow.on('minimize', notifyPanelVisibility);
  mainWindow.on('show', notifyPanelVisibility);
  mainWindow.on('hide', notifyPanelVisibility);
  mainWindow.webContents.on('did-finish-load', notifyPanelVisibility);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (isPackaged) {
    void mainWindow.loadFile(path.join(projectRoot, 'dist', 'index.html'));
  } else {
    void mainWindow.loadURL(url);
  }
}

function registerIpc() {
  ipcMain.handle('jarvis:panel:visibility', () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()));
  ipcMain.on('jarvis:panel:show', showPanel);
  ipcMain.on('jarvis:panel:hide', hidePanel);
  ipcMain.on('jarvis:hologram:hide', () => sendHologram({ action: 'hide' }));
  ipcMain.on('jarvis:hologram:state', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return;
    const allowed = new Set(['standby', 'listening', 'processing', 'executing', 'speaking', 'success', 'error']);
    const state = String(payload.state || '');
    if (!allowed.has(state)) return;
    sendHologram({
      action: 'state',
      state,
      message: String(payload.message || '').slice(0, 160),
    });
  });

  ipcMain.on('jarvis:voice:send', (_event, payload) => {
    if (payload && typeof payload === 'object') {
      sendVoice(payload);
    }
  });

  ipcMain.handle('jarvis:voice:status', () => ({
    active: Boolean(voiceProcess && !voiceProcess.killed),
  }));
}

function stopOwnedProcesses() {
  sendHologram({ action: 'stop' });
  sendVoice({ action: 'stop' });

  if (hologramProcess && !hologramProcess.killed) {
    hologramProcess.stdin.end();
    hologramProcess.kill();
  }
  if (voiceProcess && !voiceProcess.killed) {
    voiceProcess.stdin.end();
    voiceProcess.kill();
  }
  for (const child of ownedProcesses) {
    if (!child.killed) child.kill();
  }
}

app.on('before-quit', () => {
  quitting = true;
  stopOwnedProcesses();
});

app.on('window-all-closed', () => {});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showPanel());

  app.whenReady().then(async () => {
    try {
      registerIpc();

      session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        const isMainApp = mainWindow && webContents.id === mainWindow.webContents.id;
        callback(Boolean(isMainApp && permission === 'media'));
      });

      const frontend = await ensureFrontend();
      const frontendPort = frontend?.port ?? defaultPort;
      await ensureBridge(frontendPort);

      startHologramWorker();
      startVoiceWorker();
      createMainWindow(frontend?.url ?? 'http://localhost:' + defaultPort);
      createTray();
    } catch (error) {
      console.error('[jarvis-desktop] Falha na inicialização:', error);
      app.quit();
    }
  });
}