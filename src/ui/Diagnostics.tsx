import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { BRIDGE_HTTP_URL } from '../config'

/**
 * The "why can't he hear me / why can't I hear him" panel.
 *
 * Both halves of the voice loop fail silently by nature. Speech recognition
 * that ignores you and speech synthesis that produces no sound look identical
 * from the outside — nothing throws, nothing logs, the interface carries on as
 * though it were working. Every bug in this loop has therefore cost a round
 * trip of guesswork, and that is the actual problem this fixes: it is not a
 * developer toy, it is the instrument that turns "it doesn't work" into a
 * specific, answerable fact.
 *
 * Press D to show it. It polls rather than subscribing, because the two
 * diagnostic records are plain mutable objects written from outside React —
 * that is deliberate, since the whole point is to observe the loop without
 * changing its timing.
 */

type VoiceDiag = {
  running: boolean
  sessions: number
  heard: string
  heardAt: number
  lastError: string
  wakes: number
  mode: string
  dropped: string
  accepted: number
  restarts: number
  idleMs: number
}

type TtsDiag = {
  engine: string
  spoken: number
  started: number
  failures: number
  lastError: string
  nativeBroken: boolean
  rescued: number
  voice: string
  lastText: string
}

type EvolutionDiag = {
  version?: string
  scheduler?: { running: boolean; jobsCount: number }
  evolution?: { activeSandboxesCount: number; proposalsCount: number }
  plugins?: { activeCount: number }
  providers?: Record<string, { available?: boolean; circuit?: string }>
  recentAlerts?: Array<{ type: string; level: string; message: string }>
}

const MODE_LABELS: Record<string, string> = {
  wake: 'ativação',
  command: 'comando',
  guard: 'interrupção',
  deaf: 'silenciado',
}

const PHASE_LABELS: Record<string, string> = {
  offline: 'desligado',
  boot: 'inicializando',
  dormant: 'em espera',
  waking: 'conectado',
  listening: 'ouvindo',
  thinking: 'processando',
  tooling: 'acessando recursos',
  speaking: 'respondendo',
}

const translateMode = (mode?: string) => MODE_LABELS[mode ?? ''] ?? mode ?? '—'
const translatePhase = (phase: string) => PHASE_LABELS[phase] ?? phase
const ago = (t: number) => (t ? `${((Date.now() - t) / 1000).toFixed(1)}s atrás` : '—')

function Row({ k, v, bad }: { k: string; v: string; bad?: boolean }) {
  return (
    <div className="diag-row">
      <span className="diag-k">{k}</span>
      <span className={bad ? 'diag-v diag-bad' : 'diag-v'}>{v}</span>
    </div>
  )
}

export function Diagnostics() {
  const [open, setOpen] = useState(false)
  const [, tick] = useState(0)
  const [evolution, setEvolution] = useState<EvolutionDiag | null>(null)
  const phase = useStore((s) => s.phase)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'd' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!open) return
    const id = setInterval(() => tick((n) => n + 1), 250)
    return () => clearInterval(id)
  }, [open])

  useEffect(() => {
    if (!open) return
    let alive = true
    const load = () => {
      fetch(`${BRIDGE_HTTP_URL}/api/evolution`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: EvolutionDiag | null) => {
          if (alive && data) setEvolution(data)
        })
        .catch(() => {})
    }
    load()
    const id = setInterval(load, 3000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [open])

  if (!open) return null

  const w = window as unknown as Record<string, unknown>
  const v = (w.__voice ?? {}) as Partial<VoiceDiag>
  const t = (w.__tts ?? {}) as Partial<TtsDiag>

  // The two verdicts worth stating outright, rather than making you infer them
  // from the numbers underneath.
  const earsOk = Boolean(v.running) && (v.accepted ?? 0) > 0
  const mouthOk = (t.started ?? 0) > 0 || (t.rescued ?? 0) > 0

  return (
    <div className="diag" aria-live="polite">
      <div className="diag-head">DIAGNÓSTICO · D para fechar</div>

      <div className="diag-verdict">
        <span className={earsOk ? 'diag-ok' : 'diag-bad'}>
          {earsOk ? '● ouvindo você' : '● não estou ouvindo você'}
        </span>
        <span className={mouthOk ? 'diag-ok' : 'diag-bad'}>
          {mouthOk ? '● falando' : '● sem áudio'}
        </span>
      </div>

      <div className="diag-sec">ESCUTA</div>
      <Row k="reconhecedor" v={v.running ? 'em execução' : 'PARADO'} bad={!v.running} />
      <Row k="sessões" v={String(v.sessions ?? 0)} />
      <Row
        k="sem atividade há"
        v={`${((v.idleMs ?? 0) / 1000).toFixed(1)}s`}
        bad={(v.idleMs ?? 0) > 15000}
      />
      <Row k="reinicializações forçadas" v={String(v.restarts ?? 0)} bad={(v.restarts ?? 0) > 0} />
      <Row k="modo" v={`${translateMode(v.mode)} (fase ${translatePhase(phase)})`} />
      <Row k="reconhecidas" v={String(v.accepted ?? 0)} bad={(v.accepted ?? 0) === 0} />
      <Row k="ativações" v={String(v.wakes ?? 0)} />
      <Row k="última fala" v={v.heard ? `"${v.heard}" ${ago(v.heardAt ?? 0)}` : '— nada ainda'} bad={!v.heard} />
      <Row k="último descarte" v={v.dropped || '—'} bad={Boolean(v.dropped)} />
      <Row k="erro" v={v.lastError || '—'} bad={Boolean(v.lastError)} />

      <div className="diag-sec">FALA · pressione T para testar</div>
      <Row k="mecanismo" v={String(t.engine ?? 'system')} />
      <Row k="voz" v={String(t.voice || '—')} />
      <Row k="enviadas ao sistema" v={String(t.spoken ?? 0)} />
      <Row k="reproduções iniciadas" v={String(t.started ?? 0)} bad={(t.started ?? 0) === 0} />
      <Row k="falhas" v={String(t.failures ?? 0)} bad={(t.failures ?? 0) > 0} />
      <Row k="fallbacks na nuvem" v={String(t.rescued ?? 0)} />
      <Row k="erro" v={t.lastError || '—'} bad={Boolean(t.lastError)} />

      <div className="diag-sec">EVOLUÇÃO & AUTONOMIA (4.0)</div>
      <Row
        k="scheduler proativo"
        v={evolution?.scheduler?.running ? `ativo (${evolution.scheduler.jobsCount} jobs)` : 'aguardando'}
      />
      <Row
        k="sandboxes / propostas R2"
        v={`${evolution?.evolution?.activeSandboxesCount ?? 0} / ${evolution?.evolution?.proposalsCount ?? 0}`}
      />
      <Row
        k="plugins dinâmicos"
        v={String(evolution?.plugins?.activeCount ?? 0)}
      />
      <Row
        k="provedores online"
        v={
          evolution?.providers
            ? Object.entries(evolution.providers)
                .filter(([, st]) => st?.available)
                .map(([name]) => name)
                .join(', ') || 'nenhum'
            : '—'
        }
      />
      <Row
        k="último alerta"
        v={
          evolution?.recentAlerts?.length
            ? evolution.recentAlerts[evolution.recentAlerts.length - 1].message
            : '—'
        }
      />
    </div>
  )
}
