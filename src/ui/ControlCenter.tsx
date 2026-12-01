import { useCallback, useEffect, useState } from 'react'
import { BRIDGE_HTTP_URL } from '../config'

type SandboxSummary = {
  sandboxId: string
  taskName: string
  branchName: string
  modifiedFilesCount: number
  staticAuditClean: boolean | null
  staticFindingsCount: number | null
  hasProposal: boolean
  createdAt: string
}

type ReviewBundle = {
  sandboxId: string
  taskName: string
  branchName: string
  filesCount: number
  staticAudit?: { clean: boolean; findingsCount: number; findings: Array<{ file: string; severity: string; message: string }> }
  manualReviewChecklist?: string[]
  files: Array<{ relativePath: string; changeType: string; proposedBytes: number; preview: string; truncatedPreview: boolean }>
}

type MemoryItem = {
  key: string
  value: string
  category?: string
  importance?: number
  updated_at?: string
}

const WORKSPACES = ['personal', 'development', 'work', 'home', 'finance'] as const

export function ControlCenter() {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'review' | 'memory'>('review')
  const [sandboxes, setSandboxes] = useState<SandboxSummary[]>([])
  const [selectedBundle, setSelectedBundle] = useState<ReviewBundle | null>(null)
  const [workspace, setWorkspace] = useState<string>('personal')
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [pendingDelete, setPendingDelete] = useState<{ key: string; token: string } | null>(null)
  const [statusMsg, setStatusMsg] = useState<string>('')
  const [offlineMode, setOfflineMode] = useState<boolean>(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'm' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        setOpen((prev) => !prev)
      }
      if (e.key === 'Escape' && open) {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const loadEvolution = useCallback(async () => {
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/evolution`)
      if (!res.ok) return
      const data = await res.json()
      setSandboxes(data?.evolution?.sandboxes ?? [])
      setOfflineMode(Boolean(data?.offlineMode))
    } catch {
      setStatusMsg('Bridge indisponível para carregar sandboxes.')
    }
  }, [])

  const loadMemories = useCallback(async (ws: string) => {
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/memory?workspace=${encodeURIComponent(ws)}`)
      const data = await res.json()
      if (data?.ok) {
        setMemories(Array.isArray(data.items) ? data.items : [])
        setStatusMsg('')
      } else {
        setMemories([])
        setStatusMsg(data?.error || 'Não foi possível ler memórias deste workspace.')
      }
    } catch {
      setStatusMsg('Falha ao consultar memórias na Bridge.')
    }
  }, [])

  useEffect(() => {
    if (!open) return
    if (tab === 'review') void loadEvolution()
    else void loadMemories(workspace)
  }, [open, tab, workspace, loadEvolution, loadMemories])

  const inspectSandbox = async (sandboxId: string) => {
    setStatusMsg('')
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/evolution/sandbox/${encodeURIComponent(sandboxId)}`)
      const data = await res.json()
      if (res.ok) setSelectedBundle(data)
      else setStatusMsg(data?.error || 'Falha ao carregar diff da sandbox.')
    } catch {
      setStatusMsg('Erro ao inspecionar sandbox.')
    }
  }

  const approveSandbox = async (sandboxId: string) => {
    setStatusMsg('Aplicando proposta aprovada em novo branch Git...')
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/evolution/sandbox/${encodeURIComponent(sandboxId)}/approve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userApproved: true }),
      })
      const data = await res.json()
      if (res.ok && data?.success) {
        setStatusMsg(`Proposta aplicada no branch ${data.branchName} (${data.appliedFiles?.length ?? 0} arquivo(s)).`)
        setSelectedBundle(null)
        void loadEvolution()
      } else {
        setStatusMsg(data?.error || 'Não foi possível aplicar a proposta.')
      }
    } catch {
      setStatusMsg('Erro ao aprovar proposta.')
    }
  }

  const discardSandbox = async (sandboxId: string) => {
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/evolution/sandbox/${encodeURIComponent(sandboxId)}/discard`, {
        method: 'POST',
      })
      if (res.ok) {
        setStatusMsg(`Sandbox ${sandboxId} descartada.`)
        if (selectedBundle?.sandboxId === sandboxId) setSelectedBundle(null)
        void loadEvolution()
      }
    } catch {
      setStatusMsg('Erro ao descartar sandbox.')
    }
  }

  const requestDeleteMemory = async (key: string) => {
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/memory/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key, workspace }),
      })
      const data = await res.json()
      if (data?.requires_approval && data?.approval_token) {
        setPendingDelete({ key, token: data.approval_token })
        setStatusMsg(`Confirme a exclusão R2 de "${key}".`)
      } else if (data?.ok) {
        setStatusMsg(`Memória "${key}" removida.`)
        void loadMemories(workspace)
      } else {
        setStatusMsg(data?.error || data?.output || 'Exclusão não autorizada.')
      }
    } catch {
      setStatusMsg('Erro ao solicitar exclusão.')
    }
  }

  const confirmDeleteMemory = async () => {
    if (!pendingDelete) return
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/memory/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key: pendingDelete.key,
          workspace,
          approval_token: pendingDelete.token,
        }),
      })
      const data = await res.json()
      setPendingDelete(null)
      if (data?.ok) {
        setStatusMsg(`Memória "${pendingDelete.key}" apagada com sucesso.`)
        void loadMemories(workspace)
      } else {
        setStatusMsg(data?.error || data?.output || 'Falha ao confirmar exclusão.')
      }
    } catch {
      setStatusMsg('Erro ao confirmar exclusão.')
    }
  }

  if (!open) return null

  return (
    <div className="cc-overlay" role="dialog" aria-label="Central de Controle JARVIS">
      <div className="cc-panel">
        <div className="cc-head">
          <span>CENTRAL JARVIS 4.0 {offlineMode ? '· MODO OFFLINE (OLLAMA)' : ''}</span>
          <div className="cc-tabs">
            <button type="button" className={tab === 'review' ? 'cc-tab active' : 'cc-tab'} onClick={() => setTab('review')}>
              REVISÃO R2 ({sandboxes.length})
            </button>
            <button type="button" className={tab === 'memory' ? 'cc-tab active' : 'cc-tab'} onClick={() => setTab('memory')}>
              MEMÓRIA ({memories.length})
            </button>
            <button type="button" className="cc-close" onClick={() => setOpen(false)}>✕ ESC</button>
          </div>
        </div>

        {statusMsg && <div className="cc-status">{statusMsg}</div>}

        {tab === 'review' ? (
          <div className="cc-body">
            {sandboxes.length === 0 ? (
              <div className="cc-empty">Nenhuma sandbox de auto-programação ativa no momento.</div>
            ) : (
              <div className="cc-list">
                {sandboxes.map((sb) => (
                  <div key={sb.sandboxId} className="cc-item">
                    <div>
                      <strong>{sb.taskName}</strong>
                      <div className="cc-meta">
                        {sb.branchName} · {sb.modifiedFilesCount} arq. · auditoria:{' '}
                        {sb.staticAuditClean === true ? 'limpa' : sb.staticAuditClean === false ? 'alertas' : 'pendente'}
                      </div>
                    </div>
                    <div className="cc-actions">
                      <button type="button" onClick={() => void inspectSandbox(sb.sandboxId)}>Ver diff</button>
                      <button type="button" className="cc-danger" onClick={() => void discardSandbox(sb.sandboxId)}>Descartar</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedBundle && (
              <div className="cc-review">
                <div className="cc-review-head">
                  <strong>Pacote de Revisão R2 · {selectedBundle.branchName}</strong>
                  <button
                    type="button"
                    className="cc-approve"
                    disabled={selectedBundle.staticAudit?.clean === false}
                    onClick={() => void approveSandbox(selectedBundle.sandboxId)}
                  >
                    Aprovar em novo branch Git
                  </button>
                </div>
                {selectedBundle.files.map((f) => (
                  <div key={f.relativePath} className="cc-file">
                    <div className="cc-file-head">
                      <span>[{f.changeType.toUpperCase()}] {f.relativePath}</span>
                      <span>{f.proposedBytes} B</span>
                    </div>
                    <pre className="cc-code">{f.preview}</pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="cc-body">
            <div className="cc-ws-bar">
              {WORKSPACES.map((ws) => (
                <button
                  key={ws}
                  type="button"
                  className={workspace === ws ? 'cc-tab active' : 'cc-tab'}
                  onClick={() => { setPendingDelete(null); setWorkspace(ws) }}
                >
                  {ws}
                </button>
              ))}
            </div>

            {pendingDelete && (
              <div className="cc-confirm">
                <span>Confirmar exclusão definitiva da memória “{pendingDelete.key}” (R2)?</span>
                <button type="button" className="cc-danger" onClick={() => void confirmDeleteMemory()}>Confirmar</button>
                <button type="button" onClick={() => setPendingDelete(null)}>Cancelar</button>
              </div>
            )}

            {memories.length === 0 ? (
              <div className="cc-empty">Nenhuma memória registrada neste workspace.</div>
            ) : (
              <div className="cc-list">
                {memories.map((m) => (
                  <div key={m.key} className="cc-item">
                    <div>
                      <strong>{m.key}</strong> <span className="cc-tag">{m.category || 'fact'} · imp {m.importance ?? 5}</span>
                      <div className="cc-meta">{m.value}</div>
                    </div>
                    <button type="button" className="cc-danger" onClick={() => void requestDeleteMemory(m.key)}>
                      Apagar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
