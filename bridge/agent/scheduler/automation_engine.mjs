/**
 * JARVIS 4.0 — Persistent Event-Driven Automation Engine.
 *
 * Integrates with ProactiveScheduler to support:
 *  - Recurring schedules (every:Ns|Nm|Nh)
 *  - One-shot schedules (at:ISO-8601)
 *  - Condition-monitored automations (hardware pressure, RAM/VRAM thresholds)
 *  - Event-driven triggers (on:<eventName> via emitEvent)
 *  - Controlled retries, safe cancellation, disk persistence across restarts,
 *    execution history, and completion/failure notifications.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const MAX_AUTOMATIONS = 60
const MAX_HISTORY = 100

function parseIntervalMs(schedule) {
  const match = /^every:([1-9][0-9]{0,3})(s|m|h)$/.exec(String(schedule || '').trim())
  if (!match) return null
  const amount = Number(match[1])
  const mult = { s: 1_000, m: 60_000, h: 3_600_000 }[match[2]]
  return amount * mult
}

export class PersistentAutomationEngine {
  constructor({
    storageDir = path.resolve(process.cwd(), 'data', 'scheduler'),
    scheduler = null,
    hardwareManager = null,
    onNotification = () => {},
  } = {}) {
    this.storageDir = path.resolve(storageDir)
    this.storeFile = path.join(this.storageDir, 'automations.json')
    this.scheduler = scheduler
    this.hardwareManager = hardwareManager
    this.onNotification = onNotification
    this.automations = new Map()
    this.history = []
    this.actionHandlers = new Map()
    this._loaded = false

    // Default safe built-in actions
    this.registerActionHandler('notify', async (auto, context) => ({
      notified: true,
      message: auto.payload?.message || auto.title,
      trigger: context?.trigger || 'schedule',
    }))
    this.registerActionHandler('diagnostic_check', async () => {
      const snap = this.hardwareManager ? await this.hardwareManager.getSnapshot().catch(() => null) : null
      return { checked: true, pressure: snap?.pressure || 'UNKNOWN' }
    })

    if (this.scheduler && typeof this.scheduler.registerJob === 'function') {
      try {
        this.scheduler.registerJob('persistent_automations_tick', {
          name: 'Avaliação de automações persistentes e condições',
          intervalMs: 30_000,
          runOnStart: false,
          handler: async () => {
            await this.evaluateDueAutomations()
          },
        })
      } catch {
        // Job já registrado em instância compartilhada
      }
    }
  }

  registerActionHandler(actionType, handler) {
    if (typeof handler !== 'function') throw new TypeError('handler precisa ser função.')
    this.actionHandlers.set(String(actionType), handler)
  }

  async ensureLoaded() {
    if (this._loaded) return
    this._loaded = true
    try {
      const raw = await fs.readFile(this.storeFile, 'utf8')
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed?.automations)) {
        for (const item of parsed.automations.slice(0, MAX_AUTOMATIONS)) {
          if (item && typeof item.id === 'string') {
            this.automations.set(item.id, item)
          }
        }
      }
      if (Array.isArray(parsed?.history)) {
        this.history = parsed.history.slice(-MAX_HISTORY)
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Starts cleanly on corrupt state
      }
    }
  }

  async _persist() {
    await fs.mkdir(this.storageDir, { recursive: true })
    const tmp = `${this.storeFile}.${randomUUID()}.tmp`
    let handle
    try {
      handle = await fs.open(tmp, 'wx', 0o600)
      await handle.writeFile(
        JSON.stringify({
          version: 1,
          updatedAt: new Date().toISOString(),
          automations: [...this.automations.values()],
          history: this.history.slice(-MAX_HISTORY),
        }, null, 2),
        'utf8',
      )
      await handle.sync()
      await handle.close()
      handle = null
      await fs.rename(tmp, this.storeFile)
    } finally {
      if (handle) await handle.close().catch(() => {})
      await fs.rm(tmp, { force: true }).catch(() => {})
    }
  }

  async createAutomation({
    title,
    trigger,
    actionType = 'notify',
    payload = {},
    maxRetries = 2,
    workspace = 'personal',
  } = {}) {
    await this.ensureLoaded()
    if (this.automations.size >= MAX_AUTOMATIONS) {
      throw new RangeError(`Limite de ${MAX_AUTOMATIONS} automações atingido.`)
    }
    const cleanTitle = String(title || '').trim().slice(0, 160)
    const cleanTrigger = String(trigger || '').trim()
    if (!cleanTitle) throw new TypeError('title é obrigatório.')

    const isInterval = parseIntervalMs(cleanTrigger) !== null
    const isOneShot = /^at:.+/.test(cleanTrigger) && Number.isFinite(Date.parse(cleanTrigger.slice(3)))
    const isEvent = /^on:[a-z0-9_.-]{2,64}$/i.test(cleanTrigger)
    const isCondition = /^when:(?:hardware_high|ram_above_\d{2}|vram_above_\d{2})$/i.test(cleanTrigger)
    if (!isInterval && !isOneShot && !isEvent && !isCondition) {
      throw new Error('trigger inválido. Use every:5m, at:ISO-8601, on:evento ou when:hardware_high.')
    }

    const id = 'auto_' + randomUUID().slice(0, 10)
    const now = new Date().toISOString()
    const record = {
      id,
      title: cleanTitle,
      trigger: cleanTrigger,
      triggerKind: isInterval ? 'recurring' : isOneShot ? 'one_shot' : isEvent ? 'event' : 'condition',
      actionType: String(actionType || 'notify'),
      payload: payload && typeof payload === 'object' ? payload : {},
      workspace: String(workspace || 'personal'),
      maxRetries: Math.max(0, Math.min(3, Number(maxRetries) || 0)),
      enabled: true,
      runsCount: 0,
      failuresCount: 0,
      lastRunAt: null,
      lastStatus: null,
      createdAt: now,
    }

    this.automations.set(id, record)
    await this._persist()
    return { ...record }
  }

  async cancelAutomation(id) {
    await this.ensureLoaded()
    const auto = this.automations.get(id)
    if (!auto) return { success: false, reason: 'Automação não encontrada.' }
    auto.enabled = false
    auto.lastStatus = 'cancelled'
    this.automations.delete(id)
    await this._persist()
    return { success: true, id }
  }

  async _executeAutomation(auto, triggerContext = {}) {
    const handler = this.actionHandlers.get(auto.actionType)
    if (!handler) {
      throw new Error(`Ação de automação não registrada: ${auto.actionType}`)
    }

    let lastErr = null
    for (let attempt = 1; attempt <= auto.maxRetries + 1; attempt += 1) {
      try {
        const result = await handler(auto, triggerContext)
        auto.runsCount += 1
        auto.lastRunAt = new Date().toISOString()
        auto.lastStatus = 'completed'
        if (auto.triggerKind === 'one_shot') auto.enabled = false

        const histEntry = {
          runId: 'run_' + randomUUID().slice(0, 8),
          automationId: auto.id,
          title: auto.title,
          status: 'completed',
          attempt,
          result,
          at: auto.lastRunAt,
        }
        this.history.push(histEntry)
        if (this.history.length > MAX_HISTORY) this.history.shift()

        this.onNotification({
          type: 'automation_completed',
          level: 'info',
          message: `Automação "${auto.title}" executada com sucesso.`,
          timestamp: auto.lastRunAt,
        })
        return histEntry
      } catch (err) {
        lastErr = String(err?.message || err)
      }
    }

    auto.failuresCount += 1
    auto.lastRunAt = new Date().toISOString()
    auto.lastStatus = 'failed'
    const failEntry = {
      runId: 'run_' + randomUUID().slice(0, 8),
      automationId: auto.id,
      title: auto.title,
      status: 'failed',
      error: lastErr,
      at: auto.lastRunAt,
    }
    this.history.push(failEntry)
    if (this.history.length > MAX_HISTORY) this.history.shift()

    this.onNotification({
      type: 'automation_failed',
      level: 'warning',
      message: `Automação "${auto.title}" falhou após retentativas: ${lastErr}`,
      timestamp: auto.lastRunAt,
    })
    return failEntry
  }

  async emitEvent(eventName, eventPayload = {}) {
    await this.ensureLoaded()
    const targetTrigger = `on:${String(eventName || '').trim()}`
    const executed = []
    for (const auto of this.automations.values()) {
      if (!auto.enabled || auto.trigger.toLowerCase() !== targetTrigger.toLowerCase()) continue
      const res = await this._executeAutomation(auto, { trigger: targetTrigger, eventPayload })
      executed.push(res)
    }
    if (executed.length > 0) await this._persist()
    return { event: eventName, triggeredCount: executed.length, runs: executed }
  }

  async evaluateDueAutomations(nowMs = Date.now()) {
    await this.ensureLoaded()
    const runs = []
    let hwSnap = null

    for (const auto of this.automations.values()) {
      if (!auto.enabled) continue

      let due = false
      if (auto.triggerKind === 'recurring') {
        const intervalMs = parseIntervalMs(auto.trigger)
        const lastMs = auto.lastRunAt ? Date.parse(auto.lastRunAt) : 0
        if (intervalMs && nowMs - lastMs >= intervalMs) due = true
      } else if (auto.triggerKind === 'one_shot') {
        const targetMs = Date.parse(auto.trigger.slice(3))
        if (Number.isFinite(targetMs) && nowMs >= targetMs && auto.runsCount === 0) due = true
      } else if (auto.triggerKind === 'condition' && this.hardwareManager) {
        if (!hwSnap) hwSnap = await this.hardwareManager.getSnapshot().catch(() => null)
        if (auto.trigger === 'when:hardware_high' && (hwSnap?.pressure === 'HIGH' || hwSnap?.pressure === 'CRITICAL')) {
          const lastMs = auto.lastRunAt ? Date.parse(auto.lastRunAt) : 0
          if (nowMs - lastMs >= 300_000) due = true
        }
      }

      if (due) {
        runs.push(await this._executeAutomation(auto, { trigger: auto.trigger }))
      }
    }

    if (runs.length > 0) await this._persist()
    return runs
  }

  async listAutomations() {
    await this.ensureLoaded()
    return [...this.automations.values()].map((a) => ({ ...a }))
  }

  async getHistory(limit = 20) {
    await this.ensureLoaded()
    return this.history.slice(-Math.max(1, Math.min(limit, MAX_HISTORY)))
  }
}

export function createAutomationToolDefinitions(automationEngine) {
  if (!automationEngine) return []
  return [
    {
      name: 'list_automations',
      description: 'Lista todas as automações persistentes (recorrentes, únicas, por condição ou por evento).',
      inputSchema: z.object({}),
      handler: async () => ({ automations: await automationEngine.listAutomations() }),
    },
    {
      name: 'create_automation',
      description: 'Cria uma automação persistente (every:10m, at:ISO-8601, on:evento ou when:hardware_high) que sobrevive a reinicializações.',
      inputSchema: z.object({
        title: z.string().min(3).max(160),
        trigger: z.string().min(4).max(100),
        actionType: z.enum(['notify', 'diagnostic_check']).default('notify'),
        message: z.string().max(300).optional(),
        workspace: z.string().max(40).default('personal'),
      }),
      handler: async ({ title, trigger, actionType, message, workspace }) =>
        automationEngine.createAutomation({
          title,
          trigger,
          actionType,
          payload: message ? { message } : {},
          workspace,
        }),
    },
    {
      name: 'cancel_automation',
      description: 'Cancela e remove com segurança uma automação persistente pelo ID.',
      inputSchema: z.object({
        id: z.string().min(4).max(64),
      }),
      handler: async ({ id }) => automationEngine.cancelAutomation(id),
    },
    {
      name: 'get_automation_history',
      description: 'Retorna o histórico de execuções, retentativas e falhas das automações persistentes.',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(15),
      }),
      handler: async ({ limit }) => ({ history: await automationEngine.getHistory(limit) }),
    },
  ]
}
