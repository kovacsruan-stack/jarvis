/**
 * JARVIS 4.0 — Safe Windows OS Diagnostics & Controlled Local Operations.
 *
 * Read-first Windows capabilities using execFile (shell: false), strict
 * path-traversal guards, command/process allowlists, and dry-run defaults.
 * Never kills user-critical or system processes; never deletes personal files.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

const execFileAsync = promisify(execFile)

export const CLOSEABLE_APP_ALLOWLIST = Object.freeze(new Set([
  'notepad.exe',
  'calc.exe',
  'calculatorapp.exe',
  'mspaint.exe',
]))

const SAFE_SERVICE_NAME_RX = /^[a-zA-Z0-9_.-]{2,64}$/
const BLOCKED_ORGANIZE_SEGMENTS = new Set(['.git', 'node_modules', '.env', 'windows', 'system32', 'program files'])

export class WindowsControlTools {
  constructor({
    workspaceRoot = process.cwd(),
    execFileImpl = execFileAsync,
    platform = process.platform,
  } = {}) {
    this.workspaceRoot = path.resolve(workspaceRoot)
    this.execFileImpl = execFileImpl
    this.platform = platform
  }

  async listProcesses({ limit = 15 } = {}) {
    const cap = Math.max(1, Math.min(Number(limit) || 15, 50))
    if (this.platform !== 'win32') {
      return { platform: this.platform, processes: [], note: 'Disponível nativamente no Windows.' }
    }
    const psScript = `Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First ${cap} Name,Id,@{Name='MemoryMB';Expression={[math]::Round($_.WorkingSet64/1MB,1)}} | ConvertTo-Json -Compress`
    const { stdout } = await this.execFileImpl(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 6_000, windowsHide: true, maxBuffer: 1024 * 1024 },
    )
    const parsed = JSON.parse(stdout || '[]')
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return {
      platform: 'win32',
      count: list.length,
      processes: list.map((p) => ({
        name: String(p.Name || ''),
        pid: Number(p.Id || 0),
        memoryMB: Number(p.MemoryMB || 0),
      })),
    }
  }

  async inspectServices({ serviceNames = ['Audiosrv', 'Spooler', 'wuauserv'] } = {}) {
    const cleanNames = (Array.isArray(serviceNames) ? serviceNames : [])
      .map((s) => String(s || '').trim())
      .filter((s) => SAFE_SERVICE_NAME_RX.test(s))
      .slice(0, 15)
    if (cleanNames.length === 0) throw new TypeError('Informe ao menos um nome de serviço válido.')
    if (this.platform !== 'win32') {
      return { platform: this.platform, services: [] }
    }

    const quoted = cleanNames.map((n) => `'${n}'`).join(',')
    const psScript = `Get-Service -Name @(${quoted}) -ErrorAction SilentlyContinue | Select-Object Name,DisplayName,Status | ConvertTo-Json -Compress`
    const { stdout } = await this.execFileImpl(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 6_000, windowsHide: true, maxBuffer: 1024 * 1024 },
    )
    const parsed = JSON.parse(stdout || '[]')
    const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
    return {
      platform: 'win32',
      count: list.length,
      services: list.map((s) => ({
        name: String(s.Name || ''),
        displayName: String(s.DisplayName || ''),
        status: String(s.Status ?? ''),
      })),
    }
  }

  async inspectStorageHealth() {
    if (this.platform !== 'win32') {
      return { platform: this.platform, drives: [] }
    }
    const psScript = "Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null -and $_.Free -ne $null } | Select-Object Name,@{Name='FreeGB';Expression={[math]::Round($_.Free/1GB,2)}},@{Name='UsedGB';Expression={[math]::Round($_.Used/1GB,2)}} | ConvertTo-Json -Compress"
    const { stdout } = await this.execFileImpl(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 6_000, windowsHide: true, maxBuffer: 1024 * 1024 },
    )
    const parsed = JSON.parse(stdout || '[]')
    const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
    const drives = list.map((d) => {
      const freeGB = Number(d.FreeGB || 0)
      const usedGB = Number(d.UsedGB || 0)
      const totalGB = Number((freeGB + usedGB).toFixed(2))
      const freePercent = totalGB > 0 ? Number(((freeGB / totalGB) * 100).toFixed(1)) : 0
      return {
        drive: `${d.Name}:`,
        totalGB,
        usedGB,
        freeGB,
        freePercent,
        lowSpaceWarning: freePercent < 10,
      }
    })
    return { platform: 'win32', drives }
  }

  async closeAllowedApp({ processName, userAuthorized = false } = {}) {
    const clean = String(processName || '').trim().toLowerCase()
    if (!CLOSEABLE_APP_ALLOWLIST.has(clean)) {
      throw new Error(`[SecurityViolation] Encerramento bloqueado: "${clean}" não está na allowlist de aplicativos seguros.`)
    }
    if (userAuthorized !== true) {
      return {
        success: false,
        requiresAuthorization: true,
        message: `Encerrar "${clean}" exige autorização explícita do usuário (R2).`,
      }
    }
    if (this.platform !== 'win32') {
      return { success: false, reason: 'Disponível apenas no Windows.' }
    }
    await this.execFileImpl('taskkill.exe', ['/IM', clean], { timeout: 5_000, windowsHide: true })
    return { success: true, closed: clean }
  }

  async organizeWorkspaceDirectory({ relativeDir = '', dryRun = true } = {}) {
    const portable = String(relativeDir || '').replace(/\\/g, '/')
    if (
      path.isAbsolute(relativeDir) ||
      /^[a-zA-Z]:/.test(portable) ||
      portable.split('/').some((seg) => seg === '..' || BLOCKED_ORGANIZE_SEGMENTS.has(seg.toLowerCase()))
    ) {
      throw new Error('[SecurityViolation] Diretório fora do workspace autorizado ou reservado bloqueado.')
    }
    const targetDir = path.resolve(this.workspaceRoot, relativeDir)
    const rel = path.relative(this.workspaceRoot, targetDir)
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('[SecurityViolation] Escape de diretório bloqueado.')
    }

    const entries = await fs.readdir(targetDir, { withFileTypes: true })
    const plan = []
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue
      const ext = path.extname(entry.name).toLowerCase().replace('.', '') || 'misc'
      const destRel = path.posix.join(ext, entry.name)
      plan.push({ file: entry.name, targetSubdir: ext, destination: destRel })
      if (!dryRun) {
        const destDir = path.join(targetDir, ext)
        await fs.mkdir(destDir, { recursive: true })
        await fs.rename(path.join(targetDir, entry.name), path.join(destDir, entry.name))
      }
    }
    return {
      directory: relativeDir || '.',
      dryRun: Boolean(dryRun),
      plannedCount: plan.length,
      operations: plan.slice(0, 50),
    }
  }
}

export function createWindowsControlToolDefinitions(options = {}) {
  const ctrl = new WindowsControlTools(options)
  return [
    {
      name: 'list_windows_processes',
      description: 'Lista os processos ativos do Windows ordenados por consumo de RAM (somente leitura).',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(15),
      }),
      handler: async (args) => ctrl.listProcesses(args),
    },
    {
      name: 'inspect_windows_services',
      description: 'Inspeciona o status de serviços do Windows informados (somente leitura).',
      inputSchema: z.object({
        serviceNames: z.array(z.string().min(2).max(64)).min(1).max(15).default(['Audiosrv', 'Spooler', 'wuauserv']),
      }),
      handler: async (args) => ctrl.inspectServices(args),
    },
    {
      name: 'inspect_storage_health',
      description: 'Inspeciona espaço livre, uso e alertas de armazenamento das unidades do Windows (somente leitura).',
      inputSchema: z.object({}),
      handler: async () => ctrl.inspectStorageHealth(),
    },
    {
      name: 'organize_workspace_directory',
      description: 'Planeja (dryRun=true) ou organiza arquivos por extensão dentro de um subdiretório seguro do workspace.',
      inputSchema: z.object({
        relativeDir: z.string().max(160).default(''),
        dryRun: z.boolean().default(true),
      }),
      handler: async (args) => ctrl.organizeWorkspaceDirectory(args),
    },
    {
      name: 'close_allowed_app',
      description: 'Encerra controladamente apenas aplicativos não críticos da allowlist segura (exige userAuthorized=true).',
      inputSchema: z.object({
        processName: z.enum(['notepad.exe', 'calc.exe', 'calculatorapp.exe', 'mspaint.exe']),
        userAuthorized: z.boolean().default(false),
      }),
      handler: async (args) => ctrl.closeAllowedApp(args),
    },
  ]
}
