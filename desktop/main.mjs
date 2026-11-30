import { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, shell, session } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ProcessSupervisor,
  portOpen,
  waitForPort,
  findProcessHoldingPort,
  killProcessTree,
} from './process_supervisor.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isPackaged = app.isPackaged;
const defaultPort = 5173;
const bridgePort = 8787;
const nodeExecutable = process.env.JARVIS_NODE_EXECUTABLE || (process.platform === 'win32' ? 'node.exe' : 'node');
const bundledPythonExecutable = process.env.JARVIS_PYTHON_EXECUTABLE || (
  process.platform === 'win32'
    ? path.join(projectRoot, 'core', 'python', '.runtime', 'python', 'python.exe')
    : 'python3'
);

let mainWindow = null;
let tray = null;
let lastVoiceStatus = null;
let quitting = false;

const supervisor = new ProcessSupervisor({ projectRoot });

app.setAppUserModelId('com.ruan.jarvis');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

async function findJarvisVite() {
  for (let port = defaultPort; port < defaultPort + 27; port += 1) {
    const url = 'http://localhost:' + port;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(800) });
      if (!response.ok) continue;
      const html = await response.text();
      if (html.includes('J.A.R.V.I.S.') && html.includes('pt-BR')) return { url, port };
    } catch {
      // Nenhum servidor nesta porta.
    }
  }
  return null;
}

async function ensureBridge(frontendPort) {
  // Se a porta já estiver em uso, verificar se é processo órfão não supervisionado
  const isPortUsed = (await portOpen('127.0.0.1', bridgePort)) || (await portOpen('localhost', bridgePort));
  if (isPortUsed && !supervisor.isAlive('bridge')) {
    const orphanPid = findProcessHoldingPort(bridgePort);
    if (orphanPid) {
      console.warn(`[jarvis-desktop] Porta ${bridgePort} retida por processo órfão (PID ${orphanPid}). Encerrando para reiniciar sob supervisão.`);
      killProcessTree(orphanPid);
      await waitForPort('127.0.0.1', bridgePort, false, 3000);
    }
  }

  if (!supervisor.isAlive('bridge')) {
    const bridgePath = path.join(projectRoot, 'bridge', 'server.mjs');
    supervisor.spawn('bridge', nodeExecutable, [bridgePath], {
      purpose: 'Cérebro multiprovedor gratuito (Bridge WebSocket e Ferramentas)',
      port: bridgePort,
      env: {
        ...process.env,
        JARVIS_ALLOWED_ORIGINS: [
          'http://localhost:' + frontendPort,
          'http://127.0.0.1:' + frontendPort,
        ].join(','),
      },
    });

    const ready = await waitForPort('127.0.0.1', bridgePort, true, 25000);
    if (!ready) {
      throw new Error(`O serviço Bridge do JARVIS não iniciou na porta ${bridgePort}.`);
    }
  }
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
  while (port < defaultPort + 27 && (await portOpen('localhost', port))) {
    // Se a porta padrão estiver retida por um órfão não supervisionado, limpa se for nó órfão
    const orphanPid = findProcessHoldingPort(port);
    if (orphanPid && port === defaultPort) {
      console.warn(`[jarvis-desktop] Porta ${port} retida por processo órfão (PID ${orphanPid}). Liberando porta.`);
      killProcessTree(orphanPid);
      await waitForPort('127.0.0.1', port, false, 2000);
      break;
    }
    port += 1;
  }

  if (port >= defaultPort + 27) {
    throw new Error('Não há porta disponível para iniciar a interface do JARVIS.');
  }

  const vitePath = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  supervisor.spawn('frontend', nodeExecutable, [vitePath, '--host', 'localhost', '--port', String(port), '--strictPort'], {
    purpose: 'Servidor Vite da interface React holográfica',
    port,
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
      // Vite ainda iniciando.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`A interface local do JARVIS não iniciou em ${url}.`);
}

function sendHologram(payload) {
  const holo = supervisor.get('hologram')?.process;
  if (!holo || holo.killed || !holo.stdin?.writable) return;
  try {
    holo.stdin.write(JSON.stringify(payload) + '\n');
  } catch (error) {
    console.warn('[jarvis-desktop] Não foi possível atualizar o holograma:', error.message);
  }
}

function startHologramWorker() {
  const python = process.env.JARVIS_HOLOGRAM_PYTHON || bundledPythonExecutable;
  const worker = path.join(projectRoot, 'desktop', 'hologram_worker.py');

  supervisor.spawn('hologram', python, ['-u', worker], {
    purpose: 'Overlay holográfico 3D independente',
    stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      ...process.env,
      PYTHONUTF8: '1',
      JARVIS_LEGACY_HOLOGRAM_FILE: process.env.JARVIS_LEGACY_HOLOGRAM_FILE
        || path.join(projectRoot, 'desktop', 'hologram.py'),
    },
    onLine: (line) => {
      try {
        const status = JSON.parse(line);
        if (status.ready === false) console.error('[jarvis-desktop] Holograma indisponível:', status.error);
      } catch {
        // Ignora saídas não-JSON do worker.
      }
    },
    onError: (error) => {
      console.error('[jarvis-desktop] Não foi possível iniciar o overlay holográfico:', error.message);
    },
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
  const voice = supervisor.get('voice')?.process;
  if (!voice || voice.killed || !voice.stdin?.writable) return;
  try {
    voice.stdin.write(JSON.stringify(payload) + '\n');
  } catch (error) {
    console.warn('[jarvis-desktop] Não foi possível enviar comando para o voice worker:', error.message);
  }
}

function handleVoiceEvent(ev) {
  if (!ev || !ev.event) return;
  if (['ready', 'error', 'device_changed', 'diagnostics', 'status'].includes(ev.event)) { lastVoiceStatus = ev; }

  const corrId = ev.corr_id ? `[${ev.corr_id}] ` : '';
  console.log(`[ELECTRON] ${corrId}voice_event_received: event=${ev.event}`);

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
  } else if (ev.event === 'transcribing') {
    if (!isPanelVisible) {
      sendHologram({
        action: 'state',
        state: 'processing',
        message: 'Transcrevendo...',
      });
    }
  } else if (ev.event === 'transcription_empty') {
    if (!isPanelVisible) {
      sendHologram({
        action: 'state',
        state: 'standby',
        message: 'Aguardando comando',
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
    || bundledPythonExecutable;
  const worker = path.join(projectRoot, 'desktop', 'voice_worker.py');

  supervisor.spawn('voice', python, ['-u', worker], {
    purpose: 'Detecção de voz, wake word e transcrição (Faster-Whisper/Vosk)',
    stdio: ['pipe', 'pipe', 'inherit'],
    env: {
      ...process.env,
      PYTHONUTF8: '1',
    },
    onLine: (line) => {
      try {
        const event = JSON.parse(line);
        handleVoiceEvent(event);
      } catch {
        console.warn('[jarvis-desktop] Mensagem não-JSON do voice worker:', line);
      }
    },
    onError: (error) => {
      console.error('[jarvis-desktop] Erro no voice worker:', error.message);
    },
    onExit: (code) => {
      console.log('[jarvis-desktop] Voice worker encerrou com código:', code);
      if (!quitting && !supervisor.isShuttingDown) {
        setTimeout(() => {
          if (!quitting && !supervisor.isShuttingDown && !supervisor.isAlive('voice')) {
            startVoiceWorker();
          }
        }, 2000);
      }
    },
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
    { label: 'Ocultar painel do JARVIS', click: hidePanel },
    { type: 'separator' },
    {
      label: 'Sair do JARVIS',
      click: async () => {
        quitting = true;
        await supervisor.shutdownAll();
        app.quit();
      },
    },
  ]));
  tray.on('double-click', () => {
    if (mainWindow && mainWindow.isVisible()) {
      hidePanel();
    } else {
      showPanel();
    }
  });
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
      // Destino externo inválido.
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
    active: supervisor.isAlive('voice'),
    lastEvent: lastVoiceStatus,
  }));

  ipcMain.handle('jarvis:processes:status', () => supervisor.list());
}

app.on('before-quit', async (event) => {
  if (!quitting) {
    quitting = true;
    event.preventDefault();
    await supervisor.shutdownAll();
    app.exit(0);
  }
});

app.on('window-all-closed', () => {});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  console.log('[jarvis-desktop] Outra instância do JARVIS já está ativa. Encerrando esta.');
  app.quit();
} else {
  app.on('second-instance', () => {
    console.log('[jarvis-desktop] Segunda instância detectada. Restaurando painel existente.');
    showPanel();
  });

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
      await supervisor.shutdownAll();
      app.quit();
    }
  });
}
