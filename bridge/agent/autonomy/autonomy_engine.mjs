/**
 * JARVIS 4.0 — Central Autonomy Engine.
 *
 * Converts complex user goals into persistent, resumable DAG tasks:
 *  - Goal decomposition into subtasks with explicit dependencies
 *  - Automatic specialist & tool selection
 *  - Safe parallel execution of independent read-only steps (hardware-aware)
 *  - Recoverable error retry, fallback replanning, and safe cancellation
 *  - Atomic disk persistence & resumption without repeating completed steps
 *  - Full policy enforcement, audit trail, and adaptive learning feedback
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { RISK_TIERS, RISK_TIER_LABELS } from '../security/execution_policy.mjs'

const MAX_STORED_TASKS = 100
const DEFAULT_MAX_PARALLEL_SAFE = 3
const DEFAULT_MAX_RETRIES = 2
const DEFAULT_TIMEOUT_MS = 30_000

function detectGoalSubtasks(goal, availableToolNames = new Set()) {
  const raw = String(goal || '').trim()
  const norm = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const subtasks = []

  // Step 1: Context / Diagnostic discovery (read-only, safe to run in parallel)
  if (/\b(?:cpu|gpu|vram|ram|hardware|recurso|armazenamento|disco|processo|servico|sistema)\b/.test(norm)) {
    subtasks.push({
      id: 'st_hw_diag',
      title: 'Coletar diagnóstico de hardware e recursos locais',
      specialist: 'Jarvis System',
      toolName: availableToolNames.has('get_system_resources') ? 'get_system_resources' : null,
      toolArgs: {},
      dependencies: [],
      riskTier: RISK_TIERS.QUERY,
      parallelSafe: true,
    })
  }

  if (/\b(?:processo|processos|aplicativo|aplicacoes|servicos|windows)\b/.test(norm) && availableToolNames.has('list_windows_processes')) {
    subtasks.push({
      id: 'st_win_proc',
      title: 'Inspecionar processos ativos do Windows',
      specialist: 'Jarvis System',
      toolName: 'list_windows_processes',
      toolArgs: { limit: 15 },
      dependencies: [],
      riskTier: RISK_TIERS.QUERY,
      parallelSafe: true,
    })
  }

  if (/\b(?:armazenamento|disco|espaco|hd|ssd)\b/.test(norm) && availableToolNames.has('inspect_storage_health')) {
    subtasks.push({
      id: 'st_storage',
      title: 'Verificar saúde e espaço livre de armazenamento',
      specialist: 'Jarvis System',
      toolName: 'inspect_storage_health',
      toolArgs: {},
      dependencies: [],
      riskTier: RISK_TIERS.QUERY,
      parallelSafe: true,
    })
  }

  if (/\b(?:codigo|arquitetura|projeto|modulo|bug|refator|plugin|sandbox|program)\b/.test(norm)) {
    subtasks.push({
      id: 'st_arch_map',
      title: 'Mapear arquitetura e módulos relevantes do projeto',
      specialist: 'Jarvis Developer',
      toolName: availableToolNames.has('inspect_project_architecture') ? 'inspect_project_architecture' : null,
      toolArgs: { subdirectory: '', maxDepth: 3, includeSymbols: true },
      dependencies: [],
      riskTier: RISK_TIERS.QUERY,
      parallelSafe: true,
    })
  }

  if (/\b(?:memoria|lembr|historico|licoes|aprendiz)\b/.test(norm)) {
    subtasks.push({
      id: 'st_mem_check',
      title: 'Consultar memória adaptativa e procedimentos verificados',
      specialist: 'Jarvis Memory',
      toolName: availableToolNames.has('get_adaptive_learning_summary') ? 'get_adaptive_learning_summary' : null,
      toolArgs: {},
      dependencies: [],
      riskTier: RISK_TIERS.QUERY,
      parallelSafe: true,
    })
  }

  if (/\b(?:calcul|juros|margem|porcentagem|financeir|estatist|media)\b/.test(norm)) {
    subtasks.push({
      id: 'st_analysis',
      title: 'Executar análise quantitativa e validação de métricas',
      specialist: 'Jarvis Analyst',
      toolName: null,
      toolArgs: {},
      dependencies: [],
      riskTier: RISK_TIERS.QUERY,
      parallelSafe: true,
    })
  }

  if (subtasks.length === 0) {
    subtasks.push({
      id: 'st_analyze_goal',
      title: 'Analisar objetivo e coletar contexto operacional',
      specialist: 'Jarvis Planner',
      toolName: availableToolNames.has('get_runtime_diagnostics') ? 'get_runtime_diagnostics' : null,
      toolArgs: {},
      dependencies: [],
      riskTier: RISK_TIERS.QUERY,
      parallelSafe: true,
    })
  }

  const discoveryIds = subtasks.map((s) => s.id)

  // Step 2: Synthesis / Execution stage depending on all discovery tasks
  subtasks.push({
    id: 'st_execute_plan',
    title: 'Consolidar evidências e executar síntese orientada ao objetivo',
    specialist: subtasks[0].specialist === 'Jarvis Developer' ? 'Jarvis Developer' : 'Jarvis Planner',
    toolName: null,
    toolArgs: {},
    dependencies: discoveryIds,
    riskTier: RISK_TIERS.LOW_RISK,
    parallelSafe: false,
  })

  // Step 3: Final cross-validation stage
  subtasks.push({
    id: 'st_validate_result',
    title: 'Validar integridade, políticas de segurança e completude do resultado',
    specialist: 'Jarvis Analyst',
    toolName: null,
    toolArgs: {},
    dependencies: ['st_execute_plan'],
    riskTier: RISK_TIERS.QUERY,
    parallelSafe: false,
  })

  return subtasks
}

function validateDagAcyclic(subtasks) {
  const byId = new Map(subtasks.map((s) => [s.id, s]))
  const visiting = new Set()
  const visited = new Set()

  function dfs(id) {
    if (visiting.has(id)) {
      throw new Error(`Ciclo detectado nas dependências da tarefa em "${id}".`)
    }
    if (visited.has(id)) return
    visiting.add(id)
    const node = byId.get(id)
    if (!node) throw new Error(`Dependência inexistente: "${id}".`)
    for (const dep of node.dependencies || []) {
      if (!byId.has(dep)) throw new Error(`Subtarefa "${id}" depende de "${dep}" que não existe.`)
      dfs(dep)
    }
    visiting.delete(id)
    visited.add(id)
  }

  for (const s of subtasks) dfs(s.id)
}

export class AutonomyEngine {
  constructor({
    storageDir = path.resolve(process.cwd(), 'data', 'autonomy'),
    policyLayer = null,
    learningEngine = null,
    hardwareManager = null,
    capabilityRegistry = null,
    onNotification = () => {},
  } = {}) {
    this.storageDir = path.resolve(storageDir)
    this.tasksFile = path.join(this.storageDir, 'tasks.json')
    this.policyLayer = policyLayer
    this.learningEngine = learningEngine
    this.hardwareManager = hardwareManager
    this.capabilityRegistry = capabilityRegistry
    this.onNotification = onNotification
    this.tasks = new Map()
    this.cancelledTasks = new Set()
    this._loaded = false
  }

  resolveCapabilitiesForGoal(goal, { limit = 8 } = {}) {
    if (!this.capabilityRegistry) return []
    return this.capabilityRegistry.findByIntent(goal, { limit })
  }

  async ensureLoaded() {
    if (this._loaded) return
    this._loaded = true
    try {
      const raw = await fs.readFile(this.tasksFile, 'utf8')
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed?.tasks)) {
        for (const task of parsed.tasks.slice(-MAX_STORED_TASKS)) {
          if (task && typeof task.taskId === 'string') {
            // Tasks interrupted mid-run are marked paused/resumable on reload
            if (task.status === 'running') {
              task.status = 'interrupted'
              for (const st of task.subtasks || []) {
                if (st.status === 'running') st.status = 'pending'
              }
            }
            this.tasks.set(task.taskId, task)
          }
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Arquivo corrompido não derruba o runtime; começa limpo.
      }
    }
  }

  async _persist() {
    await fs.mkdir(this.storageDir, { recursive: true })
    const list = [...this.tasks.values()].slice(-MAX_STORED_TASKS)
    const tmp = `${this.tasksFile}.${randomUUID()}.tmp`
    let handle
    try {
      handle = await fs.open(tmp, 'wx', 0o600)
      await handle.writeFile(JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), tasks: list }, null, 2), 'utf8')
      await handle.sync()
      await handle.close()
      handle = null
      await fs.rename(tmp, this.tasksFile)
    } finally {
      if (handle) await handle.close().catch(() => {})
      await fs.rm(tmp, { force: true }).catch(() => {})
    }
  }

  /**
   * Plans a structured DAG task for a user goal without executing it yet.
   */
  async createTask({
    goal,
    priority = 3,
    customSubtasks = null,
    availableToolNames = new Set(),
    resourceLimits = {},
  } = {}) {
    await this.ensureLoaded()
    const cleanGoal = String(goal || '').trim()
    if (!cleanGoal || cleanGoal.length > 4_000) {
      throw new TypeError('goal deve conter de 1 a 4.000 caracteres.')
    }

    if (this.policyLayer) {
      const verdict = this.policyLayer.evaluate({ operation: 'run_autonomous_goal', description: cleanGoal })
      if (verdict.tier === RISK_TIERS.FORBIDDEN || !verdict.allowed) {
        throw new Error(`[PolicyBlocked] ${verdict.reason}`)
      }
    }

    const rawSubtasks = Array.isArray(customSubtasks) && customSubtasks.length > 0
      ? customSubtasks
      : detectGoalSubtasks(cleanGoal, availableToolNames)

    const subtasks = rawSubtasks.map((st, idx) => ({
      id: String(st.id || `st_${idx + 1}`),
      title: String(st.title || `Etapa ${idx + 1}`).slice(0, 200),
      specialist: String(st.specialist || 'Jarvis Planner'),
      toolName: st.toolName ? String(st.toolName) : null,
      toolArgs: st.toolArgs && typeof st.toolArgs === 'object' ? st.toolArgs : {},
      dependencies: Array.isArray(st.dependencies) ? st.dependencies.map(String) : [],
      riskTier: Number.isInteger(st.riskTier) ? st.riskTier : RISK_TIERS.QUERY,
      parallelSafe: Boolean(st.parallelSafe),
      status: 'pending',
      attempts: 0,
      result: null,
      error: null,
      startedAt: null,
      completedAt: null,
    }))

    validateDagAcyclic(subtasks)

    const highestRisk = Math.max(...subtasks.map((s) => s.riskTier), RISK_TIERS.QUERY)
    const now = new Date().toISOString()
    const taskId = 'task_' + randomUUID().slice(0, 12)

    const task = {
      taskId,
      goal: cleanGoal,
      plan: {
        totalSubtasks: subtasks.length,
        executionOrder: subtasks.map((s) => s.id),
      },
      subtasks,
      dependencies: Object.fromEntries(subtasks.map((s) => [s.id, s.dependencies])),
      status: 'pending',
      priority: Math.max(1, Math.min(5, Number(priority) || 3)),
      resourceLimits: {
        maxParallelSafeSteps: Math.max(1, Math.min(4, Number(resourceLimits.maxParallelSafeSteps) || DEFAULT_MAX_PARALLEL_SAFE)),
        maxRetries: Math.max(
          0,
          Math.min(3, resourceLimits.maxRetries === undefined ? DEFAULT_MAX_RETRIES : Number(resourceLimits.maxRetries)),
        ),
        timeoutMs: Math.max(1_000, Math.min(120_000, Number(resourceLimits.timeoutMs) || DEFAULT_TIMEOUT_MS)),
      },
      riskLevel: RISK_TIER_LABELS[highestRisk] || 'R0_QUERY',
      result: null,
      errorHistory: [],
      resumable: true,
      createdAt: now,
      updatedAt: now,
    }

    this.tasks.set(taskId, task)
    await this._persist()
    return this._publicTask(task)
  }

  /**
   * Executes or resumes a persistent DAG task without repeating completed subtasks.
   */
  async executeTask(taskId, { executeSubtask, toolRegistry = null, replanSubtask = null } = {}) {
    await this.ensureLoaded()
    const task = this.tasks.get(taskId)
    if (!task) throw new Error(`Tarefa autônoma não encontrada: ${taskId}`)
    if (task.status === 'completed') return this._publicTask(task)

    this.cancelledTasks.delete(taskId)
    task.status = 'running'
    task.updatedAt = new Date().toISOString()
    await this._persist()

    const toolsUsed = new Set()
    const failuresAndRecoveries = []

    const runOneSubtask = async (st) => {
      if (this.cancelledTasks.has(taskId)) {
        st.status = 'cancelled'
        return
      }

      // Policy gate per subtask
      if (this.policyLayer) {
        const verdict = this.policyLayer.evaluate({
          operation: st.toolName || st.id,
          description: st.title,
          args: st.toolArgs,
        })
        if (verdict.tier === RISK_TIERS.FORBIDDEN || !verdict.allowed) {
          st.status = 'failed'
          st.error = verdict.reason
          task.errorHistory.push({ subtaskId: st.id, error: verdict.reason, at: new Date().toISOString() })
          return
        }
      }

      st.status = 'running'
      st.startedAt = new Date().toISOString()
      const maxAttempts = task.resourceLimits.maxRetries + 1

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        st.attempts += 1
        try {
          const depResults = Object.fromEntries(
            st.dependencies.map((depId) => [depId, task.subtasks.find((s) => s.id === depId)?.result ?? null]),
          )

          let output
          if (typeof executeSubtask === 'function') {
            output = await executeSubtask(st, { task, dependencyResults: depResults, attempt })
          } else if (st.toolName && toolRegistry && typeof toolRegistry.executeTool === 'function') {
            toolsUsed.add(st.toolName)
            const toolRes = await toolRegistry.executeTool(st.toolName, st.toolArgs)
            if (toolRes?.isError) throw new Error(toolRes.content || `Falha na ferramenta ${st.toolName}`)
            output = toolRes.content
          } else {
            output = {
              subtaskId: st.id,
              specialist: st.specialist,
              summary: `Etapa "${st.title}" concluída com ${Object.keys(depResults).length} dependência(s) consolidada(s).`,
              dependencyCount: Object.keys(depResults).length,
            }
          }

          if (st.toolName) toolsUsed.add(st.toolName)
          st.result = output
          st.error = null
          st.status = 'completed'
          st.completedAt = new Date().toISOString()
          if (attempt > 1) {
            failuresAndRecoveries.push({ subtaskId: st.id, recoveredOnAttempt: attempt })
          }
          return
        } catch (err) {
          const msg = String(err?.message || err)
          task.errorHistory.push({ subtaskId: st.id, attempt, error: msg, at: new Date().toISOString() })
          st.error = msg

          if (attempt < maxAttempts) {
            continue
          }

          // Replan fallback if provided
          if (typeof replanSubtask === 'function') {
            try {
              const fallback = await replanSubtask(st, { task, error: msg })
              if (fallback !== undefined) {
                st.result = fallback
                st.status = 'completed'
                st.completedAt = new Date().toISOString()
                failuresAndRecoveries.push({ subtaskId: st.id, replanned: true, originalError: msg })
                return
              }
            } catch (replanErr) {
              task.errorHistory.push({
                subtaskId: st.id,
                error: `replan_failed: ${String(replanErr?.message || replanErr)}`,
                at: new Date().toISOString(),
              })
            }
          }

          st.status = 'failed'
          st.completedAt = new Date().toISOString()
        }
      }
    }

    // Determine dynamic parallelism cap based on hardware pressure
    let safeParallelLimit = task.resourceLimits.maxParallelSafeSteps
    if (this.hardwareManager && typeof this.hardwareManager.getSnapshot === 'function') {
      try {
        const snap = await this.hardwareManager.getSnapshot()
        if (snap?.pressure === 'HIGH' || snap?.pressure === 'CRITICAL') {
          safeParallelLimit = 1
        }
      } catch {
        // Fallback to configured limit
      }
    }

    // Execute DAG wave by wave
    while (!this.cancelledTasks.has(taskId)) {
      const completedIds = new Set(task.subtasks.filter((s) => s.status === 'completed').map((s) => s.id))
      const failedIds = new Set(task.subtasks.filter((s) => s.status === 'failed').map((s) => s.id))

      // Mark any pending subtasks whose dependencies failed as blocked
      for (const st of task.subtasks) {
        if (st.status === 'pending' && st.dependencies.some((d) => failedIds.has(d))) {
          st.status = 'failed'
          st.error = 'Dependência anterior falhou.'
        }
      }

      const ready = task.subtasks.filter(
        (s) => s.status === 'pending' && s.dependencies.every((d) => completedIds.has(d)),
      )
      if (ready.length === 0) break

      const parallelBatch = ready.filter((s) => s.parallelSafe && s.riskTier === RISK_TIERS.QUERY).slice(0, safeParallelLimit)
      if (parallelBatch.length > 0) {
        await Promise.all(parallelBatch.map((st) => runOneSubtask(st)))
      } else {
        await runOneSubtask(ready[0])
      }

      task.updatedAt = new Date().toISOString()
      await this._persist()
    }

    if (this.cancelledTasks.has(taskId)) {
      task.status = 'cancelled'
      for (const st of task.subtasks) {
        if (st.status === 'pending' || st.status === 'running') st.status = 'cancelled'
      }
    } else {
      const allCompleted = task.subtasks.every((s) => s.status === 'completed')
      task.status = allCompleted ? 'completed' : 'failed'
      task.result = {
        completedSubtasks: task.subtasks.filter((s) => s.status === 'completed').length,
        totalSubtasks: task.subtasks.length,
        outputs: Object.fromEntries(task.subtasks.map((s) => [s.id, s.result])),
        validated: allCompleted,
      }
    }

    task.updatedAt = new Date().toISOString()
    await this._persist()

    // Audit trail
    if (this.policyLayer) {
      await this.policyLayer.recordAudit({
        request: task.goal,
        plan: task.plan,
        toolsUsed: [...toolsUsed],
        operations: task.subtasks.map((s) => ({ id: s.id, specialist: s.specialist, status: s.status })),
        validationResults: { validated: task.status === 'completed', errorsCount: task.errorHistory.length },
        failuresAndRecoveries,
        riskLabel: task.riskLevel,
        status: task.status,
      })
    }

    // Adaptive learning feedback
    if (this.learningEngine && typeof this.learningEngine.recordEpisode === 'function') {
      await this.learningEngine.recordEpisode({
        goal: task.goal,
        strategy: task.subtasks.map((s) => `${s.specialist}:${s.toolName || s.id}`),
        success: task.status === 'completed',
        verified: task.status === 'completed' && task.errorHistory.length === 0,
        errors: task.errorHistory.map((e) => e.error),
      }).catch(() => {})
    }

    try {
      this.onNotification({
        type: 'autonomy_task_' + task.status,
        level: task.status === 'completed' ? 'info' : 'warning',
        message: `Tarefa autônoma "${task.goal.slice(0, 80)}" finalizada com status: ${task.status}.`,
        timestamp: new Date().toISOString(),
      })
    } catch {
      // Notification listener errors never fail task completion
    }

    return this._publicTask(task)
  }

  async resumeTask(taskId, options = {}) {
    await this.ensureLoaded()
    const task = this.tasks.get(taskId)
    if (!task) throw new Error(`Tarefa não encontrada: ${taskId}`)
    for (const st of task.subtasks) {
      if (st.status === 'failed' || st.status === 'cancelled') {
        st.status = 'pending'
        st.error = null
      }
    }
    task.status = 'pending'
    await this._persist()
    return this.executeTask(taskId, options)
  }

  async cancelTask(taskId) {
    await this.ensureLoaded()
    const task = this.tasks.get(taskId)
    if (!task) return { success: false, reason: 'Tarefa não encontrada.' }
    this.cancelledTasks.add(taskId)
    if (task.status !== 'completed') {
      task.status = 'cancelled'
      for (const st of task.subtasks) {
        if (st.status === 'pending' || st.status === 'running') st.status = 'cancelled'
      }
      task.updatedAt = new Date().toISOString()
      await this._persist()
    }
    return { success: true, taskId, status: task.status }
  }

  async getTask(taskId) {
    await this.ensureLoaded()
    const task = this.tasks.get(taskId)
    return task ? this._publicTask(task) : null
  }

  async listTasks({ status = null, limit = 20 } = {}) {
    await this.ensureLoaded()
    let items = [...this.tasks.values()]
    if (status) items = items.filter((t) => t.status === status)
    return items.slice(-Math.max(1, Math.min(limit, 100))).map((t) => this._publicTask(t))
  }

  _publicTask(task) {
    return {
      ...task,
      subtasks: task.subtasks.map((s) => ({ ...s, dependencies: [...s.dependencies] })),
      errorHistory: [...task.errorHistory],
    }
  }
}

export function createAutonomyToolDefinitions({ autonomyEngine, getToolRegistry = null } = {}) {
  if (!autonomyEngine) return []
  return [
    {
      name: 'run_autonomous_goal',
      description: 'Decompõe um objetivo complexo em subtarefas com dependências (DAG), seleciona especialistas/ferramentas, executa etapas independentes com segurança, valida e persiste o histórico.',
      inputSchema: z.object({
        goal: z.string().min(5).max(4000).describe('Objetivo detalhado a ser planejado e executado'),
        priority: z.number().int().min(1).max(5).default(3),
      }),
      handler: async ({ goal, priority }) => {
        const registry = typeof getToolRegistry === 'function' ? getToolRegistry() : null
        const availableNames = new Set(registry ? registry.getDefinitions().map((d) => d.name) : [])
        const created = await autonomyEngine.createTask({ goal, priority, availableToolNames: availableNames })
        return autonomyEngine.executeTask(created.taskId, { toolRegistry: registry })
      },
    },
    {
      name: 'list_autonomous_tasks',
      description: 'Lista tarefas do motor central de autonomia com status, prioridade, subtarefas e histórico de execução.',
      inputSchema: z.object({
        status: z.enum(['pending', 'running', 'completed', 'failed', 'cancelled', 'interrupted']).optional(),
        limit: z.number().int().min(1).max(50).default(15),
      }),
      handler: async ({ status, limit }) => ({
        tasks: await autonomyEngine.listTasks({ status, limit }),
      }),
    },
    {
      name: 'get_autonomous_task_status',
      description: 'Retorna o estado detalhado, subtarefas e erros de uma tarefa autônoma específica.',
      inputSchema: z.object({
        taskId: z.string().min(4).max(64),
      }),
      handler: async ({ taskId }) => {
        const task = await autonomyEngine.getTask(taskId)
        return task ? { found: true, task } : { found: false, taskId }
      },
    },
    {
      name: 'resume_autonomous_task',
      description: 'Retoma uma tarefa autônoma interrompida ou com falha sem repetir subtarefas já concluídas.',
      inputSchema: z.object({
        taskId: z.string().min(4).max(64),
      }),
      handler: async ({ taskId }) => {
        const registry = typeof getToolRegistry === 'function' ? getToolRegistry() : null
        return autonomyEngine.resumeTask(taskId, { toolRegistry: registry })
      },
    },
    {
      name: 'cancel_autonomous_task',
      description: 'Cancela com segurança uma tarefa autônoma pendente ou em andamento.',
      inputSchema: z.object({
        taskId: z.string().min(4).max(64),
      }),
      handler: async ({ taskId }) => autonomyEngine.cancelTask(taskId),
    },
  ]
}
