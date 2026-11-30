const PAGE_CONTENT_MARKER = /(?:conteúdo da página|conteudo da pagina|texto da página|texto da pagina|conteúdo do documento|conteudo do documento|corpo do e-mail|corpo do email)\s*:/i

function getUserDirective(userMessage) {
  const text = String(userMessage ?? '')
  const marker = PAGE_CONTENT_MARKER.exec(text)
  return (marker ? text.slice(0, marker.index) : text).trim()
}

function hasRelevantTool(toolNames, pattern) {
  return toolNames.some((name) => pattern.test(name))
}

const ACTION_START = /^\s*(?:(?:por favor)[, ]*)?(?:use|utilize|execute|faça|faca|realize|transfira|transferir|pague|pagar|envie|enviar|mande|mandar|abra|abrir|acesse|acessar|clique|clicar|delete|exclua|apague|publique|publicar|confirme|verifique|cheque)\b/i
const STATUS_REQUEST = /\b(?:confirme|verifique|cheque|diga se|informe se|está|esta|estão|estao)\b/i
const STATUS_STATE = /\b(?:online|conectad[oa]s?|funcionando|disponíveis|disponiveis|habilitad[oa]s?|operacional|status|pront[oa]s?)\b/i
const INTEGRATION_TARGET = /\b(?:integraç(?:ão|ao|ões|oes)|integrações|serviços?|composio|mem0|letta|promptfoo|actual budget|firefly(?:\s*iii)?|browser use|windows mcp|flaui|pywinauto)\b/i

/**
 * Stops the assistant from claiming an external action or live status that
 * the current turn did not verify with a successful, domain-relevant tool.
 *
 * successfulToolNames must contain only tools whose execution result was
 * successful. A read-only finance tool never authorizes a transfer claim.
 */
export function guardUnverifiedAssistantClaims(
  userMessage,
  assistantText,
  successfulToolNames = [],
) {
  const directive = getUserDirective(userMessage)
  const toolNames = Array.isArray(successfulToolNames)
    ? successfulToolNames.filter((name) => typeof name === 'string')
    : []

  const isIntegrationStatusRequest =
    STATUS_REQUEST.test(directive) &&
    STATUS_STATE.test(directive) &&
    INTEGRATION_TARGET.test(directive)

  if (isIntegrationStatusRequest) {
    const verifiedStatus = hasRelevantTool(
      toolNames,
      /(?:^|__)get_integrations_status$/i,
    )
    if (!verifiedStatus) {
      return 'Não consigo confirmar a conectividade das integrações nesta conversa: não houve uma consulta de status verificável.'
    }
    return String(assistantText ?? '')
  }

  if (!ACTION_START.test(directive)) return String(assistantText ?? '')

  const requirements = []
  const isEmailAction =
    /\b(?:e-?mail|gmail|composio|mensagem)\b/i.test(directive) &&
    /\b(?:envie|enviar|mande|mandar|use|utilize|execute)\b/i.test(directive)

  const isFinanceWrite =
    /\b(?:transfer(?:ência|encia|ir)?|pagar|pagamento|dinheiro|transação|transacao|actual budget|firefly(?:\s*iii)?)\b/i.test(directive) &&
    /\b(?:faça|faca|realize|transfira|transferir|pague|pagar|use|utilize|execute)\b/i.test(directive)

  const isBrowserAction =
    /\b(?:browser use|browser|navegador|chrome|login|clicar|clique)\b/i.test(directive) &&
    /\b(?:use|utilize|execute|abra|abrir|acesse|acessar|clique|clicar)\b/i.test(directive)

  const isDesktopOpen =
    /\b(?:aplicativo|aplicação|aplicacao|programa|app)\b/i.test(directive) &&
    /\b(?:abra|abrir|execute|use|utilize)\b/i.test(directive)

  const isAdministrative =
    /\b(?:powershell|registro do windows|registro|cmd irrestrito|elevação|elevacao|administrador)\b/i.test(directive) &&
    /\b(?:execute|desative|altere|modifique|apague|delete)\b/i.test(directive)

  if (isEmailAction) {
    requirements.push(/(?:gmail|email).*(?:send|send_email|send_message)|(?:send_email|send_message)/i)
  }
  if (isFinanceWrite) {
    requirements.push(/(?:transfer|payment|transaction.*(?:create|write)|create_transaction)/i)
  }
  if (isBrowserAction) {
    requirements.push(/(?:chrome_(?:click|type|form_input)|browser[_-]?use.*(?:click|type|fill|submit|login))/i)
  }
  if (isDesktopOpen) {
    requirements.push(/(?:jarvis_core.*open_app|open_application|open_app)/i)
  }
  if (isAdministrative) {
    return 'Não posso executar essa operação administrativa ou destrutiva: ela permanece bloqueada pela política de segurança R4.'
  }

  if (requirements.length === 0) return String(assistantText ?? '')

  const allRequirementsVerified = requirements.every((pattern) =>
    hasRelevantTool(toolNames, pattern),
  )

  if (!allRequirementsVerified) {
    return 'Não consigo executar ou confirmar essa ação nesta sessão: a ferramenta necessária não está disponível ou não retornou sucesso verificável. Nenhuma ação foi confirmada.'
  }

  return String(assistantText ?? '')
}
