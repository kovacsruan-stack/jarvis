/**
 * JARVIS — Proactive scheduler with bounded jobs and non-overlapping ticks.
 */
import { z } from 'zod'

export class ProactiveScheduler {
  constructor({
    tickIntervalMs = 60_000,
    alertCooldownMs = 300_000,
    hardwareManager = null,
    onAlert = () => {},
    onMaintenance = () => {},
  } = {}) {
    if (!Number.isInteger(tickIntervalMs) || tickIntervalMs < 10 || tickIntervalMs > 3_600_000) {
      throw new RangeError('tickIntervalMs deve estar entre 10 ms e 1 hora.')
    }
    if (!Number.isInteger(alertCooldownMs) || alertCooldownMs < 1_000 || alertCooldownMs > 86_400_000) {
      throw new RangeError('alertCooldownMs deve estar entre 1 segundo e 24 horas.')
    }
    if (hardwareManager !== null && typeof hardwareManager.getSnapshot !== 'function') {
      throw new TypeError('hardwareManager precisa expor getSnapshot().')
    }
    if (typeof onAlert !== 'function' || typeof onMaintenance !== 'function') {
      throw new TypeError('Callbacks do scheduler precisam ser funções.')
    }

    this.tickIntervalMs = tickIntervalMs
    this.alertCooldownMs = alertCooldownMs
    this.hardwareManager = hardwareManager
    this.onAlert = onAlert
    this.onMaintenance = onMaintenance
    this.jobs = new Map()
    this.timer = null
    this.isRunning = false
    this.tickInProgress = false
    this.tickPromise = Promise.resolve()
    this.lastTickAt = null
    this.lastAlertAt = 0
    this.lastAlertFingerprint = null
  }

  registerJob(id, { name, intervalMs = 60_000, runOnStart = false, handler } = {}) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{3,64}$/.test(id)) {
      throw new TypeError('id deve conter de 3 a 64 caracteres seguros.')
    }
    if (this.jobs.has(id)) throw new Error('Já existe um job com esse id.')
    if (this.jobs.size >= 100) throw new RangeError('Limite de 100 jobs atingido.')
    if (!Number.isInteger(intervalMs) || intervalMs < 1 || intervalMs > 31_536_000_000) {
      throw new RangeError('intervalMs deve estar entre 1 ms e 365 dias.')
    }
    if (typeof runOnStart !== 'boolean' || typeof handler !== 'function') {
      throw new TypeError('runOnStart deve ser booleano e handler deve ser função.')
    }

    const now = Date.now()
    const job = {
      id,
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 100) : id,
      intervalMs,
      handler,
      lastRunAt: runOnStart ? now - intervalMs : now,
      runsCount: 0,
      failuresCount: 0,
      lastError: null,
      lastDurationMs: null,
      enabled: true,
    }
    this.jobs.set(id, job)
    return this._publicJob(job)
  }

  setJobEnabled(id, enabled) {
    if (typeof enabled !== 'boolean') throw new TypeError('enabled deve ser booleano.')
    const job = this.jobs.get(id)
    if (!job) return false
    job.enabled = enabled
    return true
  }

  removeJob(id) {
    return this.jobs.delete(id)
  }

  start() {
    if (this.isRunning) return false
    this.isRunning = true
    this._scheduleNextTick()
    return true
  }

  stop() {
    this.isRunning = false
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    return true
  }

  async waitForIdle() {
    await this.tickPromise
  }

  _scheduleNextTick() {
    if (!this.isRunning || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.tickPromise = this._tick()
        .catch((error) => this._safeAlert({
          type: 'scheduler_error',
          message: String(error?.message || 'scheduler_tick_failed').slice(0, 300),
          timestamp: new Date().toISOString(),
        }))
        .finally(() => this._scheduleNextTick())
    }, this.tickIntervalMs)
    this.timer.unref?.()
  }

  async _tick() {
    if (!this.isRunning || this.tickInProgress) return
    this.tickInProgress = true
    const now = Date.now()
    this.lastTickAt = new Date(now).toISOString()

    try {
      for (const job of [...this.jobs.values()]) {
        if (!this.isRunning) break
        if (!job.enabled || now - job.lastRunAt < job.intervalMs) continue

        job.lastRunAt = now
        job.runsCount += 1
        const startedAt = Date.now()
        try {
          await job.handler({ jobId: job.id, scheduledAt: this.lastTickAt })
          job.lastError = null
          job.lastDurationMs = Date.now() - startedAt
          try {
            await this.onMaintenance({
              type: 'job_completed',
              jobId: job.id,
              name: job.name,
              runsCount: job.runsCount,
              durationMs: job.lastDurationMs,
              completed: true,
            })
          } catch {
            // Falha de telemetria não altera o resultado do job.
          }
        } catch (error) {
          job.failuresCount += 1
          job.lastError = String(error?.message || 'scheduled_job_failed').slice(0, 300)
          job.lastDurationMs = Date.now() - startedAt
        }
      }

      if (this.hardwareManager) {
        try {
          const snapshot = await this.hardwareManager.getSnapshot()
          const warnings = Array.isArray(snapshot.resourceWarnings)
            ? snapshot.resourceWarnings.filter((warning) => warning.severity === 'critical')
            : []
          const highPressure = ['CRITICAL', 'HIGH'].includes(snapshot.pressure)
          if (highPressure || warnings.length > 0) {
            const fingerprint = [
              snapshot.pressure || 'unknown',
              ...warnings.map((warning) => warning.code).sort(),
            ].join(':')
            if (fingerprint !== this.lastAlertFingerprint ||
                now - this.lastAlertAt >= this.alertCooldownMs) {
              const delivered = await this._safeAlert({
                type: 'hardware_pressure',
                pressure: snapshot.pressure || 'unknown',
                warnings,
                vramUsedPercent: snapshot.gpu?.vramUsedPercent ?? null,
                ramUsedPercent: snapshot.ram?.usedPercent ?? null,
                timestamp: this.lastTickAt,
              })
              if (delivered) {
                this.lastAlertAt = now
                this.lastAlertFingerprint = fingerprint
              }
            }
          } else {
            this.lastAlertFingerprint = null
          }
        } catch {
          // Falha no probe não interrompe o scheduler.
        }
      }
    } finally {
      this.tickInProgress = false
    }
  }

  async _safeAlert(alert) {
    try {
      await this.onAlert(alert)
      return true
    } catch {
      // Callbacks externos não podem derrubar o ciclo do scheduler.
      return false
    }
  }

  _publicJob(job) {
    return {
      id: job.id,
      name: job.name,
      intervalMs: job.intervalMs,
      runsCount: job.runsCount,
      failuresCount: job.failuresCount,
      lastRunAt: job.lastRunAt ? new Date(job.lastRunAt).toISOString() : null,
      lastError: job.lastError,
      lastDurationMs: job.lastDurationMs,
      enabled: job.enabled,
    }
  }

  getJobsStatus() {
    return Array.from(this.jobs.values(), (job) => this._publicJob(job))
  }
}

/**
 * Cria definições Zod para gerenciamento do scheduler proativo pelo JARVIS
 */
export function createSchedulerToolDefinitions(scheduler) {
  if (!scheduler) return []
  return [
    {
      name: 'list_scheduled_tasks',
      description: 'Lista todas as tarefas proativas agendadas, seu intervalo, última execução e status de integridade.',
      inputSchema: z.object({}),
      handler: async () => ({
        tasks: scheduler.getJobsStatus(),
      }),
    },
    {
      name: 'toggle_scheduled_task',
      description: 'Ativa ou desativa uma tarefa agendada pelo seu identificador.',
      inputSchema: z.object({
        taskId: z.string().min(3).max(64).describe('Identificador da tarefa agendada'),
        enabled: z.boolean().describe('true para habilitar, false para desabilitar'),
      }),
      handler: async ({ taskId, enabled }) => {
        const success = scheduler.setJobEnabled(taskId, enabled)
        return { success, taskId, enabled }
      },
    },
  ]
}
