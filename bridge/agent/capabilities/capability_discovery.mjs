/**
 * JARVIS 4.0 — Capability Discovery & Real Diagnostic Tool Definitions.
 *
 * Allows the central brain to answer accurately what is implemented, tested,
 * partial, blocked, or planned — strictly from live Registry data.
 */

import { z } from 'zod'

export function createCapabilityDiscoveryToolDefinitions({
  registry,
  executor,
  homeAssistantAdapter = null,
  getToolRegistry = null,
} = {}) {
  if (!registry) return []
  return [
    {
      name: 'query_capability_catalog',
      description: 'Consulta o Catálogo Central de 1000 Capacidades por módulo, status (TESTED, IMPLEMENTED, PARTIAL, PLANNED, BLOCKED, FAILED), permissão ou busca textual.',
      inputSchema: z.object({
        moduleId: z.number().int().min(1).max(40).optional(),
        status: z.enum(['TESTED', 'IMPLEMENTED', 'PARTIAL', 'IN_DEVELOPMENT', 'PLANNED', 'BLOCKED', 'FAILED']).optional(),
        search: z.string().max(120).optional(),
        executableOnly: z.boolean().default(false),
        limit: z.number().int().min(1).max(100).default(25),
      }),
      handler: async (args) => registry.list(args),
    },
    {
      name: 'diagnose_all_capability_modules',
      description: 'Gera diagnóstico real e consolidado dos 40 módulos (1000 capacidades), mostrando quantas estão testadas, implementadas, parciais, bloqueadas ou planejadas e dependências ausentes.',
      inputSchema: z.object({}),
      handler: async () => {
        const summary = registry.getSummary()
        const haStatus = homeAssistantAdapter ? await homeAssistantAdapter.getDiagnostics() : null
        return {
          ...summary,
          homeAssistant: haStatus,
        }
      },
    },
    {
      name: 'discover_capabilities_for_intent',
      description: 'Descobre quais capacidades do catálogo de 1000 capacidades atendem a uma solicitação em linguagem natural, indicando agente especialista e dependências ausentes.',
      inputSchema: z.object({
        request: z.string().min(2).max(500),
        limit: z.number().int().min(1).max(15).default(6),
      }),
      handler: async ({ request, limit }) => ({
        request,
        matches: registry.findByIntent(request, { limit }),
      }),
    },
    {
      name: 'run_computer_health_diagnostic',
      description: 'Executa diagnóstico composto e consolidado do computador combinando capacidades reais (CPU/RAM, armazenamento, processos, serviços e gargalos).',
      inputSchema: z.object({}),
      handler: async () => {
        if (!executor) return { ok: false, error: 'CapabilityExecutor indisponível.' }
        const toolRegistry = typeof getToolRegistry === 'function' ? getToolRegistry() : null
        return executor.executeComposite(
          ['cap_221', 'cap_222', 'cap_083', 'cap_061', 'cap_066'],
          { toolRegistry, writeModeEnabled: false, userAuthorized: false },
        )
      },
    },
  ]
}
