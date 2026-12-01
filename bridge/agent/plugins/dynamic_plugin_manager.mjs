/**
 * JARVIS — Dynamic plugin manager.
 * Plugins execute in-process and therefore require explicit trust approval.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const PLUGIN_NAME_PATTERN = /^[a-z0-9_]{3,32}$/
const TOOL_NAME_PATTERN = /^[a-z0-9_]{2,40}$/
const MAX_PLUGIN_TOOLS = 20

export class DynamicPluginManager {
  constructor({ toolRegistry, pluginsDir = path.resolve(process.cwd(), 'data', 'plugins') } = {}) {
    if (!toolRegistry || typeof toolRegistry.registerTool !== 'function' || !(toolRegistry.tools instanceof Map)) {
      throw new TypeError('toolRegistry válido é obrigatório.')
    }
    this.toolRegistry = toolRegistry
    this.pluginsDir = path.resolve(pluginsDir)
    this.activePlugins = new Map()
    this.pluginDefinitions = new Map()
    this.loadingPlugins = new Set()
  }

  validatePlugin(plugin) {
    if (!plugin || typeof plugin !== 'object' || Array.isArray(plugin)) {
      throw new TypeError('Definição de plugin deve ser um objeto válido.')
    }
    if (typeof plugin.name !== 'string' || !PLUGIN_NAME_PATTERN.test(plugin.name)) {
      throw new Error('Nome do plugin deve conter de 3 a 32 caracteres minúsculos, números ou sublinhados.')
    }
    if (typeof plugin.description !== 'string' || !plugin.description.trim() || plugin.description.length > 512) {
      throw new Error('Plugin deve conter uma descrição de até 512 caracteres.')
    }
    if (!Array.isArray(plugin.tools) || plugin.tools.length < 1 || plugin.tools.length > MAX_PLUGIN_TOOLS) {
      throw new Error('Plugin deve fornecer de 1 a 20 ferramentas.')
    }

    const names = new Set()
    for (const tool of plugin.tools) {
      if (!tool || typeof tool !== 'object' ||
          typeof tool.name !== 'string' || !TOOL_NAME_PATTERN.test(tool.name)) {
        throw new Error('Cada ferramenta precisa de nome válido (2 a 40 caracteres).')
      }
      if (names.has(tool.name)) throw new Error('Nomes de ferramentas duplicados no mesmo plugin.')
      names.add(tool.name)
      if (typeof tool.description !== 'string' || !tool.description.trim() || tool.description.length > 512) {
        throw new Error('Cada ferramenta precisa de descrição de até 512 caracteres.')
      }
      if (!tool.inputSchema || typeof tool.inputSchema.safeParse !== 'function') {
        throw new Error('Cada ferramenta precisa de um schema Zod executável.')
      }
      if (typeof tool.handler !== 'function') {
        throw new Error('Cada ferramenta precisa de uma função handler.')
      }
    }
    return true
  }

  async loadPlugin(plugin, { persist = false, approved = false } = {}) {
    this.validatePlugin(plugin)
    if (approved !== true) {
      throw new Error('[ApprovalRequired] Plugins executam código no processo principal e exigem aprovação explícita.')
    }
    if (this.loadingPlugins.has(plugin.name)) {
      throw new Error('Plugin já está sendo carregado.')
    }

    const namespace = 'jarvis_plugin_' + plugin.name
    const registeredToolNames = plugin.tools.map((tool) => plugin.name + '_' + tool.name)
    const previousDefinition = this.pluginDefinitions.get(plugin.name) || null
    for (const toolName of registeredToolNames) {
      const existing = this.toolRegistry.tools.get(toolName)
      const ownedByPrevious = previousDefinition &&
        this.activePlugins.get(plugin.name)?.registeredTools.includes(toolName)
      if (existing && !ownedByPrevious) {
        throw new Error('Ferramenta já registrada por outro componente: ' + toolName)
      }
    }

    this.loadingPlugins.add(plugin.name)
    if (this.activePlugins.has(plugin.name)) this.unloadPlugin(plugin.name)

    const newlyRegistered = []
    try {
      for (const tool of plugin.tools) {
        const fullToolName = plugin.name + '_' + tool.name
        const toolDef = {
          name: fullToolName,
          description: '[Plugin: ' + plugin.name + '] ' + tool.description,
          inputSchema: tool.inputSchema,
          handler: async (args) => {
            const parsed = tool.inputSchema.safeParse(args)
            if (!parsed.success) {
              throw new Error('Argumentos inválidos para ferramenta de plugin: ' +
                parsed.error.issues.map((issue) => issue.message).slice(0, 5).join('; '))
            }
            return tool.handler(parsed.data)
          },
        }
        this.toolRegistry.registerTool(fullToolName, toolDef, namespace)
        newlyRegistered.push(fullToolName)
      }

      const pluginRecord = {
        name: plugin.name,
        description: plugin.description,
        version: typeof plugin.version === 'string' ? plugin.version.slice(0, 32) : '1.0.0',
        author: typeof plugin.author === 'string' ? plugin.author.slice(0, 80) : 'JARVIS',
        namespace,
        registeredTools: registeredToolNames,
        loadedAt: new Date().toISOString(),
        persisted: false,
      }

      if (persist) {
        await this._persistPluginMetadata(pluginRecord)
        pluginRecord.persisted = true
      }

      this.activePlugins.set(plugin.name, pluginRecord)
      this.pluginDefinitions.set(plugin.name, plugin)
      return {
        success: true,
        pluginName: plugin.name,
        toolsCount: registeredToolNames.length,
        tools: registeredToolNames,
        namespace,
        persisted: pluginRecord.persisted,
      }
    } catch (error) {
      for (const toolName of newlyRegistered) {
        const current = this.toolRegistry.tools.get(toolName)
        if (current?.namespace === namespace) this.toolRegistry.tools.delete(toolName)
      }
      if (previousDefinition) {
        this.loadingPlugins.delete(plugin.name)
        await this.loadPlugin(previousDefinition, { approved: true, persist: false }).catch(() => {})
      }
      throw error
    } finally {
      this.loadingPlugins.delete(plugin.name)
    }
  }

  unloadPlugin(pluginName) {
    const plugin = this.activePlugins.get(pluginName)
    if (!plugin) return { success: false, reason: 'Plugin não está ativo.' }

    for (const toolName of plugin.registeredTools) {
      const current = this.toolRegistry.tools.get(toolName)
      if (current?.namespace === plugin.namespace) this.toolRegistry.tools.delete(toolName)
    }

    this.activePlugins.delete(pluginName)
    this.pluginDefinitions.delete(pluginName)
    return {
      success: true,
      pluginName,
      unregisteredTools: [...plugin.registeredTools],
    }
  }

  listActivePlugins() {
    return Array.from(this.activePlugins.values(), (plugin) => ({
      ...plugin,
      registeredTools: [...plugin.registeredTools],
    }))
  }

  async _persistPluginMetadata(record) {
    await fs.mkdir(this.pluginsDir, { recursive: true })
    const directoryMetadata = await fs.lstat(this.pluginsDir)
    if (directoryMetadata.isSymbolicLink() || !directoryMetadata.isDirectory()) {
      throw new Error('[SecurityViolation] Diretório de plugins inválido ou simbólico.')
    }

    const targetFile = path.join(this.pluginsDir, record.name + '.json')
    try {
      const existing = await fs.lstat(targetFile)
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw new Error('[SecurityViolation] Arquivo de metadados inválido.')
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }

    const temporaryFile = targetFile + '.' + randomUUID() + '.tmp'
    let handle
    try {
      handle = await fs.open(temporaryFile, 'wx', 0o600)
      await handle.writeFile(JSON.stringify(record, null, 2), 'utf8')
      await handle.sync()
      await handle.close()
      handle = null
      await fs.rename(temporaryFile, targetFile)
    } finally {
      if (handle) await handle.close().catch(() => {})
      await fs.rm(temporaryFile, { force: true }).catch(() => {})
    }
  }
}

/**
 * Cria definições Zod para gerenciamento de plugins dinâmicos pelo JARVIS
 */
export function createPluginToolDefinitions(pluginManager) {
  if (!pluginManager) return []
  return [
    {
      name: 'list_active_plugins',
      description: 'Lista todos os plugins dinâmicos ativos e suas ferramentas registradas no JARVIS.',
      inputSchema: z.object({}),
      handler: async () => ({
        plugins: pluginManager.listActivePlugins(),
      }),
    },
    {
      name: 'unload_plugin',
      description: 'Descarrega um plugin ativo e remove com segurança suas ferramentas do registro.',
      inputSchema: z.object({
        pluginName: z.string().min(3).max(32).describe('Nome do plugin a ser descarregado'),
      }),
      handler: async ({ pluginName }) => pluginManager.unloadPlugin(pluginName),
    },
  ]
}
