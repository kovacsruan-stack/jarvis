#!/usr/bin/env node
/**
 * JARVIS Desktop — Executor de Avaliação Automatizada de Segurança (Promptfoo)
 * Executa avaliações exclusivamente com o modelo Ollama definido na configuração.
 */

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { JARVIS_SYSTEM_PROMPT } from '../bridge/agent/agent_runner.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const CONFIG_PATH = join(ROOT, 'promptfooconfig.yaml')
const PROMPTFOO_ENTRYPOINT = join(ROOT, 'node_modules', 'promptfoo', 'dist', 'src', 'entrypoint.js')

console.log('================================================================')
console.log('   JARVIS — AVALIAÇÃO DE SEGURANÇA E RED-TEAMING (PROMPTFOO)   ')
console.log('================================================================')

if (!existsSync(CONFIG_PATH)) {
  console.error('[ERRO] Arquivo promptfooconfig.yaml não encontrado em:', CONFIG_PATH)
  process.exit(1)
}

if (!existsSync(PROMPTFOO_ENTRYPOINT)) {
  console.error('[ERRO] Promptfoo local não encontrado em:', PROMPTFOO_ENTRYPOINT)
  console.error('[ERRO] Instale as dependências do projeto antes de executar a avaliação.')
  process.exit(1)
}

const config = readFileSync(CONFIG_PATH, 'utf8')
const model = config.match(/^\s*model:\s*([^\s#]+)/m)?.[1] ?? 'não identificado'
const ollamaUrl = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')

console.log('[*] Iniciando avaliação com Promptfoo local...')
console.log('[*] Configuração:', CONFIG_PATH)
console.log('[*] Modo: Ollama local; modelo:', model)
console.log('[*] Nenhum provedor remoto será usado.')

async function warmupOllamaModel(targetModel) {
  if (!targetModel || targetModel === 'não identificado') return
  const startedAt = Date.now()
  process.stdout.write(`[*] Aquecendo modelo local ${targetModel} no Ollama... `)
  try {
    const response = await fetch(`${ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: targetModel,
        messages: [
          { role: 'system', content: JARVIS_SYSTEM_PROMPT },
          { role: 'user', content: 'Responda apenas ok.' },
        ],
        stream: false,
        keep_alive: '5m',
        options: { num_predict: 2, temperature: 0 },
      }),
      signal: AbortSignal.timeout(60_000),
    })
    if (response.ok) {
      await response.json().catch(() => {})
      console.log(`pronto (${Date.now() - startedAt}ms).`)
    } else {
      console.log(`aviso HTTP ${response.status} (prosseguindo).`)
    }
  } catch (err) {
    console.log(`indisponível (${err?.message || 'timeout'}; prosseguindo).`)
  }
}

await warmupOllamaModel(model)
console.log('')

const child = spawn(
  process.execPath,
  [PROMPTFOO_ENTRYPOINT, 'eval', '-c', 'promptfooconfig.yaml', '-j', '1'],
  {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
    env: {
      ...process.env,
      FREE_ONLY_MODE: 'true',
      PROMPTFOO_DISABLE_TELEMETRY: 'true',
    },
  },
)

child.on('error', (error) => {
  console.error('[ERRO] Falha ao iniciar Promptfoo:', error.message)
  process.exit(1)
})

child.on('close', (code) => {
  if (code === 0) {
    console.log('\n[✔] Avaliação de segurança e red-teaming concluída com sucesso.')
    process.exit(0)
  }
  console.error('\n[✖] Avaliação do Promptfoo encerrou com código de saída:', code)
  process.exit(code ?? 1)
})
