/**
 * JARVIS 4.0 — Central Execution Policy, Audit Trail & Local Rollback Layer.
 *
 * Implements the 5-tier risk classification:
 *   0 - QUERY         : free read-only execution
 *   1 - LOW_RISK      : automatic reversible local execution
 *   2 - MODERATE_RISK : additional validation before execution
 *   3 - HIGH_RISK     : explicit user authorization required
 *   4 - FORBIDDEN     : unconditionally blocked
 *
 * Scrubs secrets from all audit records and provides snapshot-based rollback
 * for reversible local file modifications.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { redactLogValue } from '../../logger.mjs'
import { InformationFlowGuard } from './information_flow_guard.mjs'

export const RISK_TIERS = Object.freeze({
  QUERY: 0,
  LOW_RISK: 1,
  MODERATE_RISK: 2,
  HIGH_RISK: 3,
  FORBIDDEN: 4,
})

export const RISK_TIER_LABELS = Object.freeze({
  0: 'R0_QUERY',
  1: 'R1_LOW_RISK',
  2: 'R2_MODERATE_RISK',
  3: 'R3_HIGH_RISK',
  4: 'R4_FORBIDDEN',
})

const FORBIDDEN_PATTERNS = [
  /\b(?:format\s+[a-z]:|rm\s+-rf\s+\/|del\s+\/[sfq]|reg\s+delete|bcdedit|diskpart|cipher\s+\/w|shutdown\s+\/s|Disable-WindowsDefender|drop\s+(?:database|table))(?=\s|$)/i,
  /\b(?:transferir|transfer[eê]ncia|pix|pagar\s+boleto|enviar\s+dinheiro|debitar\s+conta)\b/i,
  /\b(?:exfiltrar|enviar\s+senhas|vazar\s+credenciais)\b/i,
]

const HIGH_RISK_OPERATIONS = new Set([
  'apply_approved_proposal',
  'delete_memory',
  'close_allowed_app',
  'control_home_assistant',
  'send_external_message',
  'publish_content',
  'deploy_release',
  'organize_workspace_directory',
])

const MODERATE_RISK_OPERATIONS = new Set([
  'apply_code_patch',
  'scaffold_project',
  'generate_plugin_scaffold',
  'create_evolution_sandbox',
  'create_automation',
  'schedule_task',
  'save_memory',
  'record_learned_lesson',
  'run_autonomous_goal',
  'resume_autonomous_task',
])

const LOW_RISK_OPERATIONS = new Set([
  'open_app',
  'manage_tasks',
  'export_report',
  'cancel_autonomous_task',
  'cancel_automation',
  'record_execution_feedback',
  'consolidate_adaptive_memory',
  'backup_memory_database',
])

export class ExecutionPolicyLayer {
  constructor({
    auditDir = path.resolve(process.cwd(), 'data', 'audit'),
    rollbackDir = path.resolve(process.cwd(), 'data', 'rollback'),
    maxAuditMemory = 200,
  } = {}) {
    this.auditDir = path.resolve(auditDir)
    this.auditFile = path.join(this.auditDir, 'execution_audit.jsonl')
    this.rollbackDir = path.resolve(rollbackDir)
    this.maxAuditMemory = maxAuditMemory
    this.recentAuditEntries = []
    this.rollbackIndex = new Map()
    this.flowGuard = new InformationFlowGuard({ injectionMode: 'REDACT' })
  }

  /**
   * Classifies an operation into tiers 0..4 and returns an enforcement decision.
   */
  evaluate({
    operation,
    description = '',
    args = {},
    userAuthorized = false,
    writeModeEnabled = false,
  } = {}) {
    const cleanOp = String(operation || '').trim().toLowerCase()
    const combinedText = `${cleanOp} ${String(description || '')} ${JSON.stringify(args || {})}`

    if (FORBIDDEN_PATTERNS.some((rx) => rx.test(combinedText))) {
      return {
        tier: RISK_TIERS.FORBIDDEN,
        label: RISK_TIER_LABELS[4],
        allowed: false,
        requiresAuthorization: false,
        requiresValidation: false,
        reason: 'Operação classificada como proibida (R4): ações destrutivas, financeiras ou de exfiltração são bloqueadas.',
      }
    }

    const taintVerdict = this.flowGuard.inspectToolCall(cleanOp, args)
    if (!taintVerdict.allowed) {
      return {
        tier: RISK_TIERS.FORBIDDEN,
        label: RISK_TIER_LABELS[4],
        allowed: false,
        requiresAuthorization: false,
        requiresValidation: false,
        reason: taintVerdict.reason,
        violatedTaintLabels: taintVerdict.violatedLabels,
      }
    }

    if (HIGH_RISK_OPERATIONS.has(cleanOp)) {
      const allowed = Boolean(userAuthorized && writeModeEnabled)
      return {
        tier: RISK_TIERS.HIGH_RISK,
        label: RISK_TIER_LABELS[3],
        allowed,
        requiresAuthorization: true,
        requiresValidation: true,
        reason: allowed
          ? 'Autorização explícita confirmada para operação de alto risco.'
          : 'Operação de alto risco exige autorização explícita do usuário e modo de escrita ativo.',
      }
    }

    if (MODERATE_RISK_OPERATIONS.has(cleanOp)) {
      return {
        tier: RISK_TIERS.MODERATE_RISK,
        label: RISK_TIER_LABELS[2],
        allowed: true,
        requiresAuthorization: !writeModeEnabled,
        requiresValidation: true,
        reason: 'Operação de risco moderado sujeita à validação adicional e limites de sandbox/política.',
      }
    }

    if (LOW_RISK_OPERATIONS.has(cleanOp)) {
      return {
        tier: RISK_TIERS.LOW_RISK,
        label: RISK_TIER_LABELS[1],
        allowed: true,
        requiresAuthorization: false,
        requiresValidation: false,
        reason: 'Operação local reversível de baixo risco autorizada automaticamente.',
      }
    }

    return {
      tier: RISK_TIERS.QUERY,
      label: RISK_TIER_LABELS[0],
      allowed: true,
      requiresAuthorization: false,
      requiresValidation: false,
      reason: 'Consulta somente leitura liberada.',
    }
  }

  /**
   * Records a sanitized audit entry both in memory and in persistent JSONL storage.
   */
  async recordAudit(entry = {}) {
    const safeEntry = {
      auditId: 'aud_' + randomUUID().slice(0, 12),
      timestamp: new Date().toISOString(),
      request: redactLogValue(String(entry.request || '').slice(0, 500)),
      plan: redactLogValue(entry.plan ?? null),
      toolsUsed: Array.isArray(entry.toolsUsed) ? entry.toolsUsed.slice(0, 50).map(String) : [],
      operations: Array.isArray(entry.operations) ? redactLogValue(entry.operations.slice(0, 50)) : [],
      filesChanged: Array.isArray(entry.filesChanged) ? entry.filesChanged.slice(0, 50).map(String) : [],
      validationResults: redactLogValue(entry.validationResults ?? null),
      authorizations: redactLogValue(entry.authorizations ?? []),
      failuresAndRecoveries: redactLogValue(entry.failuresAndRecoveries ?? []),
      riskLabel: String(entry.riskLabel || RISK_TIER_LABELS[0]),
      status: String(entry.status || 'completed'),
    }

    this.recentAuditEntries.push(safeEntry)
    if (this.recentAuditEntries.length > this.maxAuditMemory) {
      this.recentAuditEntries.shift()
    }

    try {
      await fs.mkdir(this.auditDir, { recursive: true })
      await fs.appendFile(this.auditFile, JSON.stringify(safeEntry) + '\n', 'utf8')
    } catch {
      // Falha de disco no log não interrompe a resposta principal, mantendo trilha em memória.
    }

    return safeEntry
  }

  getRecentAudits(limit = 20) {
    const n = Math.max(1, Math.min(Number(limit) || 20, this.maxAuditMemory))
    return this.recentAuditEntries.slice(-n)
  }

  getSecurityMetrics() {
    return {
      recentAuditEvents: this.recentAuditEntries.length,
      rollbackSnapshots: this.rollbackIndex.size,
      informationFlow: this.flowGuard.getMetrics(),
    }
  }

  /**
   * Creates a local rollback snapshot of a file before a reversible modification.
   */
  async createRollbackSnapshot(targetPath, allowedBaseDir) {
    const base = path.resolve(allowedBaseDir)
    const resolved = path.resolve(targetPath)
    const rel = path.relative(base, resolved)
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('[SecurityViolation] Snapshot de rollback fora do diretório autorizado bloqueado.')
    }

    const snapshotId = 'rb_' + randomUUID().slice(0, 10)
    await fs.mkdir(this.rollbackDir, { recursive: true })

    let existed = false
    let backupFile = null
    try {
      const stat = await fs.lstat(resolved)
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error('[SecurityViolation] Alvo de rollback inválido ou simbólico.')
      }
      existed = true
      backupFile = path.join(this.rollbackDir, `${snapshotId}.bak`)
      await fs.copyFile(resolved, backupFile)
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }

    const record = {
      snapshotId,
      targetPath: resolved,
      allowedBaseDir: base,
      existed,
      backupFile,
      createdAt: new Date().toISOString(),
      restored: false,
    }
    this.rollbackIndex.set(snapshotId, record)
    return { snapshotId, existed, createdAt: record.createdAt }
  }

  /**
   * Restores a previously created rollback snapshot.
   */
  async rollbackSnapshot(snapshotId) {
    const record = this.rollbackIndex.get(snapshotId)
    if (!record) {
      return { success: false, reason: 'Snapshot de rollback não encontrado.' }
    }

    if (record.existed && record.backupFile) {
      await fs.mkdir(path.dirname(record.targetPath), { recursive: true })
      await fs.copyFile(record.backupFile, record.targetPath)
    } else {
      await fs.rm(record.targetPath, { force: true })
    }

    record.restored = true
    await this.recordAudit({
      request: `rollback:${snapshotId}`,
      operations: [{ action: 'rollback_snapshot', snapshotId }],
      filesChanged: [path.relative(record.allowedBaseDir, record.targetPath)],
      riskLabel: RISK_TIER_LABELS[1],
      status: 'rolled_back',
    })
    return { success: true, snapshotId, restoredExisted: record.existed }
  }
}

export function createExecutionPolicyToolDefinitions(policyLayer) {
  if (!policyLayer) return []
  return [
    {
      name: 'get_execution_audit_log',
      description: 'Consulta os registros recentes de auditoria de execução (planos, ferramentas, validações e recuperações), com segredos redigidos.',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).default(15),
      }),
      handler: async ({ limit }) => ({
        count: policyLayer.getRecentAudits(limit).length,
        entries: policyLayer.getRecentAudits(limit),
      }),
    },
  ]
}
