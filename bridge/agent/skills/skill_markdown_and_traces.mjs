/**
 * JARVIS 4.0 — agentskills.io SKILL.md Parser, Optimization Overlays & Interaction Trace Collector.
 *
 * Adapted from open-jarvis/OpenJarvis:
 *  - `src/openjarvis/skills/{parser,overlay,manager}.py`
 *  - `src/openjarvis/traces/{collector,analyzer}.py`
 * Copyright 2026 OpenJarvis Contributors (Stanford Hazy Research / Scaling Intelligence Lab)
 * Licensed under the Apache License, Version 2.0 (Apache-2.0).
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { RISK_TIERS } from '../security/execution_policy.mjs'
import { CredentialStripper } from '../security/information_flow_guard.mjs'

function slugifySkillId(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Two-pass parser for `agentskills.io`-compatible `SKILL.md` files (YAML frontmatter + Markdown body).
 * Never permits external skills to claim R3/R4 privileges (clamped to <= R2).
 */
export function parseSkillMarkdown(markdownRaw) {
  const text = String(markdownRaw || '').replace(/\r\n/g, '\n').trim()
  if (!text) {
    throw new Error('SKILL.md vazio.')
  }

  let frontmatter = {}
  let body = text

  const fmMatch = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text)
  if (fmMatch) {
    const yamlBlock = fmMatch[1]
    body = fmMatch[2].trim()

    for (const rawLine of yamlBlock.split('\n')) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const colonIdx = line.indexOf(':')
      if (colonIdx <= 0) continue
      const key = line.slice(0, colonIdx).trim()
      let val = line.slice(colonIdx + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      if (val.startsWith('[') && val.endsWith(']')) {
        frontmatter[key] = val
          .slice(1, -1)
          .split(',')
          .map((item) => item.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean)
      } else if (val === 'true' || val === 'false') {
        frontmatter[key] = val === 'true'
      } else if (/^\d+$/.test(val)) {
        frontmatter[key] = Number(val)
      } else {
        frontmatter[key] = val
      }
    }
  }

  const rawName = String(frontmatter.name || frontmatter.id || '').trim()
  if (!rawName) {
    throw new Error('SKILL.md exige campo "name" no frontmatter YAML.')
  }
  const id = slugifySkillId(frontmatter.id || rawName)
  if (id.length < 3) {
    throw new Error(`Identificador de skill inválido derivado de '${rawName}'.`)
  }

  const requestedRisk = Number.isInteger(frontmatter.riskTier) ? frontmatter.riskTier : RISK_TIERS.QUERY
  const clampedRiskTier = Math.max(RISK_TIERS.QUERY, Math.min(RISK_TIERS.MODERATE_RISK, requestedRisk))

  const triggers = Array.isArray(frontmatter.triggers)
    ? frontmatter.triggers.map(String).filter(Boolean)
    : typeof frontmatter.trigger === 'string' && frontmatter.trigger
      ? [frontmatter.trigger]
      : []

  return {
    id,
    name: rawName,
    version: String(frontmatter.version || '1.0.0'),
    description: String(frontmatter.description || body.split('\n')[0] || rawName).slice(0, 300),
    domain: String(frontmatter.domain || frontmatter.category || 'community_skill'),
    tags: Array.isArray(frontmatter.tags) ? frontmatter.tags.map(String) : [],
    depends: Array.isArray(frontmatter.depends) ? frontmatter.depends.map(String) : [],
    triggers,
    userInvocable: frontmatter.user_invocable !== false,
    disableModelInvocation: frontmatter.disable_model_invocation === true,
    riskTier: clampedRiskTier,
    markdownContent: body,
  }
}

/**
 *Generates OpenJarvis-style `<available_skills>` XML catalog for prompt injection-safe discovery.
 */
export function buildSkillsCatalogXml(skillsList = [], overlaysMap = new Map()) {
  const items = skillsList
    .filter((s) => !s.disableModelInvocation)
    .map((s) => {
      const overlay = overlaysMap.get(s.id)
      const desc = overlay?.optimizedDescription || s.description
      return (
        `  <skill id="${escapeXml(s.id)}" domain="${escapeXml(s.domain || 'general')}" risk="R${s.riskTier ?? 0}">\n` +
        `    <name>${escapeXml(s.name)}</name>\n` +
        `    <description>${escapeXml(desc)}</description>\n` +
        `  </skill>`
      )
    })
  return `<available_skills count="${items.length}">\n${items.join('\n')}\n</available_skills>`
}

/**
 * Collects sanitized interaction traces and synthesizes per-skill optimization overlays
 * (`optimizedDescription` + `fewShotExamples`) from high-reward successful turns.
 */
export class TraceDrivenSkillOptimizer {
  constructor({
    tracesDir = path.resolve(process.cwd(), 'data', 'traces'),
    overlaysDir = path.resolve(process.cwd(), 'data', 'skills', 'overlays'),
    maxInMemory = 300,
  } = {}) {
    this.tracesDir = path.resolve(tracesDir)
    this.traceFile = path.join(this.tracesDir, 'interaction_traces.jsonl')
    this.overlaysDir = path.resolve(overlaysDir)
    this.maxInMemory = maxInMemory
    this.recentTraces = []
    this.overlays = new Map()
    this.credentialStripper = new CredentialStripper()
  }

  async recordTrace(trace = {}) {
    const cleanUtterance = this.credentialStripper.strip(String(trace.utterance || '').slice(0, 300)).redactedText
    const cleanResponse = this.credentialStripper.strip(String(trace.response || '').slice(0, 400)).redactedText

    const record = {
      traceId: `tr_${randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      skillId: trace.skillId ? String(trace.skillId) : null,
      provider: trace.provider ? String(trace.provider) : 'local',
      model: trace.model ? String(trace.model) : null,
      utterance: cleanUtterance,
      response: cleanResponse,
      success: trace.success !== false,
      latencyMs: Math.max(0, Number(trace.latencyMs) || 0),
      estimatedTokens: Math.max(0, Number(trace.estimatedTokens) || 0),
      energyJoules: typeof trace.energyJoules === 'number' ? Number(trace.energyJoules.toFixed(4)) : null,
    }

    this.recentTraces.push(record)
    if (this.recentTraces.length > this.maxInMemory) {
      this.recentTraces.shift()
    }

    try {
      await fs.mkdir(this.tracesDir, { recursive: true })
      await fs.appendFile(this.traceFile, JSON.stringify(record) + '\n', 'utf8')
    } catch {
      // Keep in-memory trace buffer active even on read-only disk
    }

    return record
  }

  analyzeTraces() {
    const bySkill = new Map()
    for (const tr of this.recentTraces) {
      const key = tr.skillId || '__agent__'
      if (!bySkill.has(key)) {
        bySkill.set(key, { skillId: key, total: 0, successes: 0, latencies: [], examples: [] })
      }
      const bucket = bySkill.get(key)
      bucket.total += 1
      if (tr.success) {
        bucket.successes += 1
        if (tr.utterance && tr.response && bucket.examples.length < 3) {
          bucket.examples.push({ user: tr.utterance, assistant: tr.response })
        }
      }
      bucket.latencies.push(tr.latencyMs)
    }

    const summary = []
    for (const item of bySkill.values()) {
      const sorted = [...item.latencies].sort((a, b) => a - b)
      const p50 = sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : 0
      const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0
      summary.push({
        skillId: item.skillId,
        total: item.total,
        successRate: Number((item.successes / item.total).toFixed(3)),
        p50LatencyMs: Math.round(p50),
        p95LatencyMs: Math.round(p95),
        fewShotCandidates: item.examples,
      })
    }

    return {
      totalTraces: this.recentTraces.length,
      skillsAnalyzed: summary.length,
      items: summary,
    }
  }

  /**
   * Generates and persists non-destructive optimization overlays (`overlay.py` pattern)
   * from verified successful traces without modifying base skill source code.
   */
  async synthesizeOverlays({ minTraces = 2, minSuccessRate = 0.7 } = {}) {
    const analysis = this.analyzeTraces()
    const updated = []

    await fs.mkdir(this.overlaysDir, { recursive: true }).catch(() => {})

    for (const metric of analysis.items) {
      if (metric.skillId === '__agent__') continue
      if (metric.total < minTraces || metric.successRate < minSuccessRate) continue
      if (metric.fewShotCandidates.length === 0) continue

      const overlay = {
        skillId: metric.skillId,
        generatedAt: new Date().toISOString(),
        basedOnTraces: metric.total,
        successRate: metric.successRate,
        fewShotExamples: metric.fewShotCandidates,
      }
      this.overlays.set(metric.skillId, overlay)
      updated.push(metric.skillId)

      const overlayPath = path.join(this.overlaysDir, `${metric.skillId}.json`)
      await fs.writeFile(overlayPath, JSON.stringify(overlay, null, 2), 'utf8').catch(() => {})
    }

    return { overlaysUpdated: updated.length, skillIds: updated }
  }

  getOverlay(skillId) {
    return this.overlays.get(skillId) || null
  }
}
