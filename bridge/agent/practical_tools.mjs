/**
 * JARVIS 3.0 — Practical Tools Engine
 * Conjunto de ferramentas práticas, determinísticas e seguras (R0-R2):
 * 1. search_document: busca textual delimitada em arquivos de documentos e código
 * 2. analyze_project_code: análise estrutural de projeto, contagem e dependências
 * 3. manage_tasks: gestão de tarefas e lembretes com isolamento de workspace
 * 4. compare_texts: cálculo determinístico de diffs de texto
 * 5. network_diagnostic: diagnóstico de rede local seguro sem shell arbitrário
 * 6. get_activity_report: relatório consolidado de atividades e métricas
 * 7. export_report: exportação segura de relatórios estruturados
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import net from 'node:net'
import os from 'node:os'
import { z } from 'zod'

// In-memory task store isolated by workspace
const workspaceTasks = new Map()

export class PracticalTools {
  constructor({ baseDir = process.cwd() } = {}) {
    this.baseDir = path.resolve(baseDir)
  }

  _isWithinBase(targetPath, basePath = this.baseDir) {
    const relative = path.relative(basePath, targetPath)
    return relative === '' || (
      relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    )
  }

  _resolveSafePath(targetPath) {
    const resolved = path.resolve(this.baseDir, targetPath || '')
    if (!this._isWithinBase(resolved)) {
      throw new Error(`Acesso negado: o caminho '${targetPath}' viola os limites do diretório base.`)
    }
    return resolved
  }

  async _resolveExistingSafePath(targetPath) {
    const root = await fs.realpath(this.baseDir)
    const candidate = this._resolveSafePath(targetPath)
    const actual = await fs.realpath(candidate)
    if (!this._isWithinBase(actual, root)) {
      throw new Error(`Acesso negado: o caminho '${targetPath}' resolve para fora do workspace autorizado.`)
    }
    return actual
  }

  async _resolveSafeOutputPath(targetPath) {
    const candidate = this._resolveSafePath(targetPath)
    const root = await fs.realpath(this.baseDir)
    await fs.mkdir(path.dirname(candidate), { recursive: true })

    const realParent = await fs.realpath(path.dirname(candidate))
    if (!this._isWithinBase(realParent, root)) {
      throw new Error(`Acesso negado: o diretório de destino '${targetPath}' resolve para fora do workspace autorizado.`)
    }

    try {
      const targetInfo = await fs.lstat(candidate)
      if (targetInfo.isSymbolicLink()) {
        throw new Error('Acesso negado: não é permitido sobrescrever links simbólicos.')
      }
      const realTarget = await fs.realpath(candidate)
      if (!this._isWithinBase(realTarget, root)) {
        throw new Error(`Acesso negado: o arquivo '${targetPath}' resolve para fora do workspace autorizado.`)
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }

    return path.join(realParent, path.basename(candidate))
  }

  /**
   * 1. search_document: Busca texto em arquivos do workspace (.txt, .md, .json, .ts, .py, etc.)
   */
  async searchDocument({ relativePath, query, maxResults = 10 }) {
    if (!relativePath || !query) {
      throw new Error('relativePath e query são obrigatórios.')
    }
    const safePath = await this._resolveExistingSafePath(relativePath)
    const fileInfo = await fs.stat(safePath)
    if (!fileInfo.isFile()) throw new Error('O caminho informado não é um arquivo regular.')
    if (fileInfo.size > 5 * 1024 * 1024) throw new Error('Arquivo excede o limite de leitura de 5 MB.')
    const content = await fs.readFile(safePath, 'utf8')
    const lines = content.split(/\r?\n/)
    const matches = []

    const queryLower = String(query).toLowerCase()
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(queryLower)) {
        matches.push({
          line: i + 1,
          snippet: lines[i].trim().slice(0, 200)
        })
        if (matches.length >= maxResults) break
      }
    }

    return {
      file: relativePath,
      totalMatches: matches.length,
      matches
    }
  }

  /**
   * 2. analyze_project_code: Analisa estrutura de arquivos e extensões
   */
  async analyzeProjectCode({ subDirectory = '' } = {}) {
    const targetDir = await this._resolveExistingSafePath(subDirectory)
    const targetInfo = await fs.stat(targetDir)
    if (!targetInfo.isDirectory()) throw new Error('O caminho informado não é um diretório.')
    const stats = {
      totalFiles: 0,
      totalDirectories: 0,
      extensionCounts: {},
      largestFiles: []
    }

    const walk = async (currentDir, depth = 0) => {
      if (depth > 4) return // Limita profundidade
      const entries = await fs.readdir(currentDir, { withFileTypes: true })

      for (const entry of entries) {
        if (['node_modules', '.git', '.runtime', 'dist', 'build', '.pytest_cache'].includes(entry.name)) {
          continue
        }

        const fullPath = path.join(currentDir, entry.name)
        if (entry.isDirectory()) {
          stats.totalDirectories += 1
          await walk(fullPath, depth + 1)
        } else if (entry.isFile()) {
          stats.totalFiles += 1
          const ext = path.extname(entry.name).toLowerCase() || 'no_extension'
          stats.extensionCounts[ext] = (stats.extensionCounts[ext] || 0) + 1

          try {
            const fileStat = await fs.stat(fullPath)
            if (stats.largestFiles.length < 5) {
              stats.largestFiles.push({ path: path.relative(this.baseDir, fullPath), sizeBytes: fileStat.size })
              stats.largestFiles.sort((a, b) => b.sizeBytes - a.sizeBytes)
            } else if (fileStat.size > stats.largestFiles[stats.largestFiles.length - 1].sizeBytes) {
              stats.largestFiles.pop()
              stats.largestFiles.push({ path: path.relative(this.baseDir, fullPath), sizeBytes: fileStat.size })
              stats.largestFiles.sort((a, b) => b.sizeBytes - a.sizeBytes)
            }
          } catch {
            // Ignora erro de leitura de tamanho
          }
        }
      }
    }

    await walk(targetDir)
    return stats
  }

  /**
   * 3. manage_tasks: Gerencia tarefas (todo/reminders) com workspace
   */
  manageTasks({ action = 'list', workspace = 'personal', task = null, taskId = null } = {}) {
    const ws = String(workspace || 'personal').toLowerCase()
    if (!workspaceTasks.has(ws)) {
      workspaceTasks.set(ws, [])
    }
    const tasks = workspaceTasks.get(ws)

    switch (action) {
      case 'add': {
        if (!task || !task.title) {
          throw new Error('Título da tarefa é obrigatório para ação "add".')
        }
        const newTask = {
          id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          title: task.title,
          description: task.description || '',
          dueDate: task.dueDate || null,
          priority: task.priority || 'medium',
          status: 'pending',
          createdAt: new Date().toISOString()
        }
        tasks.push(newTask)
        return { success: true, action: 'add', task: newTask, workspace: ws }
      }
      case 'complete': {
        const item = tasks.find(t => t.id === taskId)
        if (!item) return { success: false, error: 'Tarefa não encontrada.' }
        item.status = 'completed'
        item.completedAt = new Date().toISOString()
        return { success: true, action: 'complete', task: item, workspace: ws }
      }
      case 'delete': {
        const idx = tasks.findIndex(t => t.id === taskId)
        if (idx === -1) return { success: false, error: 'Tarefa não encontrada.' }
        const removed = tasks.splice(idx, 1)[0]
        return { success: true, action: 'delete', task: removed, workspace: ws }
      }
      case 'list':
      default: {
        return { success: true, workspace: ws, count: tasks.length, tasks }
      }
    }
  }

  /**
   * 4. compare_texts: Diferença estruturada entre dois textos
   */
  compareTexts({ textA = '', textB = '' }) {
    const linesA = String(textA).split(/\r?\n/)
    const linesB = String(textB).split(/\r?\n/)

    const additions = []
    const deletions = []
    const setA = new Set(linesA)
    const setB = new Set(linesB)

    for (let i = 0; i < linesB.length; i++) {
      if (!setA.has(linesB[i])) {
        additions.push({ line: i + 1, content: linesB[i] })
      }
    }

    for (let i = 0; i < linesA.length; i++) {
      if (!setB.has(linesA[i])) {
        deletions.push({ line: i + 1, content: linesA[i] })
      }
    }

    const similarity = linesA.length === 0 && linesB.length === 0 ? 1.0 :
      1.0 - ((additions.length + deletions.length) / Math.max(linesA.length + linesB.length, 1))

    return {
      linesCountA: linesA.length,
      linesCountB: linesB.length,
      additionsCount: additions.length,
      deletionsCount: deletions.length,
      similarityScore: Math.max(0.0, Math.min(1.0, Number(similarity.toFixed(2)))),
      additions: additions.slice(0, 20),
      deletions: deletions.slice(0, 20)
    }
  }

  /**
   * 5. network_diagnostic: Checagem segura de conectividade local e DNS/loopback
   * Sem execução arbitrária de comandos shell
   */
  async networkDiagnostic({ host = '127.0.0.1', port = 80 } = {}) {
    // Permitido apenas IPs locais e hosts conhecidos
    const cleanHost = String(host).trim().toLowerCase()
    const targetPort = Number(port)
    const allowed = ['127.0.0.1', 'localhost', '1.1.1.1', '8.8.8.8']
    if (!allowed.includes(cleanHost)) {
      throw new Error(`Host '${cleanHost}' não está na allowlist segura de diagnóstico de rede.`)
    }
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      throw new Error('A porta deve ser um inteiro entre 1 e 65535.')
    }

    const start = Date.now()
    return new Promise((resolve) => {
      const socket = new net.Socket()
      let status = 'failed'
      let latencyMs = 0

      socket.setTimeout(2000)

      socket.on('connect', () => {
        latencyMs = Date.now() - start
        status = 'reachable'
        socket.destroy()
      })

      socket.on('timeout', () => {
        status = 'timeout'
        socket.destroy()
      })

      socket.on('error', (err) => {
        status = err.code === 'ECONNREFUSED' ? 'port_closed' : 'error'
      })

      socket.on('close', () => {
        resolve({
          host: cleanHost,
          port: targetPort,
          status,
          latencyMs,
          interfaces: Object.keys(os.networkInterfaces()).length
        })
      })

      socket.connect(targetPort, cleanHost)
    })
  }

  /**
   * 6. get_activity_report: Gera resumo operacional da sessão
   */
  getActivityReport(sessionMetrics = {}) {
    return {
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssMB: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      heapUsedMB: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
      totalTurnsProcessed: sessionMetrics.totalTurns || 0,
      toolsUsedCount: sessionMetrics.toolsUsed || 0,
      cacheHits: sessionMetrics.cacheHits || 0,
      activeWorkspace: sessionMetrics.activeWorkspace || 'personal'
    }
  }

  /**
   * 7. export_report: Exporta dados para um arquivo Markdown dentro do workspace
   */
  async exportReport({ targetFile, title = 'Relatório JARVIS 3.0', content = '' }) {
    if (!targetFile) throw new Error('targetFile é obrigatório.')
    const safePath = await this._resolveSafeOutputPath(targetFile)

    const markdownDoc = [
      `# ${title}`,
      `> Gerado automaticamente pelo JARVIS 3.0 em ${new Date().toLocaleString('pt-BR')}`,
      '',
      content,
      '',
      '---',
      '*Documento auditado segundo políticas de segurança R0-R4.*'
    ].join('\n')

    await fs.mkdir(path.dirname(safePath), { recursive: true })
    await fs.writeFile(safePath, markdownDoc, 'utf8')

    return {
      success: true,
      filePath: path.relative(this.baseDir, safePath),
      bytesWritten: Buffer.byteLength(markdownDoc, 'utf8')
    }
  }
}

/**
 * Cria as definições padronizadas de ferramentas Zod para registro no ToolRegistry
 */
export function createPracticalToolDefinitions(options = {}) {
  const practical = new PracticalTools(options)
  return [
    {
      name: 'search_document',
      description: 'Busca ocorrências de texto delimitadas dentro de um arquivo de texto, markdown ou código no workspace.',
      inputSchema: z.object({
        relativePath: z.string().min(1).describe('Caminho relativo do arquivo'),
        query: z.string().min(1).describe('Termo a ser buscado'),
        maxResults: z.number().int().min(1).max(50).default(10),
      }),
      handler: async (args) => practical.searchDocument(args),
    },
    {
      name: 'analyze_project_code',
      description: 'Analisa a estrutura de arquivos e extensões de código no workspace.',
      inputSchema: z.object({
        subDirectory: z.string().default('').describe('Subdiretório relativo opcional'),
      }),
      handler: async (args) => practical.analyzeProjectCode(args),
    },
    {
      name: 'manage_tasks',
      description: 'Gerencia tarefas, afazeres e lembretes com isolamento de workspace (add, list, complete, delete).',
      inputSchema: z.object({
        action: z.enum(['list', 'add', 'complete', 'delete']).default('list'),
        workspace: z.string().default('personal'),
        task: z.object({
          title: z.string(),
          description: z.string().optional(),
          dueDate: z.string().optional(),
          priority: z.enum(['low', 'medium', 'high']).optional(),
        }).optional(),
        taskId: z.string().optional(),
      }),
      handler: async (args) => practical.manageTasks(args),
    },
    {
      name: 'compare_texts',
      description: 'Compara dois textos determinísticamente calculando adições, remoções e pontuação de similaridade.',
      inputSchema: z.object({
        textA: z.string().describe('Primeiro texto'),
        textB: z.string().describe('Segundo texto'),
      }),
      handler: async (args) => practical.compareTexts(args),
    },
    {
      name: 'network_diagnostic',
      description: 'Executa diagnóstico seguro de latência e conectividade de rede sem comandos shell arbitrários.',
      inputSchema: z.object({
        host: z.string().default('127.0.0.1').describe('Host permitido na allowlist segura (ex: 127.0.0.1, 8.8.8.8)'),
        port: z.number().int().min(1).max(65535).default(80),
      }),
      handler: async (args) => practical.networkDiagnostic(args),
    },
    {
      name: 'get_activity_report',
      description: 'Gera relatório operacional estruturado com métricas da sessão ativa.',
      inputSchema: z.object({}),
      handler: async (args) => practical.getActivityReport(args),
    },
    {
      name: 'export_report',
      description: 'Exporta documento formatado em Markdown dentro do workspace autorizado.',
      inputSchema: z.object({
        targetFile: z.string().min(1).describe('Caminho relativo do arquivo .md'),
        title: z.string().default('Relatório JARVIS 3.0'),
        content: z.string().min(1),
      }),
      handler: async (args) => practical.exportReport(args),
    },
  ]
}

