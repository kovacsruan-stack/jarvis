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
import { ExecutionPolicyLayer } from './security/execution_policy.mjs'
import { AdaptiveLearningEngine } from './learning/adaptive_learning.mjs'
import { AutonomyEngine } from './autonomy/autonomy_engine.mjs'
import { PersistentAutomationEngine } from './scheduler/automation_engine.mjs'
import { JarvisSkillsEngine, DialogSessionManager } from './skills/skills_engine.mjs'
import { AudioFocusManager, DialogUXStateAggregator, LocalDeviceRegistry } from './skills/audio_focus_and_devices.mjs'
import { registerBuiltinModularSkills } from './skills/builtin_skills.mjs'
import { CapabilityRegistry } from './capabilities/capability_registry.mjs'
import { CapabilityExecutor } from './capabilities/capability_executor.mjs'
import { populateCapabilityRegistry } from './capabilities/catalog_400.mjs'
import { HomeAssistantAdapter } from '../integrations/home_assistant_adapter.mjs'
import { ConversationalIntelligence } from './skills/conversational_intelligence.mjs'
import { MultimodalPresentationEngine } from './multimodal/presentation_engine.mjs'
import { PlannerEngine } from './autonomy/planner_engine.mjs'
import { HybridKnowledgeStore } from './knowledge/hybrid_knowledge_store.mjs'
import { IntelligencePerWattTelemetry } from './telemetry/ipw_telemetry.mjs'
import { MorningDigestService, registerMorningDigestSkill } from './autonomy/morning_digest.mjs'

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

    const dataRoot = path.join(this.projectRoot, 'data')
    this.policyLayer = new ExecutionPolicyLayer({
      auditDir: path.join(dataRoot, 'audit'),
      rollbackDir: path.join(dataRoot, 'rollback'),
    })
    this.learningEngine = new AdaptiveLearningEngine({
      storageDir: path.join(dataRoot, 'learning'),
    })
    this.audioFocus = new AudioFocusManager()
    this.dialogState = new DialogUXStateAggregator()
    this.deviceRegistry = new LocalDeviceRegistry()

    this.capabilityRegistry = new CapabilityRegistry()
    populateCapabilityRegistry(this.capabilityRegistry)
    this.capabilityExecutor = new CapabilityExecutor({
      registry: this.capabilityRegistry,
      policyLayer: this.policyLayer,
    })
    this.homeAssistantAdapter = new HomeAssistantAdapter({
      policyLayer: this.policyLayer,
      deviceRegistry: this.deviceRegistry,
    })
    this.conversationalIntelligence = new ConversationalIntelligence()
    this.presentationEngine = new MultimodalPresentationEngine()
    this.knowledgeStore = new HybridKnowledgeStore({
      storageDir: path.join(dataRoot, 'knowledge'),
    })
    this.ipwTelemetry = new IntelligencePerWattTelemetry()
    this.plannerEngine = new PlannerEngine({
      capabilityRegistry: this.capabilityRegistry,
      policyLayer: this.policyLayer,
      homeAssistantAdapter: this.homeAssistantAdapter,
      presentationEngine: this.presentationEngine,
    })
    this.morningDigest = new MorningDigestService({
      homeAssistantAdapter: this.homeAssistantAdapter,
      plannerEngine: this.plannerEngine,
      ipwTelemetry: this.ipwTelemetry,
      presentationEngine: this.presentationEngine,
      learningEngine: this.learningEngine,
    })

    this.scheduler = new ProactiveScheduler({
      tickIntervalMs,
      alertCooldownMs,
      hardwareManager,
      onAlert: (alert) => this._handleAlert(alert),
      onMaintenance: (info) => this._handleMaintenance(info),
    })

    this.autonomyEngine = new AutonomyEngine({
      storageDir: path.join(dataRoot, 'autonomy'),
      policyLayer: this.policyLayer,
      learningEngine: this.learningEngine,
      hardwareManager,
      capabilityRegistry: this.capabilityRegistry,
      onNotification: (alert) => this._handleAlert(alert),
    })

    this.automationEngine = new PersistentAutomationEngine({
      storageDir: path.join(dataRoot, 'scheduler'),
      scheduler: this.scheduler,
      hardwareManager,
      onNotification: (alert) => this._handleAlert(alert),
    })

    this.skillsEngine = new JarvisSkillsEngine({
      sessionManager: new DialogSessionManager({ storageDir: path.join(dataRoot, 'sessions') }),
      policyLayer: this.policyLayer,
      audioFocus: this.audioFocus,
      dialogState: this.dialogState,
      capabilityRegistry: this.capabilityRegistry,
      conversationalIntelligence: this.conversationalIntelligence,
    })
    registerBuiltinModularSkills(this.skillsEngine, {
      deviceRegistry: this.deviceRegistry,
      automationEngine: this.automationEngine,
      learningEngine: this.learningEngine,
    })
    registerMorningDigestSkill(this.skillsEngine, this.morningDigest)

    this.scheduler.registerJob('adaptive_memory_consolidation', {
      name: 'Consolidação periódica da memória adaptativa',
      intervalMs: 12 * 60 * 60 * 1000,
      runOnStart: false,
      handler: async () => {
        await this.learningEngine.consolidate()
      },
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
      autonomy: {
        tasksCount: this.autonomyEngine.tasks.size,
        recentAuditsCount: this.policyLayer.recentAuditEntries.length,
      },
      skills: {
        registeredCount: this.skillsEngine.skills.size,
      },
      devices: {
        discoveredCount: this.deviceRegistry.endpoints.size,
      },
      capabilities: this.capabilityRegistry.getSummary(),
      homeAssistant: {
        configured: this.homeAssistantAdapter.isConfigured(),
        supportedDomainsCount: this.homeAssistantAdapter.getSupportedDomains().length,
        websocketConnected: this.homeAssistantAdapter.wsClient.connected,
      },
      dialogState: this.dialogState.getSnapshot().state,
      audioFocus: this.audioFocus.getSnapshot(),
      recentAlerts: this.recentAlerts.slice(-10),
      generatedAt: new Date().toISOString(),
    }
  }
}
