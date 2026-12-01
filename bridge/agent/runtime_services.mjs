/**
 * JARVIS 4.0 — Shared Runtime Services.
 *
 * Centralizes process-wide singletons for the Bridge lifecycle:
 *  - SelfCodingSandboxManager (shared across sessions & turns)
 *  - ProactiveScheduler (hardware pressure monitoring & stale sandbox cleanup)
 *  - Alert broadcast ring-buffer for live HUD notifications
 *  - Read-only sanitized telemetry for /api/evolution
 */

import os from 'node:os'
import path from 'node:path'
import { SelfCodingSandboxManager } from './self_coding/sandbox_manager.mjs'
import { ProactiveScheduler } from './scheduler/proactive_scheduler.mjs'

const MAX_RECENT_ALERTS = 25
const SANDBOX_TTL_MS = 24 * 60 * 60 * 1000
const SANDBOX_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

export class JarvisRuntimeServices {
  constructor({
    projectRoot = path.resolve(process.env.JARVIS_PROJECT_ROOT || process.cwd()),
    sandboxBaseDir = process.env.JARVIS_SANDBOX_DIR || path.join(os.homedir(), '.jarvis', 'sandboxes'),
    hardwareManager = null,
    tickIntervalMs = 60_000,
    alertCooldownMs = 300_000,
    sandboxTtlMs = SANDBOX_TTL_MS,
  } = {}) {
    this.projectRoot = path.resolve(projectRoot)
    this.sandboxBaseDir = path.resolve(sandboxBaseDir)
    this.hardwareManager = hardwareManager
    this.sandboxTtlMs = sandboxTtlMs
    this.recentAlerts = []
    this.alertListeners = new Set()
    this.activePluginManagers = new Set()

    this.sandboxManager = new SelfCodingSandboxManager({
      repoRoot: this.projectRoot,
      sandboxBaseDir: this.sandboxBaseDir,
    })

    this.scheduler = new ProactiveScheduler({
      tickIntervalMs,
      alertCooldownMs,
      hardwareManager,
      onAlert: (alert) => this._handleAlert(alert),
      onMaintenance: (info) => this._handleMaintenance(info),
    })

    this.scheduler.registerJob('sandbox_ttl_cleanup', {
      name: 'Limpeza de sandboxes expiradas (>24h)',
      intervalMs: SANDBOX_CLEANUP_INTERVAL_MS,
      runOnStart: false,
      handler: async () => {
        const res = await this.sandboxManager.cleanupExpiredSandboxes(this.sandboxTtlMs)
        if (res.removedCount > 0) {
          this._handleAlert({
            type: 'sandbox_cleanup',
            level: 'info',
            message: `${res.removedCount} sandbox(es) de evolução expirada(s) removida(s) automaticamente.`,
            timestamp: new Date().toISOString(),
          })
        }
      },
    })
  }

  _handleAlert(rawAlert) {
    const safeAlert = {
      type: String(rawAlert?.type || 'system_alert').slice(0, 64),
      level: String(rawAlert?.level || 'info').slice(0, 16),
      message: String(rawAlert?.message || 'Alerta proativo do sistema.').slice(0, 300),
      timestamp: typeof rawAlert?.timestamp === 'string' ? rawAlert.timestamp : new Date().toISOString(),
    }
    this.recentAlerts.push(safeAlert)
    if (this.recentAlerts.length > MAX_RECENT_ALERTS) {
      this.recentAlerts.shift()
    }
    for (const listener of this.alertListeners) {
      try {
        listener(safeAlert)
      } catch {
        // Listener externo não pode quebrar o ciclo do scheduler.
      }
    }
  }

  _handleMaintenance(info) {
    if (info && info.error) {
      this._handleAlert({
        type: 'maintenance_warning',
        level: 'warning',
        message: `Manutenção em segundo plano relatou aviso: ${String(info.error).slice(0, 160)}`,
        timestamp: new Date().toISOString(),
      })
    }
  }

  subscribeAlerts(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('listener precisa ser uma função.')
    }
    this.alertListeners.add(listener)
    return () => {
      this.alertListeners.delete(listener)
    }
  }

  trackPluginManager(pluginManager) {
    if (!pluginManager) return () => {}
    this.activePluginManagers.add(pluginManager)
    return () => {
      this.activePluginManagers.delete(pluginManager)
    }
  }

  start() {
    return this.scheduler.start()
  }

  stop() {
    return this.scheduler.stop()
  }

  getTelemetry() {
    const sandboxes = this.sandboxManager.listActiveSandboxes().map((sb) => ({
      sandboxId: sb.sandboxId,
      taskName: sb.taskName,
      branchName: sb.suggestedBranchName,
      status: sb.status,
      createdAt: sb.createdAt,
      modifiedFilesCount: sb.modifiedFiles.length,
      staticAuditClean: sb.qualityGate?.staticAudit?.clean ?? null,
      staticFindingsCount: sb.qualityGate?.staticAudit?.findingsCount ?? null,
      hasProposal: Boolean(sb.proposal),
      readyForMerge: Boolean(sb.proposal?.readyForMerge),
    }))

    const pluginMap = new Map()
    for (const manager of this.activePluginManagers) {
      for (const plugin of manager.listActivePlugins()) {
        pluginMap.set(plugin.name, {
          name: plugin.name,
          version: plugin.version,
          toolsCount: plugin.registeredTools.length,
          loadedAt: plugin.loadedAt,
        })
      }
    }

    const jobs = this.scheduler.getJobsStatus()
    return {
      ok: true,
      version: '4.0',
      scheduler: {
        running: this.scheduler.isRunning,
        jobsCount: jobs.length,
        jobs,
      },
      evolution: {
        activeSandboxesCount: sandboxes.length,
        proposalsCount: sandboxes.filter((s) => s.hasProposal).length,
        sandboxes,
      },
      plugins: {
        activeCount: pluginMap.size,
        items: [...pluginMap.values()],
      },
      recentAlerts: this.recentAlerts.slice(-10),
      generatedAt: new Date().toISOString(),
    }
  }
}
