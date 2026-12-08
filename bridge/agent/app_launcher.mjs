// bridge/agent/app_launcher.mjs
// Inicialização segura de aplicativos locais permitidos no Windows (sem shell irrestrito)

import { spawn } from 'node:child_process';
import { z } from 'zod';

export const ALLOWED_APPLICATIONS = Object.freeze({
  chrome: Object.freeze({
    id: 'chrome',
    name: 'Google Chrome',
    executable: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    args: [],
    aliases: ['chrome', 'google chrome', 'navegador chrome'],
  }),
  calculator: Object.freeze({
    id: 'calculator',
    name: 'Calculadora',
    executable: 'calc.exe',
    args: [],
    aliases: ['calc', 'calculadora', 'conta'],
  }),
  notepad: Object.freeze({
    id: 'notepad',
    name: 'Bloco de Notas',
    executable: 'notepad.exe',
    args: [],
    aliases: ['notepad', 'bloco de notas', 'editor de texto'],
  }),
  paint: Object.freeze({
    id: 'paint',
    name: 'Paint',
    executable: 'mspaint.exe',
    args: [],
    aliases: ['mspaint', 'paint', 'desenho'],
  }),
  explorer: Object.freeze({
    id: 'explorer',
    name: 'Explorador de Arquivos',
    executable: 'explorer.exe',
    args: [],
    aliases: ['explorer', 'arquivos', 'meu computador', 'explorador'],
  }),
});

// Cooldown para evitar aberturas repetidas em cascata (debounce de 5 segundos por app)
const lastLaunchTimes = new Map();
const LAUNCH_COOLDOWN_MS = 5000;

export function isAppLaunchAllowed() {
  return process.env.JARVIS_ALLOW_APP_LAUNCH === '1' || process.env.JARVIS_ALLOW_APP_LAUNCH === 'true';
}

/**
 * Resolve o identificador canônico a partir do nome ou alias
 */
export function resolveApplication(inputName = '') {
  const clean = String(inputName || '').trim().toLowerCase();
  for (const [key, app] of Object.entries(ALLOWED_APPLICATIONS)) {
    if (key === clean || app.aliases.includes(clean)) {
      return app;
    }
  }
  return null;
}

/**
 * Executa o aplicativo de forma controlada sem shell
 * @param {string} appId
 * @param {Object} [options]
 * @param {Function} [options.spawnFn] - Injetável para testes unitários com mock
 */
export async function launchApplication(appId, options = {}) {
  const spawnFn = options.spawnFn || spawn;

  if (!isAppLaunchAllowed()) {
    return {
      success: false,
      isError: true,
      allowed: false,
      message: 'Abertura de aplicativos locais desativada por política de segurança (JARVIS_ALLOW_APP_LAUNCH=0).',
    };
  }

  const app = resolveApplication(appId);
  if (!app) {
    const validKeys = Object.keys(ALLOWED_APPLICATIONS).join(', ');
    return {
      success: false,
      isError: true,
      allowed: false,
      message: `Aplicativo "${appId}" não está na lista permitida de aplicativos autorizados. Válidos: ${validKeys}.`,
    };
  }

  // Controle de duplicidade / debounce
  const now = Date.now();
  const lastTime = lastLaunchTimes.get(app.id) || 0;
  if (now - lastTime < LAUNCH_COOLDOWN_MS) {
    return {
      success: false,
      isError: true,
      message: `O aplicativo ${app.name} foi solicitado recentemente. Aguarde ${Math.ceil((LAUNCH_COOLDOWN_MS - (now - lastTime)) / 1000)}s antes de abrir novamente.`,
    };
  }

  try {
    const child = spawnFn(app.executable, app.args, {
      shell: false, // ESTRITAMENTE sem shell
      detached: true,
      stdio: 'ignore',
    });

    if (typeof child.unref === 'function') {
      child.unref();
    }

    lastLaunchTimes.set(app.id, now);
    console.info(`[AppLauncher] Aplicativo iniciado com sucesso: ${app.name} (${app.executable})`);

    return {
      success: true,
      isError: false,
      appId: app.id,
      appName: app.name,
      message: `Aplicativo ${app.name} aberto com sucesso no Windows.`,
    };
  } catch (err) {
    console.error(`[AppLauncher] Falha ao iniciar aplicativo ${app.name}:`, err.message);
    return {
      success: false,
      isError: true,
      message: `Falha ao iniciar o aplicativo ${app.name}: ${err.message}`,
    };
  }
}

/**
 * Ferramenta Zod para registro no ToolRegistry
 */
export const openAppToolDefinition = {
  name: 'open_application',
  description:
    'Abre um aplicativo seguro pré-autorizado no Windows. Aplicativos suportados: "chrome" (Google Chrome), "calculator" (Calculadora), "notepad" (Bloco de Notas), "paint" (Paint), "explorer" (Explorador de Arquivos). Requer permissão explícita.',
  inputSchema: z.object({
    app: z
      .enum(['chrome', 'calculator', 'notepad', 'paint', 'explorer'])
      .describe('Identificador do aplicativo permitido a ser aberto'),
  }),
  handler: async (args) => {
    return launchApplication(args.app);
  },
};
