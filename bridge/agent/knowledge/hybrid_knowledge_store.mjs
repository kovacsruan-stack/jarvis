/**
 * JARVIS 4.0 — Local Hybrid Knowledge Store (BM25 + Dense Trig-Hash Embeddings + Knowledge Graph + Multi-Hop Deep Research).
 *
 * Adapted from open-jarvis/OpenJarvis:
 *  - `src/openjarvis/tools/storage/{bm25,hybrid,knowledge_graph,chunking}.py`
 *  - `src/openjarvis/agents/deep_research.py`
 * Copyright 2026 OpenJarvis Contributors (Stanford Hazy Research / Scaling Intelligence Lab)
 * Licensed under the Apache License, Version 2.0 (Apache-2.0).
 *
 * 100% local, zero paid APIs, automatic credential stripping on ingestion.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { CredentialStripper } from '../security/information_flow_guard.mjs'

const VECTOR_DIM = 128

function normalizeTokenText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function tokenizeForBm25(text) {
  return normalizeTokenText(text)
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2)
}

/**
 * Deterministic local character-3gram + word feature projection (L2-normalized)
 * for fast offline dense similarity without external embedding APIs.
 */
export function computeLocalDenseVector(text) {
  const vec = new Float32Array(VECTOR_DIM)
  const norm = normalizeTokenText(text)
  const tokens = tokenizeForBm25(norm)

  for (const tok of tokens) {
    const h = createHash('md5').update(tok).digest()
    const idx = h[0] % VECTOR_DIM
    const sign = (h[1] & 1) === 0 ? 1 : -1
    vec[idx] += sign * 1.5

    for (let i = 0; i <= tok.length - 3; i += 1) {
      const tri = tok.slice(i, i + 3)
      const c0 = tri.charCodeAt(0)
      const c1 = tri.charCodeAt(1)
      const c2 = tri.charCodeAt(2)
      const slot = ((c0 * 31 + c1 * 17 + c2 * 13) >>> 0) % VECTOR_DIM
      vec[slot] += 0.5
    }
  }

  let sumSq = 0
  for (let i = 0; i < VECTOR_DIM; i += 1) sumSq += vec[i] * vec[i]
  const mag = Math.sqrt(sumSq)
  if (mag > 1e-8) {
    for (let i = 0; i < VECTOR_DIM; i += 1) vec[i] /= mag
  }
  return Array.from(vec, (v) => Number(v.toFixed(5)))
}

function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length) return 0
  let dot = 0
  for (let i = 0; i < vecA.length; i += 1) {
    dot += vecA[i] * vecB[i]
  }
  return dot
}

export function chunkDocumentText(text, { chunkSize = 600, overlap = 100 } = {}) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim()
  if (!clean) return []
  if (clean.length <= chunkSize) return [clean]

  const chunks = []
  const step = Math.max(100, chunkSize - overlap)
  for (let start = 0; start < clean.length; start += step) {
    const slice = clean.slice(start, start + chunkSize).trim()
    if (slice) chunks.push(slice)
    if (start + chunkSize >= clean.length) break
  }
  return chunks
}

/**
 * Extracts lightweight named entities (capitalized multi-word terms, technical identifiers, snake/kebab terms)
 * to populate the local co-occurrence Knowledge Graph.
 */
export function extractEntities(text) {
  const raw = String(text || '')
  const entities = new Set()

  const properMatches = raw.match(/\b[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç0-9_-]{2,}(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç0-9_-]{2,}){0,2}\b/g) || []
  for (const m of properMatches) {
    const norm = normalizeTokenText(m).trim()
    if (norm.length >= 3 && !/^(voce|agora|para|como|quando|onde|este|essa|isso)$/.test(norm)) {
      entities.add(norm)
    }
  }

  const techMatches = raw.match(/\b[a-zA-Z0-9]+[_-][a-zA-Z0-9_-]{2,}\b/g) || []
  for (const t of techMatches) {
    entities.add(normalizeTokenText(t))
  }

  return [...entities].slice(0, 20)
}

export class HybridKnowledgeStore {
  constructor({
    storageDir = path.resolve(process.cwd(), 'data', 'knowledge'),
    k1 = 1.5,
    b = 0.75,
  } = {}) {
    this.storageDir = path.resolve(storageDir)
    this.storeFile = path.join(this.storageDir, 'hybrid_store.json')
    this.k1 = k1
    this.b = b
    this.chunks = []
    this.edges = new Map() // entity -> Set<neighborEntity>
    this.credentialStripper = new CredentialStripper()
    this._loaded = false
    this._persistQueue = Promise.resolve()
  }

  async ensureLoaded() {
    if (this._loaded) return
    this._loaded = true
    try {
      const raw = await fs.readFile(this.storeFile, 'utf8')
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed?.chunks)) {
        this.chunks = parsed.chunks
      }
      if (parsed?.edges && typeof parsed.edges === 'object') {
        for (const [entity, neighbors] of Object.entries(parsed.edges)) {
          if (Array.isArray(neighbors)) {
            this.edges.set(entity, new Set(neighbors))
          }
        }
      }
    } catch {
      // Fresh store
    }
  }

  async _persist() {
    const op = async () => {
      await fs.mkdir(this.storageDir, { recursive: true })
      const tmp = `${this.storeFile}.${randomUUID()}.tmp`
      const serializedEdges = Object.fromEntries(
        [...this.edges.entries()].map(([k, set]) => [k, [...set].slice(0, 40)]),
      )
      await fs.writeFile(
        tmp,
        JSON.stringify({
          version: 1,
          updatedAt: new Date().toISOString(),
          chunks: this.chunks.slice(-1500),
          edges: serializedEdges,
        }, null, 2),
        'utf8',
      )
      await fs.rename(tmp, this.storeFile)
    }
    this._persistQueue = this._persistQueue.then(op, op)
    return this._persistQueue
  }

  _linkEntities(entities = []) {
    for (let i = 0; i < entities.length; i += 1) {
      const a = entities[i]
      if (!this.edges.has(a)) this.edges.set(a, new Set())
      for (let j = i + 1; j < entities.length; j += 1) {
        const b = entities[j]
        if (!this.edges.has(b)) this.edges.set(b, new Set())
        this.edges.get(a).add(b)
        this.edges.get(b).add(a)
      }
    }
  }

  async ingestDocument({ docId, title = '', content = '', source = 'local', workspace = 'personal' } = {}) {
    await this.ensureLoaded()
    const stripped = this.credentialStripper.strip(content)
    const parts = chunkDocumentText(stripped.redactedText)
    if (parts.length === 0) {
      return { ok: false, chunksAdded: 0, reason: 'empty_content' }
    }

    const effectiveDocId = String(docId || `doc_${randomUUID().slice(0, 8)}`).slice(0, 80)
    // Replace prior chunks for the same docId + workspace
    this.chunks = this.chunks.filter((c) => !(c.docId === effectiveDocId && c.workspace === workspace))

    const added = []
    for (let idx = 0; idx < parts.length; idx += 1) {
      const text = parts[idx]
      const tokens = tokenizeForBm25(`${title} ${text}`)
      const entities = extractEntities(`${title} ${text}`)
      this._linkEntities(entities)
      const chunkRecord = {
        chunkId: `${effectiveDocId}#${idx + 1}`,
        docId: effectiveDocId,
        title: String(title || effectiveDocId).slice(0, 160),
        source: String(source || 'local').slice(0, 120),
        workspace: String(workspace || 'personal').slice(0, 40),
        text,
        tokens,
        entities,
        dense: computeLocalDenseVector(`${title} ${text}`),
        createdAt: new Date().toISOString(),
      }
      this.chunks.push(chunkRecord)
      added.push(chunkRecord.chunkId)
    }

    await this._persist()
    return {
      ok: true,
      docId: effectiveDocId,
      chunksAdded: added.length,
      credentialsRedacted: stripped.findings.length,
    }
  }

  /**
   * Hybrid Search combining Okapi BM25 + Local Dense Cosine + 1-hop Knowledge Graph RRF.
   */
  async search(query, { workspace = 'personal', topK = 5 } = {}) {
    await this.ensureLoaded()
    const pool = workspace === 'all'
      ? this.chunks
      : this.chunks.filter((c) => c.workspace === workspace)
    if (pool.length === 0) return []

    const queryTokens = tokenizeForBm25(query)
    const queryDense = computeLocalDenseVector(query)
    const queryEntities = new Set([
      ...extractEntities(query),
      ...queryTokens.filter((t) => this.edges.has(t)),
    ])
    const expandedGraphEntities = new Set(queryEntities)
    for (const ent of queryEntities) {
      const neighbors = this.edges.get(ent)
      if (neighbors) {
        for (const n of neighbors) expandedGraphEntities.add(n)
      }
    }

    const avgLen = pool.reduce((acc, c) => acc + (c.tokens?.length || 1), 0) / pool.length
    const docFreq = new Map()
    for (const qTok of new Set(queryTokens)) {
      let df = 0
      for (const c of pool) {
        if (c.tokens.includes(qTok)) df += 1
      }
      docFreq.set(qTok, df)
    }

    const N = pool.length
    const bm25Scores = pool.map((chunk, i) => {
      let score = 0
      const dl = chunk.tokens.length || 1
      const tfMap = new Map()
      for (const t of chunk.tokens) tfMap.set(t, (tfMap.get(t) || 0) + 1)

      for (const qTok of new Set(queryTokens)) {
        const tf = tfMap.get(qTok) || 0
        if (tf === 0) continue
        const df = docFreq.get(qTok) || 0
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
        const num = tf * (this.k1 + 1)
        const den = tf + this.k1 * (1 - this.b + this.b * (dl / avgLen))
        score += idf * (num / den)
      }
      return { i, score }
    })

    const denseScores = pool.map((chunk, i) => ({
      i,
      score: Math.max(0, cosineSimilarity(queryDense, chunk.dense)),
    }))

    const bm25Rank = new Map(
      [...bm25Scores].sort((a, b) => b.score - a.score).map((item, rank) => [item.i, { rank: rank + 1, raw: item.score }]),
    )
    const denseRank = new Map(
      [...denseScores].sort((a, b) => b.score - a.score).map((item, rank) => [item.i, { rank: rank + 1, raw: item.score }]),
    )

    const rrfK = 60
    const fused = pool.map((chunk, i) => {
      const bInfo = bm25Rank.get(i)
      const dInfo = denseRank.get(i)
      const rrfBm25 = bInfo.raw > 0 ? 1 / (rrfK + bInfo.rank) : 0
      const rrfDense = dInfo.raw > 0.05 ? 1 / (rrfK + dInfo.rank) : 0
      const graphOverlap = (chunk.entities || []).filter((e) => expandedGraphEntities.has(e))
      const graphBoost = graphOverlap.length * 0.004

      const hybridScore = rrfBm25 * 0.6 + rrfDense * 0.4 + graphBoost
      return {
        chunkId: chunk.chunkId,
        docId: chunk.docId,
        title: chunk.title,
        source: chunk.source,
        workspace: chunk.workspace,
        snippet: chunk.text,
        matchedEntities: graphOverlap,
        bm25Score: Number(bInfo.raw.toFixed(4)),
        denseScore: Number(dInfo.raw.toFixed(4)),
        hybridScore: Number(hybridScore.toFixed(6)),
      }
    })

    return fused
      .filter((r) => r.hybridScore > 0)
      .sort((a, b) => b.hybridScore - a.hybridScore)
      .slice(0, Math.max(1, Math.min(20, topK)))
  }

  /**
   * Multi-hop local Deep Research (`deep_research.py` pattern):
   *  Hop 1: Retrieve top hits for original question
   *  Hop 2: Expand via Knowledge Graph bridge entities found in Hop 1 to uncover linked documents
   */
  async deepResearch(question, { workspace = 'personal', maxHops = 2, topK = 5 } = {}) {
    const hop1 = await this.search(question, { workspace, topK })
    const collected = new Map(hop1.map((hit) => [hit.chunkId, { ...hit, hop: 1 }]))

    if (maxHops >= 2 && hop1.length > 0) {
      const bridgeTerms = new Set()
      for (const hit of hop1.slice(0, 3)) {
        for (const ent of hit.matchedEntities || []) {
          const neighbors = this.edges.get(ent)
          if (neighbors) {
            for (const nb of neighbors) bridgeTerms.add(nb)
          }
        }
      }
      if (bridgeTerms.size > 0) {
        const expandedQuery = `${question} ${[...bridgeTerms].slice(0, 6).join(' ')}`
        const hop2 = await this.search(expandedQuery, { workspace, topK })
        for (const hit of hop2) {
          if (!collected.has(hit.chunkId)) {
            collected.set(hit.chunkId, { ...hit, hop: 2 })
          }
        }
      }
    }

    const ranked = [...collected.values()]
      .sort((a, b) => b.hybridScore - a.hybridScore)
      .slice(0, topK)
      .map((item, idx) => ({
        citation: `[${idx + 1}]`,
        ...item,
      }))

    return {
      question,
      hopsExecuted: maxHops,
      totalChunksIndexed: this.chunks.length,
      graphEntitiesCount: this.edges.size,
      citations: ranked,
    }
  }

  getSummary() {
    return {
      chunksCount: this.chunks.length,
      documentsCount: new Set(this.chunks.map((c) => c.docId)).size,
      graphEntitiesCount: this.edges.size,
    }
  }
}

export function createHybridKnowledgeToolDefinitions(knowledgeStore) {
  if (!knowledgeStore) return []
  return [
    {
      name: 'ingest_knowledge_document',
      description: 'Indexa notas, relatórios ou documentos locais na base híbrida (BM25 + Vetorial + Grafo de Conhecimento) do JARVIS.',
      inputSchema: z.object({
        docId: z.string().min(2).max(80).optional(),
        title: z.string().min(1).max(160),
        content: z.string().min(5).max(30000),
        workspace: z.string().min(2).max(40).default('personal'),
      }),
      handler: async (args) => knowledgeStore.ingestDocument(args),
    },
    {
      name: 'hybrid_knowledge_search',
      description: 'Realiza busca híbrida local (BM25 + Densidade Semântica + Grafo de Entidades) com citações verificáveis.',
      inputSchema: z.object({
        query: z.string().min(2).max(400),
        workspace: z.string().min(2).max(40).default('personal'),
        topK: z.number().int().min(1).max(15).default(5),
      }),
      handler: async ({ query, workspace, topK }) => ({
        results: await knowledgeStore.search(query, { workspace, topK }),
      }),
    },
    {
      name: 'deep_research_local',
      description: 'Executa pesquisa profunda multi-hop sobre a base de conhecimento e grafo de entidades local com citações numeradas.',
      inputSchema: z.object({
        question: z.string().min(3).max(500),
        workspace: z.string().min(2).max(40).default('personal'),
        maxHops: z.number().int().min(1).max(3).default(2),
        topK: z.number().int().min(1).max(10).default(5),
      }),
      handler: async ({ question, workspace, maxHops, topK }) =>
        knowledgeStore.deepResearch(question, { workspace, maxHops, topK }),
    },
  ]
}
