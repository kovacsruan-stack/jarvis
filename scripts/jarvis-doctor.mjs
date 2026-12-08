/**
 * JARVIS 4.0 — Unified Environment & Health Diagnostic CLI (`npm run doctor`).
 *
 * Adapted from open-jarvis/OpenJarvis (`src/openjarvis/cli/doctor_cmd.py`).
 * Performs strictly read-only checks across Node, Python, Electron preload,
 * local voice models (Whisper/Vosk/OpenWakeWord/Piper), WASAPI audio, Bridge,
 * Ollama, and Home Assistant credential presence (without exposing any secret).
 */

import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { getStoredCredentials } from '../bridge/credentials.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function checkPort(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port })
    let done = false
    const finish = (ok) => {
      if (done) return
      done = true
      sock.destroy()
      resolve(ok)
    }
    sock.setTimeout(timeoutMs)
    sock.once('connect', () => finish(true))
    sock.once('timeout', () => finish(false))
    sock.once('error', () => finish(false))
  })
}

async function main() {
  const checks = []
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: String(detail || '') })

  // 1. Node.js
  add('Node.js Runtime', Number(process.versions.node.split('.')[0]) >= 20, `v${process.versions.node}`)

  // 2. Electron sandbox preload CJS
  const preloadCjs = path.join(projectRoot, 'desktop', 'preload.cjs')
  const hasPreloadCjs = fs.existsSync(preloadCjs)
  add('Electron Sandbox Preload (preload.cjs)', hasPreloadCjs, hasPreloadCjs ? 'desktop/preload.cjs presente (CommonJS compatível com sandbox: true)' : 'AUSENTE')

  // 3. Bundled Python + WASAPI microphone check
  const pyExe = path.join(projectRoot, 'core', 'python', '.runtime', 'python', 'python.exe')
  if (fs.existsSync(pyExe)) {
    try {
      const pyOut = execFileSync(
        pyExe,
        [
          '-c',
          "import sys; sys.path.insert(0, 'desktop'); from audio_devices import select_best_input_device; d = select_best_input_device(); print(f'{d.name} | {d.hostapi_name} | {d.sample_rate}Hz')",
        ],
        { cwd: projectRoot, encoding: 'utf8', timeout: 6000, windowsHide: true },
      ).trim()
      add('Python Runtime + Microfone Padrão', !pyOut.includes('indisponível'), pyOut)
    } catch (err) {
      add('Python Runtime + Microfone Padrão', false, err.message)
    }
  } else {
    add('Python Runtime + Microfone Padrão', false, 'core/python/.runtime/python/python.exe não encontrado')
  }

  // 4. Local Voice Models (Faster-Whisper, Vosk, Piper)
  const voiceCfgPath = path.join(projectRoot, 'desktop', 'voice_config.json')
  try {
    const voiceCfg = JSON.parse(fs.readFileSync(voiceCfgPath, 'utf8'))
    const whisperDir = path.resolve(projectRoot, voiceCfg?.engine?.whisper_model_path || 'models/whisper-small')
    const voskDir = path.resolve(projectRoot, voiceCfg?.engine?.vosk_model_path || 'models/vosk-model-small-pt-0.3')
    const piperFile = path.join(projectRoot, 'models', 'tts', 'piper', 'pt_BR-faber-medium.onnx')
    add('Modelo ASR Faster-Whisper', fs.existsSync(whisperDir), path.relative(projectRoot, whisperDir))
    add('Modelo Wake Word Vosk PT', fs.existsSync(voskDir), path.relative(projectRoot, voskDir))
    add('Modelo TTS Piper PT-BR', fs.existsSync(piperFile), path.relative(projectRoot, piperFile))
  } catch (err) {
    add('Configuração de Voz (voice_config.json)', false, err.message)
  }

  // 5. Local Services Ports (Bridge 8787, Piper 8791, Ollama 11434)
  const [bridgeUp, piperUp, ollamaUp] = await Promise.all([
    checkPort('127.0.0.1', 8787),
    checkPort('127.0.0.1', 8791),
    checkPort('127.0.0.1', 11434),
  ])
  add('Serviço Bridge (127.0.0.1:8787)', bridgeUp, bridgeUp ? 'Ativo' : 'Parado (inicia com npm run desktop)')
  add('Servidor Piper TTS (127.0.0.1:8791)', piperUp, piperUp ? 'Ativo' : 'Parado (inicia com npm run desktop)')
  add('Motor Local Ollama (127.0.0.1:11434)', ollamaUp, ollamaUp ? 'Ativo' : 'Indisponível (fallback gratuito ativo)')

  // 6. Home Assistant Credential Check (strictly redacted)
  try {
    const creds = getStoredCredentials()
    const haConfigured = Boolean(creds?.homeAssistantToken && creds?.homeAssistantUrl)
    add('Credencial Home Assistant (Credential Manager)', haConfigured, haConfigured ? `Configurada de forma segura (${creds.homeAssistantUrl})` : 'Não encontrada')
  } catch (err) {
    add('Credencial Home Assistant (Credential Manager)', false, err.message)
  }

  console.log('\n=== JARVIS 4.0 DOCTOR (Diagnóstico de Saúde Local) ===')
  for (const c of checks) {
    const icon = c.ok ? '[OK]' : '[!!]'
    console.log(`${icon} ${c.name}: ${c.detail}`)
  }
  const passed = checks.filter((c) => c.ok).length
  console.log(`------------------------------------------------------`)
  console.log(`Resumo: ${passed}/${checks.length} verificações aprovadas · FREE_ONLY_MODE=true ($0.00)\n`)
}

main().catch((err) => {
  console.error('[jarvis-doctor] Erro:', err.message)
  process.exitCode = 1
})
