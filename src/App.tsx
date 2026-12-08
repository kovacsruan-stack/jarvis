import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Ignition } from './ui/Ignition'
import { useStore, type OrbitObject, type UiEffect, type UiPatch } from './store'
import { startVoice, type Voice, type VoiceMode } from './lib/voice'
import { createSpeaker, cycleVoice, currentVoiceName } from './lib/tts'
import * as sfx from './lib/sfx'
import * as music from './lib/music'
import { listenForClap } from './lib/clap'
import * as camera from './lib/camera'
import * as kokoro from './lib/kokoro'
import { BRIDGE_HTTP_URL, TTS_ENGINE } from './config'
import { forTool, attention } from './lib/fillers'
import {
  ask,
  warm,
  interrupt,
  watchServers,
  watchPanels,
  watchBlades,
  watchCapture,
  watchUi,
  watchProactiveAlerts,
  watchConnection,
  connectedLabels,
  usingBridge,
  type Msg,
} from './lib/brain'
import { startAnalyser, micLevel } from './lib/audio'
import { probeCapabilities } from './lib/capabilities'

const Hud = lazy(() => import('./ui/Hud').then(({ Hud }) => ({ default: Hud })))
const Boot = lazy(() => import('./ui/Boot').then(({ Boot }) => ({ default: Boot })))
const Diagnostics = lazy(() => import('./ui/Diagnostics').then(({ Diagnostics }) => ({ default: Diagnostics })))
const Scene = lazy(() => import('./scene/Scene').then(({ Scene }) => ({ default: Scene })))

function DeferredScene() {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
      cancelIdleCallback?: (handle: number) => void
    }
    let idleHandle: number | null = null
    let timeoutHandle: number | null = null

    if (idleWindow.requestIdleCallback) {
      idleHandle = idleWindow.requestIdleCallback(() => setReady(true), { timeout: 1200 })
    } else {
      timeoutHandle = window.setTimeout(() => setReady(true), 250)
    }

    return () => {
      if (idleHandle !== null) idleWindow.cancelIdleCallback?.(idleHandle)
      if (timeoutHandle !== null) window.clearTimeout(timeoutHandle)
    }
  }, [])

  if (!ready) return <div className="scene-loading" aria-hidden="true" />

  return (
    <Suspense fallback={<div className="scene-loading" aria-hidden="true" />}>
      <Scene />
    </Suspense>
  )
}

/**
 * The conversation.
 *
 * This used to be a sequential loop — greet, await a capture, await an answer,
 * repeat — with the microphone opened and closed around each step. That shape
 * cannot be interrupted: while it is awaiting the answer, nothing is listening,
 * so there is no way for the user to get a word in.
 *
 * It is an event machine now. The voice loop runs continuously and pushes
 * events at us; every one of them is legal in every phase. Saying anything at
 * all stops him talking, and whatever you say next becomes the new turn.
 */

/** How long to wait for someone to start speaking after he wakes. Generous:
 *  people say his name and *then* think about what they wanted. */
const AWAIT_SPEECH_MS = 14000

/** After an answer, how long the mic stays open for a follow-up before he
 *  drops back to standby. Long enough that you don't have to say the name
 *  again to continue a thought. */
const FOLLOW_UP_MS = 11000

/** crypto.randomUUID needs a secure context, which a LAN address over plain
 *  http is not. Not worth failing a whole turn over an id. */
const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `id${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

/** The same mishearings voice.ts accepts for the wake word — otherwise a turn
 *  that woke him as "travis" gets that word sent on to the model as a question. */
const NAME = '(?:alexa|alex|alecsa|aleksa|alexia|alessa|jarvis|jarvys|jervis|travis|jarviss|java\'s|jarv)'
/** A bare vocative — "Jarvis", "hey jarvis" — with nothing asked. */
const BARE_NAME = new RegExp(`^(?:hey|hi|ok|okay|yo)?\\s*${NAME}[\\s,.!?]*$`, 'i')
/** A leading vocative on a real command: "Jarvis, what's the weather". */
const LEADING_NAME = new RegExp(`^(?:hey|hi|ok|okay|yo)?\\s*${NAME}\\b[\\s,.:!?-]*`, 'i')

const normalizePanelCommand = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,!?;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const isOpenPanelCommand = (value: string) => {
  const command = normalizePanelCommand(value)
  return (
    /^(?:(?:por favor|pode|poderia|quero|gostaria de|me)\s+)*(?:que\s+)?(?:(?:abra|abrir|abre|mostre|mostrar|mostra|exiba|exibir|exibe|acesse|acessar|ver|veja|visualizar)\s+)?(?:(?:o|a|meu|minha)\s+)?(?:painel|dashboard|interface|janela principal|tela principal)(?:\s+(?:principal|do jarvis|do sistema|do pc|do computador)){0,2}$/.test(command) ||
    /^(?:(?:please|can you|could you|i want you to)\s+)*(?:(?:open|show|display|bring up)\s+)?(?:(?:the|my)\s+)?(?:panel|dashboard|interface|main window|main screen)(?:\s+(?:main|primary|window|screen)){0,2}$/.test(command)
  )
}
const isClosePanelCommand = (value: string) => {
  const command = normalizePanelCommand(value)
  return (
    /^(?:(?:por favor|pode|poderia|quero|gostaria de|me)\s+)*(?:(?:feche|fecha|fechar|oculte|ocultar|esconda|esconder|minimize|minimizar)\s+)?(?:(?:o|a|meu|minha)\s+)?(?:painel|dashboard|interface|janela principal|tela principal)(?:\s+(?:principal|do jarvis|do sistema|do pc|do computador)){0,2}$/.test(command) ||
    /^(?:(?:please|can you|could you|i want you to)\s+)*(?:(?:close|hide|minimize)\s+)?(?:(?:the|my)\s+)?(?:panel|dashboard|interface|main window|main screen)(?:\s+(?:main|primary|window|screen)){0,2}$/.test(command)
  )
}
export default function App() {
  const store = useStore
  const phase = useStore((s) => s.phase)
  const history = useRef<Msg[]>([])
  const speaker = useRef<ReturnType<typeof createSpeaker> | null>(null)
  const voice = useRef<Voice | null>(null)
  const handsModule = useRef<Promise<typeof import('./lib/hands')> | null>(null)
  const loadHands = () => {
    if (!handsModule.current) handsModule.current = import('./lib/hands')
    return handsModule.current
  }

  /**
   * Monotonic turn counter. Every await in a turn checks it on the way out:
   * if it has moved, that turn was superseded by a barge-in and must not touch
   * the phase, the speaker, or the busy state on its way to the floor.
   */
  const turn = useRef(0)
  const booting = useRef(false)
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const voicePoll = useRef<ReturnType<typeof setInterval> | null>(null)
  const hologramHideTimer = useRef<number | null>(null)
  const panelVisible = useRef(false)

  const setHologram = (state: string, message = '') => {
    if (!window.jarvisDesktop?.isDesktop || panelVisible.current) return
    if (hologramHideTimer.current !== null) {
      window.clearTimeout(hologramHideTimer.current)
      hologramHideTimer.current = null
    }
    window.jarvisDesktop.setHologram(state, message)
  }

  const hideHologram = () => {
    if (hologramHideTimer.current !== null) {
      window.clearTimeout(hologramHideTimer.current)
      hologramHideTimer.current = null
    }
    window.jarvisDesktop?.hideHologram()
  }

  const hideHologramAfter = (delayMs: number) => {
    if (!window.jarvisDesktop?.isDesktop) return
    if (hologramHideTimer.current !== null) window.clearTimeout(hologramHideTimer.current)
    hologramHideTimer.current = window.setTimeout(() => {
      window.jarvisDesktop?.hideHologram()
      hologramHideTimer.current = null
    }, delayMs)
  }

  const openDesktopPanel = () => {
    hideHologram()
    panelVisible.current = true
    store.getState().setPhase('waking')
    window.jarvisDesktop?.showPanel()
    const opening = createSpeaker()
    speaker.current = opening
    opening.say('Abrindo o painel, senhor.')
    void opening.end().finally(() => {
      if (speaker.current === opening) speaker.current = null
      listen(FOLLOW_UP_MS)
    })
  }

  const closeDesktopPanel = () => {
    panelVisible.current = false
    window.jarvisDesktop?.hidePanel()
    setHologram('speaking', 'Painel fechado')
    const closing = createSpeaker()
    speaker.current = closing
    closing.say('Painel fechado. Continuarei pelo holograma.')
    void closing.end().finally(() => {
      if (speaker.current === closing) speaker.current = null
      hideHologramAfter(1600)
      listen(FOLLOW_UP_MS)
    })
  }
  // -- helpers --------------------------------------------------------------

  const clearIdle = () => {
    if (idleTimer.current) clearTimeout(idleTimer.current)
    idleTimer.current = null
  }

  const silence = () => {
    speaker.current?.cancel()
    speaker.current = null
  }

  const goDormant = () => {
    clearIdle()
    silence()
    turn.current++
    const s = store.getState()
    s.setCaption('')
    s.setActiveTool(null)
    music.working(false)
    music.duck(false)
    sfx.duck(false)
    s.setPhase('dormant')
    hideHologram()
  }

  /** Open the mic and wait. `window` is how long before he gives up. */
  const listen = (window: number) => {
    clearIdle()
    const s = store.getState()
    s.setCaption('')
    s.setPhase('listening')
    sfx.play('listen')
    idleTimer.current = setTimeout(goDormant, window)
  }

  // -- one turn -------------------------------------------------------------

  const respond = async (said: string): Promise<void> => {
    const mine = ++turn.current
    const stale = () => mine !== turn.current

    clearIdle()
    const s = store.getState()
    // Last turn's panels and blades go now, before the new answer starts
    // putting its own up. Anything the model marked sticky survives.
    s.clearPanels()
    s.clearBlades()
    s.setCaption('')
    s.pushTurn({ id: newId(), role: 'user', text: said })
    s.setPhase('thinking')
    setHologram('processing', said)

    const spk = createSpeaker()
    speaker.current = spk
    sfx.duck(true)
    music.duck(true)

    const turnId = newId()
    let started = false
    let filled = false
    let streamedText = ''

    try {
      const { text } = await ask(said, history.current, {
        onText: (delta) => {
          if (stale()) return
          streamedText += delta
          if (!started) {
            started = true
            console.info('[TTS] response_started')
            store.getState().setPhase('speaking')
            // The answer arriving is what ends the tool phase — a timer would
            // clear the readout while a slow tool was still running.
            store.getState().setActiveTool(null)
            music.working(false)
            store.getState().pushTurn({ id: turnId, role: 'jarvis', text: '' })
          }
          setHologram('speaking', streamedText.slice(-140))
          store.getState().appendToLastTurn(delta)
          spk.push(delta)
        },
        onTool: (name) => {
          if (stale()) return
          // Only claim the tooling phase while he has nothing to say yet.
          // Setting it unconditionally pinned the machine in 'tooling' for the
          // rest of any answer that called a tool after it started talking,
          // which also broke the reactor's lip-sync for the remainder.
          if (!started) store.getState().setPhase('tooling')
          setHologram('executing', name)
          store.getState().setActiveTool(name)
          sfx.play('tool')
          music.working(true)
          // Say something the moment work starts — a tool can take ten seconds
          // and silence that long reads as a crash. Once per turn only; a
          // chain of five tools shouldn't produce five apologies.
          if (!filled && !started) {
            filled = true
            spk.say(forTool(name))
          }
        },
      })

      if (stale()) return

      // The bridge keeps conversation state in its own session, so history is
      // only threaded through on the direct path.
      if (!usingBridge) {
        history.current.push({ role: 'user', content: said })
        history.current.push({ role: 'assistant', content: text || '…' })
        if (history.current.length > 16) {
          history.current = history.current.slice(-16)
        }
      }

      await spk.end()
      if (stale()) return
      sfx.play('done')
    } catch (err) {
      if (stale()) return
      console.error(err)
      sfx.play('error')
      setHologram('error', err instanceof Error ? err.message : 'Falha ao processar solicitação')
      hideHologramAfter(1800)
      store
        .getState()
        .setError(err instanceof Error ? err.message : 'Ocorreu um erro inesperado.')
    } finally {
      if (!stale()) {
        speaker.current = null
        sfx.duck(false)
        music.duck(false)
        store.getState().setActiveTool(null)
        music.working(false)
        // Stay open. Having to say his name again to add one more sentence is
        // the difference between a conversation and a vending machine.
        listen(FOLLOW_UP_MS)
        setHologram('success', (streamedText || 'Concluído').slice(0, 140))
        hideHologramAfter(2800)
      }
    }
  }

  // -- voice events ---------------------------------------------------------

  /** What the voice loop should do with what it hears, derived from phase. */
  const mode = (): VoiceMode => {
    switch (store.getState().phase) {
      case 'offline':
      case 'boot':
        return 'deaf'
      case 'dormant':
        return 'wake'
      case 'waking':
      case 'listening':
        return 'command'
      default:
        return 'guard' // thinking, tooling, speaking
    }
  }

  const onWake = (trailing: string) => {
    const phase = store.getState().phase
    if (phase === 'offline' || phase === 'boot') return

    store.getState().setError(null)
    sfx.play('wake')

    if (window.jarvisDesktop?.isDesktop && isClosePanelCommand(trailing)) {
      closeDesktopPanel()
      return
    }

    if (window.jarvisDesktop?.isDesktop && isOpenPanelCommand(trailing)) {
      openDesktopPanel()
      return
    }

    if (window.jarvisDesktop?.isDesktop && !panelVisible.current) {
      setHologram('listening', trailing ? 'Preparando solicitação' : 'Aguardando comando')
    }

    // "Jarvis, what's happening in AI this week" in one breath. Waiting for a
    // greeting he didn't need is the most common way an assistant wastes time.
    if (trailing) {
      void respond(trailing)
      return
    }

    store.getState().setPhase('waking')

    if (window.jarvisDesktop?.isDesktop) {
      // O worker nativo já abriu o microfone e mudou para listening.
      // Não iniciar TTS aqui: o áudio de resposta poderia ser capturado pelo próprio worker.
      store.getState().setPhase("listening")
      setHologram("listening", "Ouvindo você")
      listen(AWAIT_SPEECH_MS)
      return
    }

    // Browser mode keeps the spoken greeting and browser recognition loop.
    const greeting = createSpeaker()
    speaker.current = greeting
    greeting.say(attention())
    void greeting.end()

    listen(AWAIT_SPEECH_MS)
  }

  /**
   * Someone started talking. This is the whole point of the rewrite: he stops,
   * immediately, whatever he was doing.
   */
  const onSpeechStart = () => {
    clearIdle()
    const phase = store.getState().phase
    if (phase === 'offline' || phase === 'boot' || phase === 'dormant') return

    const wasBusy =
      phase === 'thinking' || phase === 'tooling' || phase === 'speaking'

    silence()
    if (wasBusy) {
      // Abandon the answer in flight. The turn counter moves in respond()'s
      // replacement; bumping it here covers the case where nothing replaces it.
      turn.current++
      interrupt()
      store.getState().setActiveTool(null)
      music.working(false)
      sfx.duck(false)
      music.duck(false)
    }
    store.getState().setPhase('listening')
    setHologram('listening', 'Ouvindo você')
  }

  const onUtterance = (text: string) => {
    const phase = store.getState().phase
    if (phase === 'offline' || phase === 'boot' || phase === 'dormant') return

    // People keep using his name as a vocative once they're already talking to
    // him. Strip it rather than sending "jarvis" to the model as a question.
    if (BARE_NAME.test(text)) {
      listen(AWAIT_SPEECH_MS)
      return
    }
    const said = text.replace(LEADING_NAME, '').trim()
    if (!said) {
      listen(AWAIT_SPEECH_MS)
      return
    }

    if (window.jarvisDesktop?.isDesktop && isClosePanelCommand(said)) {
      closeDesktopPanel()
      return
    }

    if (window.jarvisDesktop?.isDesktop && isOpenPanelCommand(said)) {
      openDesktopPanel()
      return
    }

    void respond(said)
  }

  const onPartial = (text: string) => {
    store.getState().setCaption(text)
    if (window.jarvisDesktop?.isDesktop && text.trim()) setHologram('listening', text)
  }

  const onVoiceError = (message: string) => {
    store.getState().setError(message)
  }

  // -- power on -------------------------------------------------------------

  const powerOn = async () => {
    // The ignition button and the space bar can both land here, and the phase
    // only moves after the first await — so without this a double press boots
    // twice, arming two voice loops and two download polls.
    if (booting.current) return
    booting.current = true

    try {
      await ignite()
    } catch (err) {
      // The guard must not outlive a failed boot. Audio unlock can be refused,
      // the microphone prompt dismissed, the bridge unreachable at the wrong
      // moment — and with the flag still latched the ignition button was dead
      // for the rest of the page, recoverable only by reloading. Reset it and
      // put the button back so the user can simply press it again.
      booting.current = false
      console.error('[jarvis] power-up failed:', err)
      store.getState().setPhase('offline')
      setHologram('error', err instanceof Error ? err.message : 'Falha ao iniciar o assistente')
      hideHologramAfter(3000)
      store
        .getState()
        .setError(
          err instanceof Error
            ? `Falha ao iniciar: ${err.message}`
            : 'Falha ao iniciar. Clique para tentar novamente.',
        )
    }
  }

  const ignite = async () => {
    const s = store.getState()

    // Must happen inside the click handler — browsers won't start an
    // AudioContext or speech synthesis without a user gesture.
    if (!window.jarvisDesktop?.isDesktop) {
      await sfx.unlockAudio()
    }
    sfx.play('boot')
    // The score. Must be started from inside this click handler for the same
    // reason as the rest of the audio.
    music.enable()
    music.playBoot()
    music.startAmbient()

    s.setPhase('boot')

    watchServers((servers) => store.getState().setConnected(servers))
    watchPanels((panel) => store.getState().pushPanel(panel))
    watchBlades((blade) => store.getState().pushBlade(blade))

    /**
     * JARVIS asking to see something.
     *
     * Announced on screen for as long as it takes, with whatever he said he was
     * looking for. The camera's own light is on too, but a hardware light that
     * appears with no explanation is exactly the thing that makes people
     * distrust an assistant — so the interface says it before they have to ask.
     */
    watchCapture(async (req) => {
      const note =
        req.mode === 'watch'
          ? req.when === 'past'
            ? req.reason || 'reviewing the last few seconds'
            : `${req.reason || 'watching'} · ${req.seconds}s`
          : req.reason || 'taking a look'
      store.getState().setLooking(note)

      // The past is only available if something has been remembering it, and
      // that only happens while the camera is on screen. Answering plainly
      // beats opening the camera and recording the next few seconds instead,
      // which is a different question from the one that was asked.
      if (req.mode === 'watch' && req.when === 'past' && camera.bufferedSeconds() < 1) {
        store.getState().setLooking(null)
        return {
          error:
            'There is no recent footage — the camera has to be open on screen ' +
            'for me to remember what just happened. Ask me to open the camera, ' +
            'and I can watch from then on.',
        }
      }

      // Held for the whole capture. Without this the stream can be torn down by
      // whoever else was using it half way through a six-second watch.
      let held = false
      try {
        await camera.holdCamera()
        held = true
        if (req.mode === 'look') return camera.grabFrame()
        if (req.when === 'past') {
          const grid = camera.recentGrid(req.seconds, 9)
          return grid ?? { error: 'There is not enough recent footage to review.' }
        }
        return await camera.watchAhead(req.seconds, 9)
      } catch (err) {
        return {
          error:
            (err as DOMException)?.name === 'NotAllowedError'
              ? 'The camera is not permitted, so I cannot see anything.'
              : `The camera could not be read: ${(err as Error)?.message ?? err}`,
        }
      } finally {
        if (held) camera.releaseCamera()
        store.getState().setLooking(null)
      }
    })

    watchProactiveAlerts((alert) => {
      store.getState().setProactiveAlert(alert)
      window.setTimeout(() => {
        const current = store.getState().proactiveAlert
        if (current?.timestamp === alert.timestamp && current?.message === alert.message) {
          store.getState().setProactiveAlert(null)
        }
      }, 9000)
    })

    // The interface is JARVIS's to drive. These arrive out of band, pushed
    // mid-turn the way panels are, so a command can retint the reactor or put
    // something into orbit while he is still speaking the sentence about it.
    watchUi((op, args) => {
      const s = store.getState()
      const payload = args && typeof args === 'object'
        ? args as Record<string, unknown>
        : {}
      switch (op) {
        case 'patch':
          s.applyUi(args as UiPatch)
          break
        case 'orbit':
          if (payload.action === 'add') s.addOrbit(args as OrbitObject)
          else if (payload.action === 'remove' && typeof payload.id === 'string') {
            s.removeOrbit(payload.id)
          } else if (payload.action === 'clear') {
            s.clearOrbits()
          }
          break
        case 'effect': {
          const allowedEffects: UiEffect['kind'][] = ['glitch', 'pulse', 'scan', 'shake', 'flash']
          if (typeof payload.kind === 'string' && allowedEffects.includes(payload.kind as UiEffect['kind'])) {
            s.fireEffect(payload.kind as UiEffect['kind'])
          }
          break
        }
        case 'reset':
          s.resetUi()
          break
        case 'screen': {
          const target = payload.what
          s.clearScreen(target === 'panels' || target === 'transcript' ? target : 'all')
          break
        }
        default:
          console.warn('[jarvis] unknown ui op:', op, args)
      }
    })
    // In bridge mode the conversation lives in the agent session, which is tied
    // to the socket — so a drop silently wipes his memory while the transcript
    // on screen still shows it. Better to say so than to let him quietly forget.
    const syncOfflineMode = () => {
      fetch(`${BRIDGE_HTTP_URL}/api/evolution`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && typeof data.offlineMode === 'boolean') {
            store.getState().setOfflineMode(data.offlineMode)
          }
        })
        .catch(() => {})
    }
    watchConnection((state) => {
      if (state === 'lost') {
        store.getState().setError('Conexão com o serviço local perdida — reconectando.')
      } else if (state === 'reconnected') {
        store
          .getState()
          .setError('Conexão restabelecida. A conversa anterior não foi recuperada.')
        syncOfflineMode()
      } else if (state === 'open') {
        syncOfflineMode()
      }
    })
    const warming = warm().catch((err: Error) => s.setError(err.message))

    // Pull the neural voice down during the boot sequence so the first
    // "Hey Jarvis" isn't waiting on an 86MB download. Deliberately not awaited
    // — if it's slow, JARVIS comes up on the system voice and swaps over the
    // moment the model is ready.
    if (TTS_ENGINE === 'kokoro') {
      void kokoro.load()
      voicePoll.current = setInterval(() => {
        const p = kokoro.loadProgress()
        if (kokoro.isReady() || kokoro.isUnavailable()) {
          store.getState().setBootNote('')
          if (voicePoll.current) clearInterval(voicePoll.current)
          voicePoll.current = null
        } else if (p > 0 && p < 1) {
          store.getState().setBootNote(`voz ${Math.round(p * 100)}%`)
        }
      }, 200)
    }

    // Long enough for the four-beat start-up sequence in Boot.tsx to play —
    // status bar, rings, suit schematic, reactor power-up — before the live
    // interface takes over. Kept a touch under the boot cue so the music is
    // still rising as the reactor lands.
    await new Promise((r) => setTimeout(r, window.jarvisDesktop?.isDesktop && !panelVisible.current ? 300 : 9200)) // boot sequence
    await warming
    store.getState().setConnected(connectedLabels())

    // The analyser is what makes the reactor pulse with your voice. It needs a
    // getUserMedia stream; speech recognition does not, and gets its own. So a
    // failure here costs the animation and nothing else — saying "voice input
    // is unavailable" was both alarming and untrue.
    if (!window.jarvisDesktop?.isDesktop) {
      try {
        await startAnalyser()
      } catch {
        console.warn(
          '[jarvis] no microphone stream — the reactor will not pulse with your ' +
            'voice. Speech recognition is unaffected.',
        )
      }
    }

    // Ask the bridge which speech engines exist before the loop starts, so the
    // first turn already uses ElevenLabs when a key is present and the browser
    // fallback when it is not — no flag, no reload. The HUD label is set only
    // after this resolves, or it always reports the browser fallback voice
    // even when ElevenLabs is the one actually about to speak.
    await probeCapabilities()
    store.getState().setVoice(currentVoiceName())

    // Electron uses only desktop/voice_worker.py for microphone capture,
    // wake-word detection and transcription. Browser fallback is web-only.
    if (!window.jarvisDesktop?.isDesktop) {
      voice.current = await startVoice({
        mode,
        onWake,
        onSpeechStart,
        onPartial,
        onUtterance,
        onError: onVoiceError,
      })
    }

    store.getState().setPhase('dormant')
  }

  // Keep the renderer informed when the native panel is shown/hidden by voice,
  // the tray menu, or the window's close button.
  useEffect(() => {
    const desktop = window.jarvisDesktop
    if (!desktop?.isDesktop) return
    let mounted = true

    void desktop.getPanelVisibility().then((visible) => {
      if (!mounted) return
      panelVisible.current = visible
      if (visible) desktop.hideHologram()
    }).catch((err: Error) => {
      console.warn('[jarvis] Não foi possível consultar a visibilidade do painel:', err.message)
    })

    const unsubscribe = desktop.onPanelVisibility((visible) => {
      panelVisible.current = visible
      if (visible) {
        desktop.hideHologram()
        if (useStore.getState().phase === 'dormant') {
          window.dispatchEvent(new CustomEvent('jarvis:toggle-listen'))
        }
      }
    })

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])
  // -- desktop voice events -------------------------------------------------
  useEffect(() => {
    const desktop = window.jarvisDesktop
    if (!desktop?.isDesktop || !desktop.onVoiceEvent) return

    desktop.reportVoiceStage?.('renderer_listener_registered')

    const unsubscribe = desktop.onVoiceEvent((ev) => {
      desktop.reportVoiceStage?.('event_received_by_renderer', {
        event: ev.event,
        correlationId: String(ev.corr_id || ''),
        textLength: typeof ev.text === 'string' ? ev.text.length : 0,
      })
      if (ev.event === 'clap_detected') {
        const corrId = ev.corr_id ? `[${ev.corr_id}] ` : ''
        console.info(`[RENDERER] ${corrId}clap_detected_received`)
        sfx.play('wake')
        if (store.getState().phase === 'offline') {
          void powerOn()
        } else {
          store.getState().setPhase('listening')
          store.getState().setCaption('Palmas detectadas! Ouvindo...')
          setHologram('listening', 'Palmas detectadas! Ouvindo...')
          listen(FOLLOW_UP_MS)
        }
      } else if (ev.event === 'wake_detected') {
        const corrId = ev.corr_id ? `[${ev.corr_id}] ` : ''
        console.info(`[RENDERER] ${corrId}wake_detected_received: ${ev.wake_word || 'jarvis'}`)
        sfx.play('wake')
        store.getState().setPhase('listening')
        store.getState().setCaption('Palavra de ativação reconhecida! Ouvindo...')
        setHologram('listening', 'Ouvindo você')
        listen(AWAIT_SPEECH_MS)
      } else if (ev.event === 'barge_in') {
        const corrId = ev.corr_id ? '[' + ev.corr_id + '] ' : ''
        console.info('[RENDERER] ' + corrId + 'barge_in_received: ' + (ev.reason || 'wake_word'))
        onSpeechStart()
        store.getState().setCaption('Interrupção reconhecida. Ouvindo você...')
        setHologram('listening', 'Ouvindo você')
      } else if (ev.event === 'speech_start') {
        const corrId = ev.corr_id ? `[${ev.corr_id}] ` : ''
        console.info(`[RENDERER] ${corrId}speech_start_received`)
        clearIdle()
        idleTimer.current = setTimeout(goDormant, 22000)
        store.getState().setPhase('listening')
        store.getState().setCaption('Captando sua voz...')
        setHologram('listening', 'Captando sua voz...')
      } else if (ev.event === 'transcribing') {
        const corrId = ev.corr_id ? `[${ev.corr_id}] ` : ''
        console.info(`[RENDERER] ${corrId}transcribing_received`)
        clearIdle()
        idleTimer.current = setTimeout(goDormant, 30000)
        store.getState().setCaption('Transcrevendo áudio...')
        setHologram('processing', 'Transcrevendo áudio...')
      } else if (ev.event === 'wake_word_only') {
        console.info('[RENDERER] Wake word isolada; mantendo a janela de comando aberta.')
        store.getState().setPhase('listening')
        store.getState().setCaption('Estou ouvindo. Pode falar...')
        setHologram('listening', 'Pode falar')
        listen(AWAIT_SPEECH_MS)
      } else if (ev.event === 'audio_debug') {
        const rms = Number(ev.rms || 0).toFixed(4)
        const threshold = Number(ev.threshold || 0).toFixed(4)
        const seconds = Number(ev.buffer_seconds || 0).toFixed(1)
        store.getState().setCaption('Microfone ' + String(ev.mode || '') + ': nível ' + rms + ' / limiar ' + threshold + ' · fala ' + (ev.speech_started ? 'detectada' : 'aguardando') + ' · ' + seconds + 's')
      } else if (ev.event === 'transcription_empty') {
        const corrId = ev.corr_id ? `[${ev.corr_id}] ` : ''
        console.info(`[RENDERER] ${corrId}transcription_empty`)
        store.getState().setCaption('Nenhuma fala detectada. Diga "Alexa" ou clique em Falar.')
        setHologram('standby', 'Nenhuma fala detectada')
        hideHologramAfter(1800)
        clearIdle()
        idleTimer.current = setTimeout(goDormant, 2500)
      } else if (ev.event === 'transcription') {
        const corrId = ev.corr_id ? '[' + ev.corr_id + '] ' : ''
        const text = String(ev.text || ev.raw_text || '').trim()
        if (!text) {
          store.getState().setCaption('Nenhuma fala reconhecida.')
          return
        }
        const cleaned = text.replace(LEADING_NAME, '').trim()
        if (BARE_NAME.test(text) || !cleaned) {
          console.info('[RENDERER] ' + corrId + 'wake_word_only_after_strip: ' + text)
          listen(AWAIT_SPEECH_MS)
          setHologram('listening', 'Pode falar')
          return
        }
        console.info('[RENDERER] ' + corrId + 'transcription_displayed: ' + cleaned)
        store.getState().setCaption(cleaned)
        if (isClosePanelCommand(cleaned)) {
          closeDesktopPanel()
        } else if (isOpenPanelCommand(cleaned)) {
          openDesktopPanel()
        } else {
          desktop.reportVoiceStage?.('request_dispatched_to_brain', {
          event: ev.event,
          correlationId: String(ev.corr_id || ''),
          textLength: cleaned.length,
        })
        console.info('[BRAIN] ' + corrId + 'request_sent: ' + cleaned)
          void respond(cleaned)
        }
      } else if (ev.event === 'ready') {
        const readinessIssues = [
          ev.audio_active === false
            ? String(ev.audio_error || 'O microfone não pôde ser iniciado.')
            : '',
          ev.has_whisper === false
            ? 'O modelo local de transcrição não foi carregado.'
            : '',
          ev.wake_detector === 'energy_fallback'
            ? 'O detector de palavra de ativação está em modo limitado; use as palmas até corrigir o modelo.'
            : '',
        ].filter(Boolean)

        if (readinessIssues.length > 0) {
          const message = readinessIssues.join(' ')
          store.getState().setError(message)
          setHologram('error', message)
        } else {
          console.info('[jarvis] Voice Worker pronto:', {
            device: ev.device,
            detector: ev.wake_detector,
            whisper: ev.has_whisper,
            audio: ev.audio_active,
          })
        }      } else if (ev.event === 'error') {
        const message = String(ev.message || 'Falha no mecanismo de voz.')
        store.getState().setError(message)
        setHologram('error', message)
      }
    })

    return () => {
      unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const desktop = window.jarvisDesktop
    if (!desktop?.isDesktop) return

    let mounted = true
    void desktop.getVoiceStatus().then((status) => {
      if (!mounted) return
      const event = status.lastEvent
      if (event?.event === 'error' || (event?.event === 'ready' && event.audio_active === false)) {
        const message = String(event.message || event.audio_error || 'O microfone não está disponível.')
        store.getState().setError(message)
        setHologram('error', message)
      }
    }).catch((error: Error) => {
      console.warn('[jarvis] Não foi possível consultar o status do Voice Worker:', error.message)
    })

    return () => {
      mounted = false
    }
  }, [store])

  // -- native desktop voice mode -------------------------------------------
  useEffect(() => {
    const desktop = window.jarvisDesktop
    if (!desktop?.isDesktop) return

    const nativeMode =
      phase === 'offline' || phase === 'boot'
        ? 'deaf'
        : phase === 'dormant'
          ? 'waking'
          : phase === 'thinking' || phase === 'tooling' || phase === 'speaking'
            ? 'speaking'
            : 'listening'

    desktop.sendVoiceCommand({ action: 'set_mode', mode: nativeMode })
  }, [phase])

  // Electron starts in a ready-to-hear state; the browser retains its ignition button.
  useEffect(() => {
    if (!window.jarvisDesktop?.isDesktop) return
    if (store.getState().phase === 'offline') void powerOn()
    // Desktop auto-start is intentional: the native worker is already managed by Electron.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store])

  // -- clap to start --------------------------------------------------------

  /**
   * A clap brings him up, as an alternative to the button.
   *
   * Only while the ignition screen is showing, and torn down the moment he
   * boots — the microphone is about to belong to the voice loop, and two
   * analysers arguing over the same stream is how you get an assistant that
   * hears half of what you say.
   *
   * Deliberately silent about failure. If the microphone is refused, or has not
   * been granted yet, the button is still right there; announcing an error
   * about a feature nobody asked for would be worse than quietly doing without.
   */
  useEffect(() => {
    if (window.jarvisDesktop?.isDesktop) return
    if (phase !== 'offline') return
    let live: { stop: () => void } | null = null
    let gone = false
    void listenForClap(() => {
      if (!gone) void powerOn()
    }).then((l) => {
      if (gone) l.stop()
      else live = l
    })
    return () => {
      gone = true
      live?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  // -- level pump + keys ----------------------------------------------------

  useEffect(() => {
    let raf = 0

    const pump = () => {
      const st = store.getState()
      // While speaking, follow JARVIS's own output rather than the mic, so the
      // orb lip-syncs instead of reacting to room noise.
      const lvl =
        st.phase === 'speaking' && speaker.current
          ? speaker.current.level()
          : micLevel()
      st.setLevel(lvl)
      raf = requestAnimationFrame(pump)
    }
    pump()

    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return

      // V auditions the next British voice installed on this machine. Which
      // ones exist varies per Mac, so hearing them beats trusting a ranking.
      // Bare V only — ⌘V and ⌃V are paste, and swallowing those was rude.
      if (
        e.key === 'v' &&
        !e.repeat &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault()
        const name = cycleVoice()
        store.getState().setVoice(name)
        silence()
        const demo = createSpeaker()
        speaker.current = demo
        demo.say(`Voz selecionada: ${name.replace(/\(.*?\)/g, '').trim()}. À sua disposição, senhor.`)
        void demo.end()
        return
      }

      // G puts the camera on and starts tracking hands. Off by default and
      // never implicit: a webcam that turns itself on because an interface
      // thought it might be useful is not a trade anyone agreed to.
      if (e.key === 'g' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        const on = store.getState().gestures
        if (on) {
          void loadHands().then((module) => module.disableHands())
          store.getState().setGestures(false)
        } else {
          store.getState().setError(null)
          void loadHands()
            .then((module) => module.enableHands())
            .then(() => store.getState().setGestures(true))
            .catch((err: Error) => {
              store.getState().setGestures(false)
              store
                .getState()
                .setError(
                  err?.name === 'NotAllowedError'
                    ? 'Acesso à câmera negado — controle por gestos indisponível.'
                    : `Não foi possível iniciar o controle por gestos: ${err?.message ?? err}`,
                )
            })
        }
        return
      }

      // T speaks a fixed line, bypassing the wake word, the recogniser and the
      // model entirely. When "I can't hear him" is the report, this is the one
      // keypress that separates a broken voice engine from a broken voice loop
      // — and it prints the verdict rather than making you infer it.
      if (e.key === 't' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        silence()
        const t = createSpeaker()
        speaker.current = t
        t.say('Teste de áudio. Se você está ouvindo esta mensagem, a saída de voz está funcionando.')
        void t.end().then(() => {
          const d = (window as unknown as Record<string, Record<string, unknown>>).__tts
          console.info('[jarvis] audio test →', d)
          if (d && d.started === 0 && d.rescued === 0) {
            store.getState().setError(
              `Nenhum áudio foi reproduzido. mecanismo=${d.engine} voice=${d.voice} error=${d.lastError || 'none'}`,
            )
          }
        })
        return
      }

      // Escape stands the whole thing down — the one thing the old build had
      // no key for at all.
      if (e.key === 'Escape') {
        e.preventDefault()
        if (store.getState().phase !== 'offline') goDormant()
        return
      }

      // Space starts a turn without the wake word. Worth using while filming so
      // a missed wake word doesn't cost a take.
      if (e.code !== 'Space' || e.repeat) return
      e.preventDefault()

      const phase = store.getState().phase
      if (phase === 'offline') {
        void powerOn()
      } else if (phase === 'boot') {
        /* ignore — the boot sequence owns the phase until it finishes */
      } else if (
        phase === 'thinking' ||
        phase === 'tooling' ||
        phase === 'speaking'
      ) {
        onSpeechStart()
        listen(AWAIT_SPEECH_MS)
      } else {
        onWake('')
      }
    }
    const onToggleListen = () => {
      const p = store.getState().phase
      if (p === 'offline') void powerOn()
      else if (p === 'listening') goDormant()
      else if (p === 'thinking' || p === 'tooling' || p === 'speaking') {
        onSpeechStart()
        listen(AWAIT_SPEECH_MS)
      } else if (p !== 'boot') {
        onWake('')
      }
    }

    window.addEventListener('keydown', onKey)
    window.addEventListener('jarvis:toggle-listen', onToggleListen)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('jarvis:toggle-listen', onToggleListen)
      clearIdle()
      if (voicePoll.current) clearInterval(voicePoll.current)
      if (hologramHideTimer.current !== null) window.clearTimeout(hologramHideTimer.current)
      window.jarvisDesktop?.hideHologram()
      voice.current?.stop()
      speaker.current?.cancel()
      // The camera must not outlive the page that turned it on.
      if (handsModule.current) {
        void handsModule.current.then((module) => module.disableHands())
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <DeferredScene />
      <Suspense fallback={null}>
        <Hud />
      </Suspense>
      <Suspense fallback={null}>
        <Boot />
      </Suspense>
      <Suspense fallback={null}>
        <Diagnostics />
      </Suspense>
      <Ignition onStart={() => void powerOn()} />
    </>
  )
}
