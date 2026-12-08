/**
 * JARVIS 4.0 — Cycle 3 Live Documentation & Validation Report Generator.
 *
 * Reads the live CapabilityRegistry (400 capabilities) + live ToolRegistry from
 * createAgentRunner() and generates 100% honest, deterministic documentation and
 * validation artifacts in docs/capabilities/ and docs/validation/.
 */

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAgentRunner, JarvisRuntimeServices } from '../bridge/agent/index.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const key = arg.slice(2)
      const next = argv[i + 1]
      if (next && !next.startsWith('--')) {
        out[key] = next
        i += 1
      } else {
        out[key] = 'true'
      }
    }
  }
  return out
}

function csvEscape(value) {
  const str = String(value ?? '')
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function pct(num, den) {
  if (!den) return '0.00%'
  return `${((num / den) * 100).toFixed(2)}%`
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const services = new JarvisRuntimeServices({ projectRoot: REPO_ROOT })
  const runner = createAgentRunner({ runtimeServices: services, allowWrites: false })
  const registry = services.capabilityRegistry
  const haAdapter = services.homeAssistantAdapter

  const summary = registry.getSummary()
  const all = registry.list({ limit: 400, offset: 0 }).items
  const registeredTools = Array.from(runner.toolRegistry.tools.keys()).sort()
  const haDiag = await haAdapter.getDiagnostics()
  const generatedAt = new Date().toISOString()

  const docsCapDir = path.join(REPO_ROOT, 'docs', 'capabilities')
  const docsValDir = path.join(REPO_ROOT, 'docs', 'validation')
  await fs.mkdir(docsCapDir, { recursive: true })
  await fs.mkdir(docsValDir, { recursive: true })

  // 1. docs/capabilities/CAPABILITY_CATALOG_400.md
  const catalogLines = [
    '# JARVIS 4.0 — Catálogo Central de 400 Capacidades',
    '',
    `Gerado automaticamente a partir do \`CapabilityRegistry\` vivo em \`${generatedAt}\`.`,
    '',
    `- **Total registrado:** ${summary.total}/400 (${pct(summary.total, 400)})`,
    `- **Executáveis no ambiente atual:** ${summary.executableNowCount}/400 (${pct(summary.executableNowCount, 400)})`,
    `- **Ferramentas registradas no ToolRegistry:** ${registeredTools.length}`,
    '',
    '## Resumo por Módulo (20 Módulos)',
    '',
    '| # | Módulo | Total | Executáveis Agora | TESTED | IMPLEMENTED | PARTIAL | PLANNED | BLOCKED |',
    '|---:|---|---:|---:|---:|---:|---:|---:|---:|',
    ...summary.modules.map((m) =>
      `| ${m.moduleId} | ${m.name} | ${m.total} | ${m.executableNow} | ${m.tested} | ${m.implemented} | ${m.partial} | ${m.planned} | ${m.blocked} |`
    ),
    '',
    '## Listagem Completa (1 a 400)',
    '',
    '| # | ID | Módulo | Nome | Permissão | Status | Validação | Executável Agora | Agente | Ferramentas |',
    '|---:|---|---|---|---|---|---|---|---|---|',
    ...all.map((c) =>
      `| ${c.catalogNumber} | \`${c.id}\` | M${c.moduleId} | ${c.name} | ${c.permissionLevel} | ${c.implementationStatus} | ${c.validationStatus} | ${c.executableNow ? 'Sim' : 'Não'} | ${c.specialistAgent} | ${c.requiredTools.join(', ') || '—'} |`
    ),
    '',
  ]
  await fs.writeFile(path.join(docsCapDir, 'CAPABILITY_CATALOG_400.md'), catalogLines.join('\n'), 'utf8')

  // 2. docs/capabilities/CAPABILITY_TRACEABILITY.md
  const traceLines = [
    '# JARVIS 4.0 — Matriz de Rastreabilidade de Capacidades',
    '',
    `Gerado em \`${generatedAt}\`. Mapeamento direto entre cada capacidade (#1–#400), módulo responsável, agente especialista, ferramentas exigidas, ferramentas presentes/ausentes e testes associados.`,
    '',
    '| # | ID | Módulo Responsável | Agente Especialista | Ferramentas Requeridas | Ferramentas Ausentes | Testes Associados |',
    '|---:|---|---|---|---|---|---|',
    ...all.map((c) =>
      `| ${c.catalogNumber} | \`${c.id}\` | \`${c.responsibleModule}\` | ${c.specialistAgent} | ${c.requiredTools.join(', ') || '—'} | ${c.missingTools.join(', ') || '—'} | ${c.associatedTests.join(', ') || '—'} |`
    ),
    '',
  ]
  await fs.writeFile(path.join(docsCapDir, 'CAPABILITY_TRACEABILITY.md'), traceLines.join('\n'), 'utf8')

  // 3. docs/capabilities/CAPABILITY_DEPENDENCIES.md
  const depCounts = new Map()
  const missingDepCounts = new Map()
  for (const c of all) {
    for (const d of c.dependencies) depCounts.set(d, (depCounts.get(d) || 0) + 1)
    for (const md of c.missingDependencies) missingDepCounts.set(md, (missingDepCounts.get(md) || 0) + 1)
  }
  const depLines = [
    '# JARVIS 4.0 — Mapa de Dependências das 400 Capacidades',
    '',
    `Gerado em \`${generatedAt}\`.`,
    '',
    '## Dependências Declaradas',
    '',
    '| Dependência | Capacidades Dependentes | Ausente no Ambiente Atual (qtd) |',
    '|---|---:|---:|',
    ...[...depCounts.entries()].sort((a, b) => b[1] - a[1]).map(([dep, count]) =>
      `| \`${dep}\` | ${count} | ${missingDepCounts.get(dep) || 0} |`
    ),
    '',
    '## Diagnóstico Home Assistant & Protocolos IoT Futuros',
    '',
    `- **Configurado:** ${haDiag.configured ? 'Sim' : 'Não'} (\`${haDiag.code}\`)`,
    `- **Domínios Home Assistant suportados no adaptador:** ${haDiag.supportedDomainsCount} (${haDiag.supportedDomains.join(', ')})`,
    `- **Protocolos IoT extensíveis registrados:** ${haDiag.futureProtocols.length}`,
    '',
    '| Protocolo | Nome | Configurado | Status |',
    '|---|---|---|---|',
    ...haDiag.futureProtocols.map((p) => `| \`${p.id}\` | ${p.name} | ${p.configured ? 'Sim' : 'Não'} | ${p.status} |`),
    '',
  ]
  await fs.writeFile(path.join(docsCapDir, 'CAPABILITY_DEPENDENCIES.md'), depLines.join('\n'), 'utf8')

  // 4. docs/capabilities/CAPABILITY_STATUS.md
  const statusLines = [
    '# JARVIS 4.0 — Status Consolidado das 400 Capacidades',
    '',
    `Gerado em \`${generatedAt}\`.`,
    '',
    '| Status | Quantidade | Percentual (base 400) |',
    '|---|---:|---:|',
    ...Object.entries(summary.byStatus).map(([st, count]) =>
      `| ${st} | ${count} | ${pct(count, summary.total)} |`
    ),
    '',
    `- **Executáveis agora (ferramentas e dependências presentes):** ${summary.executableNowCount}/${summary.total} (${pct(summary.executableNowCount, summary.total)})`,
    '',
  ]
  await fs.writeFile(path.join(docsCapDir, 'CAPABILITY_STATUS.md'), statusLines.join('\n'), 'utf8')

  // 5. docs/validation/JARVIS_4.0_CYCLE3_CAPABILITIES.csv
  const csvHeader = [
    'catalogNumber',
    'id',
    'moduleId',
    'moduleName',
    'name',
    'category',
    'permissionLevel',
    'implementationStatus',
    'validationStatus',
    'executableNow',
    'specialistAgent',
    'responsibleModule',
    'requiredTools',
    'missingTools',
    'dependencies',
    'missingDependencies',
    'associatedTests',
  ]
  const csvRows = [
    csvHeader.join(','),
    ...all.map((c) => [
      c.catalogNumber,
      c.id,
      c.moduleId,
      c.moduleName,
      c.name,
      c.category,
      c.permissionLevel,
      c.implementationStatus,
      c.validationStatus,
      c.executableNow,
      c.specialistAgent,
      c.responsibleModule,
      c.requiredTools.join(';'),
      c.missingTools.join(';'),
      c.dependencies.join(';'),
      c.missingDependencies.join(';'),
      c.associatedTests.join(';'),
    ].map(csvEscape).join(',')),
  ]
  await fs.writeFile(path.join(docsValDir, 'JARVIS_4.0_CYCLE3_CAPABILITIES.csv'), csvRows.join('\n'), 'utf8')

  // 6. docs/validation/JARVIS_4.0_CYCLE3_TEST_RESULTS.json
  const testResults = {
    generatedAt,
    cycle: '4.0-cycle-3',
    baseline: {
      nodeTestsPassed: 1001,
      nodeTestsFailed: 0,
      nodeTestsSkipped: 3,
      pythonTestsPassed: 258,
      pythonTestsFailed: 0,
    },
    current: {
      nodeTestsPassed: args['node-passed'] ? Number(args['node-passed']) : null,
      nodeTestsFailed: args['node-failed'] ? Number(args['node-failed']) : null,
      nodeTestsSkipped: args['node-skipped'] ? Number(args['node-skipped']) : null,
      pythonTestsPassed: args['python-passed'] ? Number(args['python-passed']) : null,
      pythonTestsFailed: args['python-failed'] ? Number(args['python-failed']) : null,
      simulationsExecuted: args['simulations-passed'] ? Number(args['simulations-passed']) : null,
      oxlintClean: args['lint-ok'] ? args['lint-ok'] === 'true' : null,
      ruffClean: args['ruff-ok'] ? args['ruff-ok'] === 'true' : null,
      buildClean: args['build-ok'] ? args['build-ok'] === 'true' : null,
    },
    catalogSummary: summary,
    registeredToolsCount: registeredTools.length,
    homeAssistant: {
      configured: haDiag.configured,
      reachable: haDiag.reachable,
      code: haDiag.code,
      supportedDomainsCount: haDiag.supportedDomainsCount,
      futureProtocolsCount: haDiag.futureProtocols.length,
    },
    hostResourcesSnapshot: {
      platform: os.platform(),
      cpus: os.cpus().length,
      totalMemoryMB: Math.round(os.totalmem() / (1024 * 1024)),
      freeMemoryMB: Math.round(os.freemem() / (1024 * 1024)),
    },
  }
  await fs.writeFile(
    path.join(docsValDir, 'JARVIS_4.0_CYCLE3_TEST_RESULTS.json'),
    JSON.stringify(testResults, null, 2),
    'utf8',
  )

  // 7. docs/validation/JARVIS_4.0_CYCLE3_REPORT.md
  const reportLines = [
    '# JARVIS 4.0 — Relatório Técnico do Ciclo 3',
    '',
    `Data de geração: \`${generatedAt}\``,
    '',
    '## 1. Resumo Executivo',
    '',
    `- **Catálogo Central:** ${summary.total}/400 capacidades registradas individualmente em 20 módulos.`,
    `- **Capacidades Executáveis Agora:** ${summary.executableNowCount}/400 (${pct(summary.executableNowCount, 400)}).`,
    `- **Distribuição por Status:** TESTED=${summary.byStatus.TESTED || 0} (${pct(summary.byStatus.TESTED || 0, 400)}), IMPLEMENTED=${summary.byStatus.IMPLEMENTED || 0} (${pct(summary.byStatus.IMPLEMENTED || 0, 400)}), PARTIAL=${summary.byStatus.PARTIAL || 0} (${pct(summary.byStatus.PARTIAL || 0, 400)}), PLANNED=${summary.byStatus.PLANNED || 0} (${pct(summary.byStatus.PLANNED || 0, 400)}), BLOCKED=${summary.byStatus.BLOCKED || 0} (${pct(summary.byStatus.BLOCKED || 0, 400)}), FAILED=${summary.byStatus.FAILED || 0}.`,
    `- **Ferramentas Registradas no Cérebro:** ${registeredTools.length} ferramentas ativas.`,
    `- **Home Assistant (17 domínios):** Adaptador modular REST + WebSocket + cache TTL + sync \`LocalDeviceRegistry\` + política R0–R3 implementado. Status real no host: \`${haDiag.code}\` (nenhuma ação residencial real executada em testes).`,
    '',
    '## 2. Comparação com Baseline Anterior',
    '',
    '| Métrica | Baseline (Pré-Ciclo 3) | Atual (Ciclo 3) |',
    '|---|---:|---:|',
    `| Testes Node.js aprovados | 1001 (0 falhas, 3 skip WSL) | ${testResults.current.nodeTestsPassed ?? 'pendente'} (${testResults.current.nodeTestsFailed ?? '—'} falhas, ${testResults.current.nodeTestsSkipped ?? '—'} skip) |`,
    `| Testes Python aprovados | 258 (0 falhas) | ${testResults.current.pythonTestsPassed ?? 'pendente'} (${testResults.current.pythonTestsFailed ?? '—'} falhas) |`,
    `| Simulações comportamentais | 0 | ${testResults.current.simulationsExecuted ?? 'pendente'} |`,
    `| Oxlint | 0 erros / 0 avisos | ${testResults.current.oxlintClean === null ? 'pendente' : testResults.current.oxlintClean ? 'limpo' : 'falhas'} |`,
    `| Ruff | limpo | ${testResults.current.ruffClean === null ? 'pendente' : testResults.current.ruffClean ? 'limpo' : 'falhas'} |`,
    `| Build produção Vite | limpo | ${testResults.current.buildClean === null ? 'pendente' : testResults.current.buildClean ? 'limpo' : 'falhas'} |`,
    '',
    '## 3. Cobertura por Módulo (20 Módulos)',
    '',
    '| # | Módulo | Total | Executáveis | TESTED | IMPLEMENTED | PARTIAL | PLANNED | BLOCKED |',
    '|---:|---|---:|---:|---:|---:|---:|---:|---:|',
    ...summary.modules.map((m) =>
      `| ${m.moduleId} | ${m.name} | ${m.total} | ${m.executableNow} | ${m.tested} | ${m.implemented} | ${m.partial} | ${m.planned} | ${m.blocked} |`
    ),
    '',
    '## 4. Transparência e Limitações Reais',
    '',
    '- O projeto **não** declara 100% de conclusão funcional das 400 capacidades: capacidades sem implementação real permanecem explicitamente marcadas como `PLANNED` ou `BLOCKED`.',
    '- Home Assistant requer configuração do token de acesso de longa duração no Windows Credential Manager para sair do estado `CREDENTIAL_MISSING`.',
    '- Protocolos IoT futuros (Zigbee, Z-Wave, Matter, MQTT, ESPHome, Shelly, Tuya, câmeras IP, sensores de presença e medidores de energia) estão registrados de forma extensível com `configured: false`.',
    '- OpenAI e serviços pagos permanecem desativados (`FREE_ONLY_MODE=true`).',
    '',
  ]
  await fs.writeFile(path.join(docsValDir, 'JARVIS_4.0_CYCLE3_REPORT.md'), reportLines.join('\n'), 'utf8')

  console.log(JSON.stringify({
    ok: true,
    totalCapabilities: summary.total,
    executableNowCount: summary.executableNowCount,
    registeredToolsCount: registeredTools.length,
    byStatus: summary.byStatus,
    homeAssistantCode: haDiag.code,
  }, null, 2))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
