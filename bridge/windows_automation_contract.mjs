/**
 * JARVIS Windows Automation Architecture & Safe Controller Contract.
 *
 * Implements the architecture specified in docs/integrations/INTEGRATION_CATALOG.md:
 * 1. Primary backend: Windows MCP Server (UI Automation).
 * 2. Specialized fallbacks: FlaUI-MCP and pywinauto.
 * 3. WindowControllerLock: strictly prevents multiple controllers from driving
 *    the same target window simultaneously.
 * 4. Safety boundaries (R0-R4):
 *    - R0: queries (list windows, inspect accessibility tree, take window screenshot).
 *    - R1: focus window, bring to front, safe navigation.
 *    - R2: semantic click, fill text input, send keystroke (requires confirmation).
 *    - R3: critical interaction with sensitive dialogs (requires explicit approval).
 *    - R4: arbitrary powershell, registry edits, service modifications, UAC elevation
 *          -> ALWAYS BLOCKED by default.
 */

export const RiskLevel = Object.freeze({
  R0_QUERY: 'R0',
  R1_REVERSIBLE: 'R1',
  R2_RECOVERABLE_CONFIRMATION: 'R2',
  R3_EXTERNAL_SENSITIVE: 'R3',
  R4_DESTRUCTIVE_BLOCKED: 'R4',
});

export const BackendType = Object.freeze({
  WINDOWS_MCP_SERVER: 'windows_mcp_server',
  FLAUI_MCP: 'flaui_mcp',
  PYWINAUTO: 'pywinauto',
});

// Operations categorically forbidden from automated execution
export const FORBIDDEN_WINDOWS_OPERATIONS = Object.freeze([
  'powershell_eval',
  'cmd_exec',
  'registry_write',
  'registry_delete',
  'service_create',
  'service_start',
  'service_stop',
  'service_delete',
  'elevate_privileges',
  'uac_bypass',
  'diskpart_exec',
  'format_drive',
]);

/**
 * WindowControllerLock
 * Prevents race conditions and collision between concurrent UI controllers.
 */
export class WindowControllerLock {
  constructor() {
    // Map<windowHandleOrTitle, { controller: BackendType, acquiredAt: number, leaseTimeoutMs: number }>
    this._locks = new Map();
    this.DEFAULT_LEASE_MS = 30_000;
  }

  acquire(target, controller, leaseTimeoutMs = this.DEFAULT_LEASE_MS) {
    const key = String(target).trim().toLowerCase();
    const now = Date.now();
    const existing = this._locks.get(key);

    if (existing && (now - existing.acquiredAt < existing.leaseTimeoutMs)) {
      if (existing.controller !== controller) {
        throw new Error(
          `Conflito de automação: a janela '${target}' já está sob controle de '${existing.controller}'. ` +
          `Ações simultâneas por múltiplos controladores são proibidas.`
        );
      }
      // Renew lease
      existing.acquiredAt = now;
      existing.leaseTimeoutMs = leaseTimeoutMs;
      return true;
    }

    this._locks.set(key, { controller, acquiredAt: now, leaseTimeoutMs });
    return true;
  }

  release(target, controller) {
    const key = String(target).trim().toLowerCase();
    const existing = this._locks.get(key);
    if (!existing) return false;

    if (existing.controller === controller) {
      this._locks.delete(key);
      return true;
    }
    return false;
  }

  getActiveController(target) {
    const key = String(target).trim().toLowerCase();
    const existing = this._locks.get(key);
    if (!existing) return null;

    if (Date.now() - existing.acquiredAt >= existing.leaseTimeoutMs) {
      this._locks.delete(key);
      return null;
    }
    return existing.controller;
  }
}

/**
 * WindowsAutomationGuard
 * Enforces risk classification and security policies for desktop automation.
 */
export class WindowsAutomationGuard {
  static classifyAction(actionName) {
    const act = String(actionName).toLowerCase();

    if (FORBIDDEN_WINDOWS_OPERATIONS.includes(act)) {
      return RiskLevel.R4_DESTRUCTIVE_BLOCKED;
    }

    if (['list_windows', 'inspect_accessibility_tree', 'get_window_screenshot', 'find_element'].includes(act)) {
      return RiskLevel.R0_QUERY;
    }

    if (['focus_window', 'minimize_window', 'restore_window'].includes(act)) {
      return RiskLevel.R1_REVERSIBLE;
    }

    if (['click_control', 'fill_field', 'send_hotkey', 'press_key'].includes(act)) {
      return RiskLevel.R2_RECOVERABLE_CONFIRMATION;
    }

    if (['close_window', 'upload_file_dialog', 'save_file_dialog'].includes(act)) {
      return RiskLevel.R3_EXTERNAL_SENSITIVE;
    }

    return RiskLevel.R4_DESTRUCTIVE_BLOCKED;
  }

  static validateAction(actionName) {
    const risk = this.classifyAction(actionName);
    if (risk === RiskLevel.R4_DESTRUCTIVE_BLOCKED) {
      return {
        allowed: false,
        risk,
        reason: `Operação '${actionName}' é considerada crítica/destrutiva (R4) e está bloqueada por padrão de segurança.`,
      };
    }
    return {
      allowed: true,
      risk,
      requiresApproval: risk === RiskLevel.R2_RECOVERABLE_CONFIRMATION || risk === RiskLevel.R3_EXTERNAL_SENSITIVE,
    };
  }
}
