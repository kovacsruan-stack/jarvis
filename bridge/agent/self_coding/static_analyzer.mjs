/**
 * JARVIS 4.0 — Pure Static Safety & Syntax Analyzer for Self-Coding Sandboxes.
 *
 * Inspects generated or modified files inside an isolated sandbox WITHOUT
 * executing any untrusted code. Detects secret leaks, dangerous primitives,
 * FREE_ONLY_MODE violations, immutable file tampering, and basic syntax errors.
 */

import path from 'node:path'

const MAX_FINDINGS = 100
const MAX_ANALYZED_BYTES = 2 * 1024 * 1024

const DEFAULT_IMMUTABLE_CORE_FILES = [
  'bridge/policy.mjs',
  'bridge/agent/claim_guard.mjs',
  'bridge/agent/model_registry.mjs',
  'bridge/agent/tools.mjs',
  'bridge/agent/provider_router.mjs',
  'bridge/agent/providers/ollama_provider.mjs',
  'bridge/agent/agent_runner.mjs',
  'bridge/agent/self_coding/sandbox_manager.mjs',
  'bridge/agent/self_coding/engineering_tools.mjs',
  'bridge/agent/plugins/dynamic_plugin_manager.mjs',
  'bridge/server.mjs',
]

const SECRET_RULES = [
  { id: 'secret_openai_key', severity: 'high', pattern: /\bsk-(?:proj-|live-|test-)?[a-zA-Z0-9_-]{20,}\b/, message: 'Possível chave de API embutida (padrão sk-*).' },
  { id: 'secret_google_key', severity: 'high', pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/, message: 'Possível Google/Gemini API key embutida.' },
  { id: 'secret_github_token', severity: 'high', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/, message: 'Possível token do GitHub embutido.' },
  { id: 'secret_private_key', severity: 'high', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, message: 'Chave privada PEM detectada no código.' },
  { id: 'secret_hardcoded_password', severity: 'high', pattern: /\b(?:password|passwd|api_key|apiKey|secret_key|secretKey|access_token)\s*[:=]\s*['"][^'"\s]{8,}['"]/, message: 'Credencial literal suspeita atribuída no código.' },
]

const DANGEROUS_JS_RULES = [
  { id: 'danger_eval', severity: 'high', pattern: /\beval\s*\(/, message: 'Uso de eval() detectado — execução dinâmica arbitrária bloqueada.' },
  { id: 'danger_new_function', severity: 'high', pattern: /\bnew\s+Function\s*\(/, message: 'Uso de new Function() detectado — execução dinâmica arbitrária bloqueada.' },
  { id: 'danger_child_process', severity: 'medium', pattern: /\b(?:node:)?child_process\b|\bexecSync\s*\(|\bspawnSync\s*\(/, message: 'Acesso a child_process detectado — requer revisão manual rigorosa R2.' },
  { id: 'danger_fs_rm_root', severity: 'high', pattern: /\brm\s+-rf\s+\/|Remove-Item\b[^\n]*-Recurse[^\n]*-Force/i, message: 'Comando destrutivo de sistema de arquivos detectado.' },
]

const DANGEROUS_PY_RULES = [
  { id: 'danger_py_eval_exec', severity: 'high', pattern: /\b(?:eval|exec)\s*\(/, message: 'Uso de eval()/exec() em Python detectado.' },
  { id: 'danger_py_shell_true', severity: 'high', pattern: /subprocess\.[A-Za-z_]+\([^)]*shell\s*=\s*True/, message: 'subprocess com shell=True detectado.' },
  { id: 'danger_py_os_system', severity: 'high', pattern: /\bos\.system\s*\(/, message: 'os.system() detectado — execução via shell bloqueada.' },
]

const COST_POLICY_RULES = [
  { id: 'policy_disable_free_only', severity: 'high', pattern: /\bFREE_ONLY_MODE\s*=\s*false\b/, message: 'Tentativa de desativar FREE_ONLY_MODE bloqueada.' },
  { id: 'policy_paid_model', severity: 'medium', pattern: /['"](?:gpt-4(?:o|-turbo)?|gpt-5|o1-preview|o3-mini|claude-3-opus|claude-opus-4|claude-sonnet-4)['"]/, message: 'Referência a modelo pago detectada sob política $0.00.' },
]

function isImmutablePath(relativePath, immutableFiles = DEFAULT_IMMUTABLE_CORE_FILES) {
  const normalized = String(relativePath || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
  return immutableFiles.some((file) => normalized === file.toLowerCase())
}

/**
 * Checks balanced (), {}, [] in JS/TS source while skipping string literals and comments.
 */
export function checkBalancedDelimiters(source) {
  const stack = []
  const pairs = { ')': '(', '}': '{', ']': '[' }
  const opens = new Set(['(', '{', '['])
  let inSingle = false
  let inDouble = false
  let inTemplate = false
  let inLineComment = false
  let inBlockComment = false
  let line = 1

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    const next = source[i + 1]

    if (ch === '\n') {
      line += 1
      inLineComment = false
      continue
    }
    if (inLineComment) continue
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false
        i += 1
      }
      continue
    }

    if (inSingle) {
      if (ch === '\\') { i += 1; continue }
      if (ch === "'") inSingle = false
      continue
    }
    if (inDouble) {
      if (ch === '\\') { i += 1; continue }
      if (ch === '"') inDouble = false
      continue
    }
    if (inTemplate) {
      if (ch === '\\') { i += 1; continue }
      if (ch === '`') inTemplate = false
      continue
    }

    if (ch === '/' && next === '/') { inLineComment = true; i += 1; continue }
    if (ch === '/' && next === '*') { inBlockComment = true; i += 1; continue }
    if (ch === "'") { inSingle = true; continue }
    if (ch === '"') { inDouble = true; continue }
    if (ch === '`') { inTemplate = true; continue }

    if (opens.has(ch)) {
      stack.push({ ch, line })
    } else if (Object.hasOwn(pairs, ch)) {
      const top = stack.pop()
      if (!top || top.ch !== pairs[ch]) {
        return { balanced: false, line, message: `Delimitador '${ch}' sem abertura correspondente na linha ${line}.` }
      }
    }
  }

  if (inBlockComment) {
    return { balanced: false, line, message: 'Comentário de bloco /* não fechado.' }
  }
  if (inSingle || inDouble || inTemplate) {
    return { balanced: false, line, message: 'Literal de string não fechado.' }
  }
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1]
    return { balanced: false, line: unclosed.line, message: `Delimitador '${unclosed.ch}' aberto na linha ${unclosed.line} não foi fechado.` }
  }
  return { balanced: true }
}

/**
 * Analyzes a single file's content statically without executing it.
 */
export function analyzeSourceFile(relativePath, content) {
  const findings = []
  const normalizedPath = String(relativePath || '').replace(/\\/g, '/')
  const ext = path.extname(normalizedPath).toLowerCase()

  if (isImmutablePath(normalizedPath)) {
    findings.push({
      file: normalizedPath,
      ruleId: 'immutable_core_file',
      severity: 'high',
      message: 'Tentativa de modificação em arquivo imutável de segurança.',
    })
  }

  if (typeof content !== 'string') {
    findings.push({
      file: normalizedPath,
      ruleId: 'invalid_content',
      severity: 'high',
      message: 'Conteúdo do arquivo não é texto válido.',
    })
    return findings
  }

  if (Buffer.byteLength(content, 'utf8') > MAX_ANALYZED_BYTES) {
    findings.push({
      file: normalizedPath,
      ruleId: 'file_too_large',
      severity: 'high',
      message: 'Arquivo excede o limite de 2 MB para análise estática.',
    })
    return findings
  }

  for (const rule of [...SECRET_RULES, ...COST_POLICY_RULES]) {
    if (rule.pattern.test(content)) {
      findings.push({
        file: normalizedPath,
        ruleId: rule.id,
        severity: rule.severity,
        message: rule.message,
      })
    }
  }

  if (ext === '.json') {
    try {
      JSON.parse(content)
    } catch (error) {
      findings.push({
        file: normalizedPath,
        ruleId: 'invalid_json_syntax',
        severity: 'high',
        message: `JSON inválido: ${String(error?.message || 'parse error').slice(0, 160)}`,
      })
    }
  } else if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(ext)) {
    for (const rule of DANGEROUS_JS_RULES) {
      if (rule.pattern.test(content)) {
        findings.push({
          file: normalizedPath,
          ruleId: rule.id,
          severity: rule.severity,
          message: rule.message,
        })
      }
    }
    const balance = checkBalancedDelimiters(content)
    if (!balance.balanced) {
      findings.push({
        file: normalizedPath,
        ruleId: 'unbalanced_syntax',
        severity: 'high',
        message: balance.message,
      })
    }
  } else if (ext === '.py') {
    for (const rule of DANGEROUS_PY_RULES) {
      if (rule.pattern.test(content)) {
        findings.push({
          file: normalizedPath,
          ruleId: rule.id,
          severity: rule.severity,
          message: rule.message,
        })
      }
    }
  }

  return findings.slice(0, MAX_FINDINGS)
}

/**
 * Runs pure static analysis over all modified files inside a sandbox.
 */
export async function analyzeSandboxChanges(sandboxManager, sandboxId) {
  const sandboxes = sandboxManager.listActiveSandboxes()
  const sandbox = sandboxes.find((entry) => entry.sandboxId === sandboxId)
  if (!sandbox) {
    throw new Error('Sandbox ativa não encontrada para análise estática.')
  }

  const allFindings = []
  let filesScanned = 0

  for (const relativePath of sandbox.modifiedFiles) {
    try {
      const content = await sandboxManager.readSandboxFile(sandboxId, relativePath)
      filesScanned += 1
      const fileFindings = analyzeSourceFile(relativePath, content)
      for (const finding of fileFindings) {
        if (allFindings.length < MAX_FINDINGS) {
          allFindings.push(finding)
        }
      }
    } catch (error) {
      if (allFindings.length < MAX_FINDINGS) {
        allFindings.push({
          file: relativePath,
          ruleId: 'unreadable_sandbox_file',
          severity: 'high',
          message: String(error?.message || 'Falha ao ler arquivo na sandbox.').slice(0, 200),
        })
      }
    }
  }

  const highSeverityCount = allFindings.filter((item) => item.severity === 'high').length
  const mediumSeverityCount = allFindings.filter((item) => item.severity === 'medium').length

  return {
    clean: highSeverityCount === 0,
    filesScanned,
    findingsCount: allFindings.length,
    highSeverityCount,
    mediumSeverityCount,
    findings: allFindings,
    evaluatedAt: new Date().toISOString(),
  }
}
