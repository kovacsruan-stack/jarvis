import { z } from 'zod'

const MAX_TOOL_DESCRIPTION_LENGTH = 500

function sanitizeTool(tool) {
  return {
    name: String(tool.name).slice(0, 100),
    namespace: String(tool.namespace || 'jarvis').slice(0, 80),
    description: String(tool.description || '').slice(0, MAX_TOOL_DESCRIPTION_LENGTH),
  }
}

export function createCapabilityToolDefinitions({ toolRegistry, router, runtimeServices } = {}) {
  if (!toolRegistry || typeof toolRegistry.getInventory !== 'function') {
    throw new TypeError('toolRegistry precisa expor getInventory().')
  }

  return [
    {
      name: 'list_available_capabilities',
      description: 'Lista as ferramentas realmente registradas nesta sessão, seus módulos e o modo de escrita. Não confunde funcionalidades planejadas com recursos disponíveis.',
      inputSchema: z.object({}),
      handler: async () => {
        const inventory = toolRegistry.getInventory()
        return {
          ok: true,
          source: 'live_tool_registry',
          total: inventory.tools.length,
          writeModeEnabled: inventory.writeModeEnabled,
          tools: inventory.tools.map(sanitizeTool),
        }
      },
    },
    {
      name: 'get_runtime_diagnostics',
      description: 'Executa diagnóstico somente leitura do JARVIS: provedores, fila de inferência, scheduler, evolução, plugins e recursos de hardware quando disponíveis.',
      inputSchema: z.object({}),
      handler: async () => {
        const [providersResult, telemetryResult, hardwareResult] = await Promise.allSettled([
          Promise.resolve().then(() => router?.getStatus?.() ?? { ok: false, reason: 'provider_router_unavailable' }),
          Promise.resolve().then(() => runtimeServices?.getTelemetry?.() ?? { ok: false, reason: 'runtime_services_unavailable' }),
          Promise.resolve().then(() => runtimeServices?.hardwareManager?.getSnapshot?.() ?? null),
        ])

        const providers = providersResult.status === 'fulfilled'
          ? providersResult.value
          : { ok: false, error: String(providersResult.reason?.message || 'provider_status_failed') }
        const telemetry = telemetryResult.status === 'fulfilled'
          ? telemetryResult.value
          : { ok: false, error: String(telemetryResult.reason?.message || 'runtime_telemetry_failed') }
        const hardware = hardwareResult.status === 'fulfilled'
          ? hardwareResult.value
          : { ok: false, error: String(hardwareResult.reason?.message || 'hardware_probe_failed') }

        const inventory = toolRegistry.getInventory()
        const providerEntries = Object.entries(providers || {})
          .filter(([, value]) => value && typeof value === 'object' && 'available' in value)
          .map(([name, value]) => ({
            name,
            available: Boolean(value.available),
            configured: Boolean(value.configured),
            model: typeof value.model === 'string' ? value.model : null,
          }))

        return {
          ok: true,
          generatedAt: new Date().toISOString(),
          policy: {
            writeModeEnabled: inventory.writeModeEnabled,
            openAiInferenceEnabled: false,
            note: 'Diagnóstico somente leitura; ações externas e alterações críticas continuam sujeitas às políticas e aprovações existentes.',
          },
          tools: {
            registered: inventory.tools.length,
            namespaces: [...new Set(inventory.tools.map((tool) => tool.namespace))].sort(),
          },
          providers: {
            availableCount: providerEntries.filter((provider) => provider.available).length,
            total: providerEntries.length,
            items: providerEntries,
          },
          runtime: telemetry,
          hardware: hardware && typeof hardware === 'object' ? hardware : null,
        }
      },
    },
  ]
}
