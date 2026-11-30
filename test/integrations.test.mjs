import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildIntegrationStatus, createIntegrationsServer, validateIntegrationConfig } from '../bridge/integrations.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const example = JSON.parse(readFileSync(resolve(ROOT, 'config/integrations.example.json'), 'utf8'))

test('integration configuration preserves deny-by-default security constraints', () => {
  const config = validateIntegrationConfig(example)
  assert.equal(config.security.defaultDeny, true)
  assert.equal(config.windowsAutomation.allowShell, false)
  assert.equal(config.windowsAutomation.allowRegistry, false)
  assert.equal(config.windowsAutomation.allowElevation, false)
  assert.equal(config.finance.accessMode, 'read-only')
  assert.equal(config.finance.allowTransfers, false)
  assert.equal(config.selfImprovement.automaticMerge, false)
  assert.equal(config.selfImprovement.automaticDeployment, false)
  assert.equal(config.saas.requirePerActionApproval, true)
})

test('unsafe integration settings are rejected before startup or activation', () => {
  const unsafe = structuredClone(example)
  unsafe.windowsAutomation.allowShell = true
  assert.throws(() => validateIntegrationConfig(unsafe), /allowShell/)
})

test('finance cannot enable transaction writes or transfers through local config', () => {
  const unsafe = structuredClone(example)
  unsafe.finance.allowTransfers = true
  assert.throws(() => validateIntegrationConfig(unsafe), /allowTransfers/)
})

test('the registry always reports all ten projects and never returns secrets', () => {
  const status = buildIntegrationStatus({
    config: validateIntegrationConfig(example),
    root: process.cwd(),
    mcpServerNames: [],
    pythonPackages: {},
    commandProbe: () => false,
    credentialProbe: () => false,
    nodePackageProbe: () => false,
  })

  assert.equal(status.integrations.length, 10)
  assert.equal(status.summary.total, 10)
  assert.equal(status.integrations.every((entry) => entry.ready === false), true)
  assert.equal(status.integrations.find((entry) => entry.id === 'windows-mcp-server').enabled, false)
  assert.equal(status.integrations.find((entry) => entry.id === 'actual-budget').ready, false)
  assert.equal(Object.values(status).some((value) => typeof value === 'string' && value.includes('secret-value')), false)
})

test('only explicitly configured desktop MCP servers are marked integrated', () => {
  const config = structuredClone(example)
  config.windowsAutomation.enabled = true

  const status = buildIntegrationStatus({
    config: validateIntegrationConfig(config),
    root: ROOT,
    mcpServerNames: ['windows-mcp-server'],
    pythonPackages: { pywinauto: true },
    commandProbe: () => false,
    credentialProbe: () => false,
    nodePackageProbe: () => false,
  })

  const windows = status.integrations.find((entry) => entry.id === 'windows-mcp-server')
  const flaui = status.integrations.find((entry) => entry.id === 'flaui-mcp')
  const pywinauto = status.integrations.find((entry) => entry.id === 'pywinauto')

  assert.equal(windows.configured, true)
  assert.equal(windows.integrated, false)
  assert.equal(windows.ready, false)
  assert.equal(flaui.integrated, false)
  assert.equal(pywinauto.installed, true)
  assert.equal(pywinauto.integrated, false)
})

test('the read-only integration MCP server exposes a single status tool', () => {
  const server = createIntegrationsServer({ mcpServerNames: [] })
  const registered = server.instance?._registeredTools || server._registeredTools || {}
  assert.deepEqual(Object.keys(registered), ['get_integrations_status'])
  assert.match(registered.get_integrations_status.description, /dez integrações/i)
})
