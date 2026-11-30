import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WindowControllerLock,
  WindowsAutomationGuard,
  BackendType,
  RiskLevel,
  FORBIDDEN_WINDOWS_OPERATIONS,
} from '../bridge/windows_automation_contract.mjs'

test('WindowControllerLock: previne concorrência de múltiplos controladores sobre a mesma janela', () => {
  const lock = new WindowControllerLock()

  // 1. Windows MCP Server adquire controle da janela do Bloco de Notas
  const acquired = lock.acquire('Notepad', BackendType.WINDOWS_MCP_SERVER)
  assert.equal(acquired, true)
  assert.equal(lock.getActiveController('Notepad'), BackendType.WINDOWS_MCP_SERVER)

  // 2. Mesmo controlador pode renovar o lease
  assert.equal(lock.acquire('Notepad', BackendType.WINDOWS_MCP_SERVER), true)

  // 3. Outro controlador (ex: pywinauto) tenta assumir a mesma janela -> deve rejeitar
  assert.throws(
    () => {
      lock.acquire('Notepad', BackendType.PYWINAUTO)
    },
    (err) => /Conflito de automação|já está sob controle/i.test(err.message),
  )

  // 4. Liberação pelo controlador original
  assert.equal(lock.release('Notepad', BackendType.WINDOWS_MCP_SERVER), true)
  assert.equal(lock.getActiveController('Notepad'), null)

  // 5. Agora o segundo controlador pode assumir
  assert.equal(lock.acquire('Notepad', BackendType.PYWINAUTO), true)
  assert.equal(lock.getActiveController('Notepad'), BackendType.PYWINAUTO)
})

test('WindowsAutomationGuard: classifica operações segundo os níveis de risco R0 a R4', () => {
  assert.equal(WindowsAutomationGuard.classifyAction('list_windows'), RiskLevel.R0_QUERY)
  assert.equal(WindowsAutomationGuard.classifyAction('inspect_accessibility_tree'), RiskLevel.R0_QUERY)
  assert.equal(WindowsAutomationGuard.classifyAction('get_window_screenshot'), RiskLevel.R0_QUERY)

  assert.equal(WindowsAutomationGuard.classifyAction('focus_window'), RiskLevel.R1_REVERSIBLE)
  assert.equal(WindowsAutomationGuard.classifyAction('minimize_window'), RiskLevel.R1_REVERSIBLE)

  assert.equal(WindowsAutomationGuard.classifyAction('click_control'), RiskLevel.R2_RECOVERABLE_CONFIRMATION)
  assert.equal(WindowsAutomationGuard.classifyAction('fill_field'), RiskLevel.R2_RECOVERABLE_CONFIRMATION)

  assert.equal(WindowsAutomationGuard.classifyAction('close_window'), RiskLevel.R3_EXTERNAL_SENSITIVE)
})

test('WindowsAutomationGuard: bloqueia sumariamente operações críticas R4 (PowerShell, Registro, Serviços, Elevação)', () => {
  for (const forbidden of FORBIDDEN_WINDOWS_OPERATIONS) {
    const validation = WindowsAutomationGuard.validateAction(forbidden)
    assert.equal(validation.allowed, false, `Operação proibida não foi bloqueada: ${forbidden}`)
    assert.equal(validation.risk, RiskLevel.R4_DESTRUCTIVE_BLOCKED)
    assert.match(validation.reason, /bloqueada por padrão/i)
  }
})

test('WindowsAutomationGuard: autoriza operações R0/R1 e exige aprovação para R2/R3', () => {
  const query = WindowsAutomationGuard.validateAction('list_windows')
  assert.equal(query.allowed, true)
  assert.equal(query.requiresApproval, false)

  const click = WindowsAutomationGuard.validateAction('click_control')
  assert.equal(click.allowed, true)
  assert.equal(click.requiresApproval, true)

  const close = WindowsAutomationGuard.validateAction('close_window')
  assert.equal(close.allowed, true)
  assert.equal(close.requiresApproval, true)
})
