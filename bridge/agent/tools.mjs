// bridge/agent/tools.mjs
// Adaptador de ferramentas MCP/Zod para schemas de função compatíveis com Gemini, Groq, OpenRouter e Ollama

import { z } from 'zod';
import { checkToolUse } from '../policy.mjs';

export class ToolRegistry {
  constructor(options = {}) {
    this.tools = new Map();
    this.allowWrites = options.allowWrites ?? false;
  }

  /**
   * Registra ferramentas a partir de servidores MCP em processo (displayServer, uiServer, chromeServer, visionServer)
   * @param {Object} mcpServers
   */
  registerMcpServers(mcpServers) {
    if (!mcpServers) return;

    for (const [serverName, server] of Object.entries(mcpServers)) {
      if (!server) continue;

      // Servidor instanciado pelo createSdkMcpServer
      const regTools = server.instance?._registeredTools || server._registeredTools;
      if (regTools) {
        for (const [toolName, toolObj] of Object.entries(regTools)) {
          this.registerTool(toolName, toolObj, serverName);
        }
      }
    }
  }

  /**
   * Registra uma ferramenta individual
   */
  registerTool(name, toolObj, namespace = 'jarvis') {
    let jsonSchema = { type: 'object', properties: {} };

    if (toolObj.inputSchema) {
      try {
        if (typeof z.toJSONSchema === 'function') {
          const rawSchema = z.toJSONSchema(toolObj.inputSchema);
          // Remove campos $schema de rascunho incompatíveis com certas APIs
          delete rawSchema.$schema;
          jsonSchema = rawSchema;
        } else if (toolObj.inputSchema.shape) {
          jsonSchema = {
            type: 'object',
            properties: Object.keys(toolObj.inputSchema.shape).reduce((acc, k) => {
              acc[k] = { type: 'string' };
              return acc;
            }, {})
          };
        }
      } catch (err) {
        console.warn(`[ToolRegistry] Falha ao converter schema para ${name}:`, err.message);
      }
    }

    this.tools.set(name, {
      name,
      description: toolObj.description || '',
      parameters: jsonSchema,
      handler: toolObj.handler,
      namespace
    });
  }

  /**
   * Retorna todas as definições de ferramentas no formato padronizado
   */
  getDefinitions() {
    const list = [];
    for (const tool of this.tools.values()) {
      list.push({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      });
    }
    return list;
  }

  getInventory() {
    return {
      writeModeEnabled: this.allowWrites,
      tools: Array.from(this.tools.values(), ({ name, description, namespace }) => ({
        name,
        description,
        namespace,
      })).sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name)),
    };
  }

  /**
   * Executa uma ferramenta com validação de política e captura de erros
   */
  async executeTool(name, args = {}) {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        isError: true,
        content: `Ferramenta desconhecida: "${name}"`
      };
    }

    let parsedArgs = args;
    if (typeof parsedArgs === 'string') {
      try {
        parsedArgs = JSON.parse(parsedArgs);
      } catch (err) {
        return {
          isError: true,
          content: `Erro nos argumentos da ferramenta "${name}": JSON inválido (${err.message}).`
        };
      }
    }

    // Validação de política de segurança (ex: permissão de escrita / chrome / filesystem)
    try {
      const policyName = tool.namespace ? `mcp__${tool.namespace}__${name}` : name;
      const decision = checkToolUse(policyName, parsedArgs, { allowWrites: this.allowWrites });
      if (decision?.allow === false) {
        return {
          isError: true,
          content: decision.reason || `Execução da ferramenta "${name}" bloqueada pela política de segurança.`
        };
      }
    } catch (policyErr) {
      // Se checkToolUse lançar erro de recusa
      return {
        isError: true,
        content: `Política de segurança recusou "${name}": ${policyErr.message}`
      };
    }

    try {
      const result = await tool.handler(parsedArgs);
      if (!result) {
        return { isError: false, content: 'Comando executado com sucesso.' };
      }

      if (typeof result === 'string') {
        return { isError: false, content: result };
      }

      if (result.content && Array.isArray(result.content)) {
        const textParts = result.content
          .filter(c => c.type === 'text')
          .map(c => c.text)
          .join('\n');
        return {
          isError: Boolean(result.isError),
          content: textParts || 'Concluído.'
        };
      }

      return {
        isError: Boolean(result.isError),
        content: JSON.stringify(result)
      };
    } catch (err) {
      return {
        isError: true,
        content: `Erro ao executar ${name}: ${err.message}`
      };
    }
  }
}
