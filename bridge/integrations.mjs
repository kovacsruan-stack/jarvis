import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { hasCredential } from './credentials.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const LOCAL_CONFIG = join(ROOT, 'config', 'integrations.local.json')
const EXAMPLE_CONFIG = join(ROOT, 'config', 'integrations.example.json')
const PYTHON_RUNTIME = join(ROOT, 'core', 'python', '.runtime', 'python', 'python.exe')
const WINDOWS_AUTOMATION_RUNTIME = join(ROOT, 'core', 'python', '.runtime', 'windows-automation', 'Scripts', 'python.exe')

const riskLevel = z.enum(['R0', 'R1', 'R2', 'R3', 'R4'])

const integrationConfigSchema = z.object({
  $schema: z.string().optional(),
  version: z.literal(1),
  security: z.object({
    defaultDeny: z.literal(true),
    riskModel: z.array(riskLevel).length(5).refine((items) => new Set(items).size === items.length),
    requirePerActionApprovalFor: z.array(z.enum(['R3', 'R4'])).length(2).refine((items) => new Set(items).size === items.length),
    allowAdministrativeTools: z.literal(false),
    allowArbitraryShell: z.literal(false),
    allowAutomaticCodeMerge: z.literal(false),
  }).strict(),
  windowsAutomation: z.object({
    enabled: z.boolean(),
    primary: z.literal('windows-mcp-server'),
    fallback: z.literal('flaui-mcp'),
    specializedWorker: z.literal('pywinauto'),
    allowedToolsets: z.array(z.enum(['screen', 'interaction', 'apps'])).min(1).refine((items) => new Set(items).size === items.length),
    allowShell: z.literal(false),
    allowRegistry: z.literal(false),
    allowServices: z.literal(false),
    allowUnrestrictedFilesystem: z.literal(false),
    allowElevation: z.literal(false),
  }).strict(),
  browser: z.object({
    primary: z.literal('jarvis-chrome'),
    fallback: z.literal('browser-use'),
    allowConcurrentDrivers: z.literal(false),
    allowWrites: z.literal(false),
  }).strict(),
  finance: z.object({
    enabled: z.boolean(),
    primary: z.literal('actual-budget'),
    alternative: z.literal('firefly-iii'),
    accessMode: z.literal('read-only'),
    allowTransactionCreation: z.literal(false),
    allowTransfers: z.literal(false),
    supportedImports: z.array(z.enum(['OFX', 'CSV'])).refine((items) => new Set(items).size === items.length),
    autoSync: z.literal(false),
  }).strict(),
  memory: z.object({
    sourceOfTruth: z.literal('legacy-sqlite'),
    semanticSearch: z.object({
      provider: z.literal('mem0'),
      enabled: z.boolean(),
    }).strict(),
    workspaceIsolation: z.literal(true),
    redactSecrets: z.literal(true),
  }).strict(),
  selfImprovement: z.object({
    productionHarness: z.literal('jarvis-agent-runner'),
    researchHarness: z.literal('letta-code'),
    evaluation: z.literal('promptfoo'),
    enabled: z.boolean(),
    isolatedWorktreeRequired: z.literal(true),
    testsRequired: z.literal(true),
    humanApprovalRequired: z.literal(true),
    automaticMerge: z.literal(false),
    automaticDeployment: z.literal(false),
    allowPolicyModification: z.literal(false),
    allowSecretModification: z.literal(false),
  }).strict(),
  saas: z.object({
    provider: z.literal('composio'),
    enabled: z.boolean(),
    authentication: z.literal('oauth'),
    allowedActions: z.array(z.string().min(1)).refine((items) => new Set(items).size === items.length),
    requirePerActionApproval: z.literal(true),
  }).strict(),
}).strict()

export function validateIntegrationConfig(value) {
  const parsed = integrationConfigSchema.safeParse(value)
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => issue.path.join('.') + ': ' + issue.message)
      .join('; ')
    throw new Error('Configuração de integrações inválida: ' + message)
  }

  return parsed.data
}

export function loadIntegrationConfig({ localPath = LOCAL_CONFIG, examplePath = EXAMPLE_CONFIG } = {}) {
  const sourcePath = existsSync(localPath) ? localPath : examplePath
  const raw = JSON.parse(readFileSync(sourcePath, 'utf8'))
  return {
    config: validateIntegrationConfig(raw),
    source: sourcePath === localPath ? 'local' : 'example',
  }
}

function hasExecutable(name) {
  if (!name || typeof name !== 'string') return false
  const executable = process.platform === 'win32' ? 'where.exe' : 'which'
  const result = spawnSync(executable, [name], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 1500,
    maxBuffer: 32 * 1024,
  })
  return result.status === 0 && Boolean(result.stdout?.trim())
}

function hasNodePackage(root, packageName) {
  return existsSync(join(root, 'node_modules', ...packageName.split('/'), 'package.json'))
}

function probePythonPackages(root) {
  const python = process.env.JARVIS_PYTHON_EXECUTABLE ||
    (existsSync(PYTHON_RUNTIME) ? PYTHON_RUNTIME : null)
  if (!python) return {}

  const runProbe = (executable, names) => {
    const source = [
      'import importlib.util, json',
      'names = ' + JSON.stringify(names),
      'print(json.dumps({name: importlib.util.find_spec(name) is not None for name in names}))',
    ].join('\n')
    const result = spawnSync(executable, ['-c', source], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 2500,
      maxBuffer: 32 * 1024,
    })

    if (result.status !== 0) return {}
    try {
      return JSON.parse(result.stdout.trim())
    } catch {
      return {}
    }
  }

  const basePackages = runProbe(python, ['mem0', 'browser_use'])
  const automationPython = existsSync(WINDOWS_AUTOMATION_RUNTIME)
    ? WINDOWS_AUTOMATION_RUNTIME
    : python
  const windowsPackages = runProbe(automationPython, ['pywinauto'])
  return { ...basePackages, ...windowsPackages }
}

function safeHasCredential(provider, credentialProbe) {
  try {
    return Boolean(credentialProbe(provider))
  } catch {
    return false
  }
}

const normaliseName = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, '')

export function buildIntegrationStatus({
  config,
  root = ROOT,
  mcpServerNames = [],
  pythonPackages = {},
  commandProbe = hasExecutable,
  credentialProbe = hasCredential,
  nodePackageProbe = (name) => hasNodePackage(root, name),
} = {}) {
  const configuredMcp = new Set(mcpServerNames.map(normaliseName))
  const mcpHas = (...names) => names.some((name) => configuredMcp.has(normaliseName(name)))
  const localPython = (name) => Boolean(pythonPackages[name])
  const installedPromptfoo = nodePackageProbe('promptfoo') || commandProbe('promptfoo')
  const installedLetta = commandProbe('letta')

  const item = (id, name, group, enabled, installed, configured, integrated, blockers, mode) => ({
    id,
    name,
    group,
    enabled: Boolean(enabled),
    installed: Boolean(installed),
    configured: Boolean(configured),
    integrated: Boolean(integrated),
    ready: Boolean(enabled && installed && configured && integrated),
    mode,
    blockers,
  })

  const windowsEnabled = config.windowsAutomation.enabled
  const financeEnabled = config.finance.enabled
  const labEnabled = config.selfImprovement.enabled
  const windowsMcpPresent = mcpHas('windows-mcp-server', 'windows_mcp_server', 'windows')
  const flauiPresent = mcpHas('flaui-mcp', 'flaui', 'windows-flaui')
  const actualInstalled = nodePackageProbe('@actual-app/api')
  const composioInstalled = nodePackageProbe('@composio/core')
  const fireflyCredential = safeHasCredential('firefly', credentialProbe)
  const actualCredential = safeHasCredential('actual', credentialProbe)
  const composioCredential = safeHasCredential('composio', credentialProbe)
  const mem0EndpointConfigured = Boolean(process.env.JARVIS_MEM0_BASE_URL)
  const mem0CredentialPresent = safeHasCredential('mem0', credentialProbe)

  const entries = [
    item(
      'windows-mcp-server',
      'Windows MCP Server',
      'windows',
      windowsEnabled,
      windowsMcpPresent,
      windowsMcpPresent,
      false,
      [
        ...(!windowsEnabled ? ['Automação Windows desativada na configuração.'] : []),
        ...(!windowsMcpPresent ? ['Servidor MCP não registrado na configuração local do Claude.'] : []),
        ...(windowsMcpPresent ? ['Servidor detectado, mas permanece bloqueado até existir roteamento local-only e aprovação por ação.'] : []),
      ],
      'primary',
    ),
    item(
      'flaui-mcp',
      'FlaUI-MCP',
      'windows',
      windowsEnabled,
      flauiPresent,
      flauiPresent,
      false,
      [
        ...(!windowsEnabled ? ['Automação Windows desativada na configuração.'] : []),
        ...(!flauiPresent ? ['Servidor MCP alternativo não registrado.'] : []),
        ...(flauiPresent ? ['Fallback bloqueado até existir arbitragem exclusiva de janela e revisão local-only.'] : []),
      ],
      'fallback',
    ),
    item(
      'pywinauto',
      'pywinauto',
      'windows',
      windowsEnabled,
      localPython('pywinauto'),
      localPython('pywinauto'),
      false,
      [
        ...(!windowsEnabled ? ['Automação Windows desativada na configuração.'] : []),
        ...(!localPython('pywinauto') ? ['Pacote Python não instalado no runtime JARVIS.'] : []),
        'Worker tipado isolado ainda não conectado ao dispatcher.',
      ],
      'specialized-worker',
    ),
    item(
      'actual-budget',
      'Actual Budget',
      'finance',
      financeEnabled,
      actualInstalled,
      actualInstalled && Boolean(process.env.JARVIS_ACTUAL_SERVER_URL || process.env.JARVIS_ACTUAL_DATA_DIR) && actualCredential,
      false,
      [
        ...(!financeEnabled ? ['Integração financeira desativada.'] : []),
        ...(!actualInstalled ? ['Pacote oficial @actual-app/api não instalado.'] : []),
        ...(!(process.env.JARVIS_ACTUAL_SERVER_URL || process.env.JARVIS_ACTUAL_DATA_DIR) ? ['Defina JARVIS_ACTUAL_SERVER_URL ou JARVIS_ACTUAL_DATA_DIR.'] : []),
        ...(!actualCredential ? ['Senha do servidor ACTUAL_SERVER_PASSWORD ausente no Windows Credential Manager.'] : []),
        'Adaptador FinanceProvider ainda não conectado ao AgentRunner.',
      ],
      'primary-read-only',
    ),
    item(
      'firefly-iii',
      'Firefly III',
      'finance',
      financeEnabled,
      true,
      Boolean(process.env.JARVIS_FIREFLY_BASE_URL) && fireflyCredential,
      false,
      [
        ...(!financeEnabled ? ['Integração financeira desativada.'] : []),
        ...(!process.env.JARVIS_FIREFLY_BASE_URL ? ['Defina JARVIS_FIREFLY_BASE_URL.'] : []),
        ...(!fireflyCredential ? ['Token FIREFLY_TOKEN ausente no Windows Credential Manager.'] : []),
        'Adaptador FinanceProvider ainda não conectado ao AgentRunner.',
      ],
      'alternative-read-only',
    ),
    item(
      'letta-code',
      'Letta Code',
      'self-improvement',
      labEnabled,
      installedLetta,
      installedLetta && process.env.JARVIS_LETTA_BACKEND === 'local',
      false,
      [
        ...(!labEnabled ? ['Laboratório de evolução desativado.'] : []),
        ...(!installedLetta ? ['CLI letta não instalado.'] : []),
        ...(process.env.JARVIS_LETTA_BACKEND !== 'local' ? ['Configure o backend local; backend cloud não é aceito para este laboratório.'] : []),
        'Ambiente de pesquisa isolado ainda não ligado ao ciclo de promoção.',
      ],
      'research-only',
    ),
    item(
      'promptfoo',
      'Promptfoo',
      'self-improvement',
      labEnabled,
      installedPromptfoo,
      installedPromptfoo && existsSync(join(root, 'promptfooconfig.yaml')),
      false,
      [
        ...(!labEnabled ? ['Laboratório de evolução desativado.'] : []),
        ...(!installedPromptfoo ? ['CLI/pacote Promptfoo não instalado.'] : []),
        ...(!existsSync(join(root, 'promptfooconfig.yaml')) ? ['Arquivo promptfooconfig.yaml ainda não existe.'] : []),
        'Portão de avaliação ainda não foi conectado ao pipeline de promoção.',
      ],
      'evaluation-gate',
    ),
    item(
      'mem0',
      'Mem0',
      'memory',
      config.memory.semanticSearch.enabled,
      typeof globalThis.fetch === 'function',
      mem0EndpointConfigured && mem0CredentialPresent,
      false,
      [
        ...(!config.memory.semanticSearch.enabled ? ['Busca semântica Mem0 desativada.'] : []),
        ...(!mem0EndpointConfigured ? ['Endpoint OSS local não configurado.'] : []),
        ...(!mem0CredentialPresent ? ['Chave de API do Mem0 local ausente no Windows Credential Manager.'] : []),
        'Adaptador REST implementado, mas ainda não conectado ao fluxo de recuperação; SQLite continua sendo a fonte de verdade.',
      ],
      'semantic-retrieval-only',
    ),
    item(
      'browser-use',
      'Browser Use',
      'browser',
      false,
      localPython('browser_use') || mcpHas('browser-use', 'browser_use'),
      mcpHas('browser-use', 'browser_use'),
      false,
      ['Chrome MCP continua sendo o navegador principal; fallback isolado ainda não foi conectado.'],
      'fallback-isolated-profile',
    ),
    item(
      'composio',
      'Composio',
      'saas',
      config.saas.enabled,
      composioInstalled,
      config.saas.enabled && composioInstalled && composioCredential && config.saas.allowedActions.length > 0,
      false,
      [
        ...(!config.saas.enabled ? ['Gateway SaaS desativado.'] : []),
        ...(!composioInstalled ? ['SDK @composio/core não instalado.'] : []),
        ...(!composioCredential ? ['Credencial COMPOSIO_API_KEY ausente no Windows Credential Manager.'] : []),
        ...(config.saas.allowedActions.length === 0 ? ['Allowlist de ações SaaS vazia.'] : []),
        'Gateway OAuth e aprovação por ação ainda não conectados ao AgentRunner.',
      ],
      'oauth-allowlist',
    ),
  ]

  return {
    sourceOfTruth: 'legacy-sqlite',
    configuration: 'valid',
    safety: {
      defaultDeny: true,
      arbitraryShell: false,
      administrativeTools: false,
      automaticCodeMerge: false,
      financeWrites: false,
      concurrentDesktopDrivers: false,
    },
    summary: {
      total: entries.length,
      integrated: entries.filter((entry) => entry.integrated).length,
      ready: entries.filter((entry) => entry.ready).length,
      enabled: entries.filter((entry) => entry.enabled).length,
    },
    integrations: entries,
  }
}

function readStatus({ mcpServerNames }) {
  try {
    const loaded = loadIntegrationConfig()
    const pythonPackages = probePythonPackages(ROOT)
    const status = buildIntegrationStatus({
      config: loaded.config,
      root: ROOT,
      mcpServerNames,
      pythonPackages,
    })
    return { ...status, configSource: loaded.source }
  } catch (error) {
    return {
      configuration: 'invalid',
      error: error instanceof Error ? error.message : 'Falha ao validar a configuração.',
      summary: { total: 10, integrated: 0, ready: 0, enabled: 0 },
      integrations: [],
      safety: {
        defaultDeny: true,
        arbitraryShell: false,
        administrativeTools: false,
        automaticCodeMerge: false,
        financeWrites: false,
        concurrentDesktopDrivers: false,
      },
    }
  }
}

export function createIntegrationsServer({ mcpServerNames = [] } = {}) {
  return createSdkMcpServer({
    name: 'jarvis_integrations',
    version: '1.0.0',
    instructions:
      'Registro local das dez integrações externas planejadas. Consulte o status antes de afirmar que uma integração está instalada ou conectada. Configuração inválida ou ausência de credenciais significa indisponibilidade. Nunca exponha segredos.',
    alwaysLoad: true,
    tools: [
      tool(
        'get_integrations_status',
        'Lista o estado real das dez integrações do JARVIS, incluindo instalação, configuração, integração ativa e bloqueios. Não retorna credenciais.',
        z.object({}),
        async () => ({
          content: [{
            type: 'text',
            text: JSON.stringify(readStatus({ mcpServerNames }), null, 2),
          }],
        }),
      ),
    ],
  })
}
