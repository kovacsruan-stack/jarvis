import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { AgentRunner, ToolRegistry } from '../bridge/agent/index.mjs'
import { createAssistantTools } from '../bridge/agent/assistant_tools.mjs'

const REPO_ROOT = path.resolve(process.cwd())
const PYTHON_EXE = path.join(REPO_ROOT, 'core', 'python', '.runtime', 'python', 'python.exe')

test('ASRNormalizer strips Portuguese/Whisper wake variants including "Alex, que horas são?"', () => {
  const py = `
import json, sys
sys.path.insert(0, r'${path.join(REPO_ROOT, 'desktop')}')
from normalizer import ASRNormalizer
cases = [
    ASRNormalizer.strip_wake_word("Alex, que horas são?"),
    ASRNormalizer.strip_wake_word("Alexa que horas são?"),
    ASRNormalizer.strip_wake_word("Olá Jarvis, que dia é hoje"),
]
print(json.dumps(cases, ensure_ascii=False))
`
  const out = execFileSync(PYTHON_EXE, ['-c', py], { encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  const parsed = JSON.parse(out.trim())
  assert.deepEqual(parsed[0], [true, 'que horas são?'])
  assert.deepEqual(parsed[1], [true, 'que horas são?'])
  assert.deepEqual(parsed[2], [true, 'que dia é hoje'])
})

test('VoiceWorker VAD finishes speech cleanly under noisy ambient room level (rms=0.009) without hanging', () => {
  const py = `
import json, sys, time, numpy as np
sys.path.insert(0, r'${path.join(REPO_ROOT, 'desktop')}')
from voice_worker import VoiceWorker

w = VoiceWorker.__new__(VoiceWorker)
w.mode = "waking"
w.config = {"clap": {"enabled": False}, "engine": {"wake_word": "both"}}
w._noise_floor = 0.0025
w._noise_alpha = 0.05
w._min_speech_rms_floor = 0.005
w.silence_timeout_sec = 0.20
w.max_utterance_sec = 10.0
w.barge_in_enabled = True
w.barge_in_energy_enabled = False
w.barge_in_rms_multiplier = 3.2
w.barge_in_min_rms = 0.025
w._barge_in_streak = 0
w.barge_in_count = 0
w.follow_up_enabled = True
w.follow_up_window_sec = 6.0
w.follow_up_deadline = 0.0
w.last_wake_latency_ms = 0.0
w.speech_buffer = []
w.speech_started = False
w.last_speech_time = 0.0
w.listening_start_time = 0.0
w._utterance_peak_rms = 0.0
w.current_corr_id = None
w._last_audio_debug_emit = 0.0
w.preroll_buffer = []
w.chunks_processed = 0
w.max_rms = 0.0
w.last_rms = 0.0
w.clap_detector = None

class FakeWake:
    def process_frame(self, _): return False
    def reset(self): pass
w.wake_detector = FakeWake()

events = []
w.send_event = lambda et, **kw: events.append(et)
w._finish_listening_and_transcribe = lambda: (events.append("speech_finished"), setattr(w, "mode", "waking"))

# 1. Adapt waking floor with noisy ambient room RMS = 0.009 (above old 0.008 freeze!)
ambient = np.full(1280, 0.009, dtype=np.float32)
for _ in range(80):
    w._process_audio_chunk(ambient)

noise_floor_after_waking = w._noise_floor

# 2. Switch to listening, speak loudly (rms=0.08), then return to noisy room silence (rms=0.009)
w.mode = "listening"
w.listening_start_time = time.monotonic()
w.last_speech_time = w.listening_start_time
speech = np.full(1280, 0.08, dtype=np.float32)
for _ in range(5):
    w._process_audio_chunk(speech)

for _ in range(6):
    time.sleep(0.05)
    w._process_audio_chunk(ambient)

print(json.dumps({
    "noise_floor_after_waking": round(noise_floor_after_waking, 5),
    "last_rms": round(w.last_rms, 5),
    "events": events,
    "mode": w.mode,
}))
`
  const out = execFileSync(PYTHON_EXE, ['-c', py], { encoding: 'utf8', windowsHide: true })
  const res = JSON.parse(out.trim())
  assert.ok(res.noise_floor_after_waking > 0.005, `Expected ambient adaptation above 0.005, got ${res.noise_floor_after_waking}`)
  assert.ok(Math.abs(res.last_rms - 0.009) < 0.001, `Expected last_rms=0.009, got ${res.last_rms}`)
  assert.ok(res.events.includes('speech_finished'), `Expected speech_finished, got ${JSON.stringify(res.events)}`)
  assert.equal(res.mode, 'waking')
})

test('AgentRunner answers "que horas são?" deterministically via get_current_datetime without LLM latency', async () => {
  const toolRegistry = new ToolRegistry({ allowWrites: false })
  for (const t of createAssistantTools()) {
    toolRegistry.registerTool(t.name, t)
  }
  const failRouter = {
    async streamChat() {
      throw new Error('LLM should not be called for direct time preflight')
    },
  }
  const runner = new AgentRunner({ router: failRouter, toolRegistry })
  const emitted = []
  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: 'que horas são?' }],
    send: (ev) => emitted.push(ev),
  })

  assert.match(answer, /^Agora são \d{2}:\d{2} \(horário de Brasília\), \d{2}\/\d{2}\/\d{4}\.$/)
  assert.ok(emitted.some((e) => e.type === 'tool' && e.name === 'get_current_datetime'))
  assert.ok(emitted.some((e) => e.type === 'tool_done' && e.name === 'get_current_datetime' && e.isError === false))
  assert.ok(emitted.some((e) => e.type === 'done' && e.answer === answer))
})
