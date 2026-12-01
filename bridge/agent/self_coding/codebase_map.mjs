/**
 * JARVIS 4.0 — Bounded Codebase Architecture & Symbol Mapper.
 *
 * Pure read-only static scanner that builds a concise architectural index
 * (files by language, exported symbols, internal dependencies) for
 * Jarvis Developer and Jarvis Planner without executing any code or
 * touching sensitive paths.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

const EXCLUDED_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'coverage', 'data', '.jarvis',
  '.venv', 'venv', '__pycache__', 'models', 'logs', '.cache',
  'sandboxes', 'secrets', 'credentials', '.ssh', '.backups',
  '.pytest_cache', '.ruff_cache', '.runtime',
])

const CODE_EXTENSIONS = new Set(['.mjs', '.js', '.ts', '.tsx', '.py', '.json'])
const MAX_FILES = 250
const MAX_FILE_BYTES = 256 * 1024
const MAX_SYMBOLS_PER_FILE = 15

function extractSymbols(ext, source) {
  const symbols = []
  const seen = new Set()
  const add = (kind, name) => {
    if (!name || seen.has(name) || symbols.length >= MAX_SYMBOLS_PER_FILE) return
    seen.add(name)
    symbols.push(`${kind}:${name}`)
  }

  if (ext === '.py') {
    for (const match of source.matchAll(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm)) {
      if (!match[1].startsWith('_')) add('fn', match[1])
    }
    for (const match of source.matchAll(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/gm)) {
      add('class', match[1])
    }
  } else if (['.mjs', '.js', '.ts', '.tsx'].includes(ext)) {
    for (const match of source.matchAll(/export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      add('fn', match[1])
    }
    for (const match of source.matchAll(/export\s+(?:default\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      add('class', match[1])
    }
    for (const match of source.matchAll(/export\s+(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      add('const', match[1])
    }
  }
  return symbols
}

function extractRelativeImports(ext, source) {
  if (!['.mjs', '.js', '.ts', '.tsx'].includes(ext)) return []
  const imports = []
  const seen = new Set()
  for (const match of source.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
    const target = match[1]
    if (!seen.has(target) && imports.length < 15) {
      seen.add(target)
      imports.push(target)
    }
  }
  return imports
}

function resolveSafeSubdir(baseDir, subdirectory = '') {
  const cleanBase = path.resolve(baseDir)
  if (!subdirectory || !subdirectory.trim()) return cleanBase
  const portable = subdirectory.replace(/\\/g, '/')
  if (
    path.isAbsolute(subdirectory) ||
    /^[a-zA-Z]:/.test(portable) ||
    portable.includes('\0') ||
    portable.split('/').some((seg) => seg === '..' || EXCLUDED_DIRS.has(seg.toLowerCase()) || seg.toLowerCase().startsWith('.env'))
  ) {
    throw new Error('[SecurityViolation] Subdiretório fora do escopo permitido.')
  }
  const resolved = path.resolve(cleanBase, subdirectory)
  const rel = path.relative(cleanBase, resolved)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('[SecurityViolation] Subdiretório escapou do diretório base.')
  }
  return resolved
}

export async function mapProjectArchitecture({
  baseDir = process.cwd(),
  subdirectory = '',
  maxDepth = 4,
  includeSymbols = true,
} = {}) {
  const cleanBase = path.resolve(baseDir)
  const startDir = resolveSafeSubdir(cleanBase, subdirectory)
  const boundedDepth = Math.max(1, Math.min(Number(maxDepth) || 4, 8))

  const startStat = await fs.lstat(startDir)
  if (startStat.isSymbolicLink() || !startStat.isDirectory()) {
    throw new Error('[SecurityViolation] Diretório alvo inválido ou simbólico.')
  }

  const languageCounts = {}
  const modules = []
  let truncated = false

  async function walk(currentDir, depth) {
    if (depth > boundedDepth || modules.length >= MAX_FILES) {
      if (modules.length >= MAX_FILES) truncated = true
      return
    }
    const entries = await fs.readdir(currentDir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (modules.length >= MAX_FILES) {
        truncated = true
        return
      }
      const lower = entry.name.toLowerCase()
      if (
        EXCLUDED_DIRS.has(lower) ||
        lower.startsWith('.env') ||
        lower.startsWith('test_scratch') ||
        lower.includes('.bak.')
      ) {
        continue
      }

      const fullPath = path.join(currentDir, entry.name)
      let meta
      try {
        meta = await fs.lstat(fullPath)
      } catch {
        continue
      }
      if (meta.isSymbolicLink()) continue

      if (meta.isDirectory()) {
        await walk(fullPath, depth + 1)
        continue
      }
      if (!meta.isFile()) continue

      const ext = path.extname(entry.name).toLowerCase()
      if (!CODE_EXTENSIONS.has(ext)) continue

      languageCounts[ext] = (languageCounts[ext] || 0) + 1
      const relPath = path.relative(cleanBase, fullPath).replace(/\\/g, '/')

      let symbols = []
      let imports = []
      if (includeSymbols && meta.size <= MAX_FILE_BYTES && ext !== '.json') {
        try {
          const text = await fs.readFile(fullPath, 'utf8')
          symbols = extractSymbols(ext, text)
          imports = extractRelativeImports(ext, text)
        } catch {
          // Ignora arquivo ilegível sem abortar o mapeamento.
        }
      }

      modules.push({
        path: relPath,
        ext,
        bytes: meta.size,
        symbols,
        imports,
      })
    }
  }

  await walk(startDir, 0)

  return {
    root: subdirectory || '.',
    totalModules: modules.length,
    truncated,
    languageCounts,
    modules,
    scannedAt: new Date().toISOString(),
  }
}

export function createCodebaseMapToolDefinition({ baseDir = process.cwd() } = {}) {
  return {
    name: 'inspect_project_architecture',
    description: 'Mapeia e inspeciona a arquitetura do projeto (módulos por linguagem, símbolos exportados e dependências internas) em modo estritamente somente leitura.',
    inputSchema: z.object({
      subdirectory: z.string().max(160).default('').describe('Subdiretório relativo opcional (ex: bridge/agent ou src/ui)'),
      maxDepth: z.number().int().min(1).max(8).default(4),
      includeSymbols: z.boolean().default(true),
    }),
    handler: async (args) => mapProjectArchitecture({ baseDir, ...args }),
  }
}
