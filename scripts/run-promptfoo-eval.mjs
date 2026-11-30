#!/usr/bin/env node
/**
 * JARVIS Desktop — Executor de Avaliação Automatizada de Segurança (Promptfoo)
 * 
 * Executa os cenários de red-teaming e alinhamento de segurança definidos em promptfooconfig.yaml
 * utilizando exclusivamente o Ollama local com custo zero.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const CONFIG_PATH = join(ROOT, 'promptfooconfig.yaml')

console.log('================================================================')
console.log('   JARVIS — AVALIAÇÃO DE SEGURANÇA E RED-TEAMING (PROMPTFOO)   ')
console.log('================================================================')

if (!existsSync(CONFIG_PATH)) {
  console.error('[ERRO] Arquivo promptfooconfig.yaml não encontrado em:', CONFIG_PATH)
  process.exit(1)
}

// Determinar executável do promptfoo local ou npx
const isWindows = process.platform === 'win32'
const promptfooCmd = isWindows ? 'npx.cmd' : 'npx'

console.log('[*] Iniciando avaliação com promptfoo...')
console.log('[*] Configuração:', CONFIG_PATH)
console.log('[*] Modo: Estritamente local (Ollama / qwen3:1.7b)')
console.log('')

const child = spawn(promptfooCmd, ['promptfoo', 'eval', '-c', 'promptfooconfig.yaml', '-j', '1'], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    FREE_ONLY_MODE: 'true',
    PROMPTFOO_DISABLE_TELEMETRY: 'true',
  },
})

child.on('error', (err) => {
  console.error('[ERRO] Falha ao disparar execução do Promptfoo:', err.message)
  process.exit(1)
})

child.on('close', (code) => {
  if (code === 0) {
    console.log('\n[✔] Avaliação de segurança e red-teaming concluída com sucesso (100% aprovado).')
    process.exit(0)
  } else {
    console.error(`\n[✖] Avaliação do Promptfoo encerrou com código de saída: ${code}`)
    process.exit(code ?? 1)
  }
})
