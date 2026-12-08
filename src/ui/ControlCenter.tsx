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

type CapabilitySummary = {
  total: number
  executableNowCount: number
  byStatus: Record<string, number>
  modules: Array<{
    moduleId: number
    name: string
    total: number
    executableNow: number
    tested: number
    implemented: number
    partial: number
    planned: number
    blocked: number
  }>
  homeAssistant?: {
    configured?: boolean
    reachable?: boolean
    supportedDomainsCount?: number
    code?: string
  }
}

type CapabilityItem = {
  id: string
  catalogNumber: number
  name: string
  description: string
  moduleId: number
  moduleName: string
  category: string
  specialistAgent: string
  permissionLevel: string
  implementationStatus: string
  validationStatus: string
  requiredTools: string[]
  missingTools: string[]
  dependencies: string[]
  missingDependencies: string[]
  associatedTests: string[]
  executableNow: boolean
  totalExecutions?: number
  successRate?: number | null
  avgExecutionMs?: number | null
}

type MultimodalCard = {
  cardId: string
  type: string
  title: string
  subtitle?: string
  severity: 'info' | 'success' | 'warning' | 'error'
  skillId?: string
  items: Array<{ label: string; value: string; badge?: string; status: string }>
  createdAt: string
}

type OperationsOverview = {
  agents: { total: number; items: Array<{ id: string; name: string; preferredModel: string; maxRiskTier: number; toolsCount: number }> }
  homeAssistant: { configured: boolean; reachable: boolean; code: string; supportedDomainsCount: number; cachedEntitiesCount: number }
  workflows: { total: number; items: Array<{ planId: string; goal: string; status: string; stepsCount: number }> }
  hardware: { platform: string; cpus: number; totalRamMB: number; freeRamMB: number }
  security: {
    recentAuditEvents: number
    informationFlow?: {
      credentialsStripped: number
      injectionsDetected: number
      injectionsBlocked: number
      taintBlocks: number
    } | null
  }
  ipwTelemetry?: {
    gpu?: { available: boolean; name: string; powerWatts: number; vramUsedMB: number | null; vramTotalMB: number | null }
    totals?: { turnsRecorded: number; localTurns: number; freeCloudTurns: number; totalEnergyJoules: number; averageIntelligencePerJoule: number; savingsUsd: number }
  } | null
  knowledgeStore?: { chunksCount: number; documentsCount: number; graphEntitiesCount: number } | null
  capabilities: { total: number; executableNowCount: number; byStatus: Record<string, number> }
}

const WORKSPACES = ['personal', 'development', 'work', 'home', 'finance'] as const
const CAPABILITY_STATUSES = ['ALL', 'TESTED', 'IMPLEMENTED', 'PARTIAL', 'IN_DEVELOPMENT', 'PLANNED', 'BLOCKED', 'FAILED'] as const

export function ControlCenter() {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'review' | 'memory' | 'capabilities' | 'cards' | 'operations'>('review')
  const [sandboxes, setSandboxes] = useState<SandboxSummary[]>([])
  const [selectedBundle, setSelectedBundle] = useState<ReviewBundle | null>(null)
  const [workspace, setWorkspace] = useState<string>('personal')
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [pendingDelete, setPendingDelete] = useState<{ key: string; token: string } | null>(null)
  const [statusMsg, setStatusMsg] = useState<string>('')
  const [offlineMode, setOfflineMode] = useState<boolean>(false)
  const [capSummary, setCapSummary] = useState<CapabilitySummary | null>(null)
  const [capItems, setCapItems] = useState<CapabilityItem[]>([])
  const [capSearch, setCapSearch] = useState<string>('')
  const [capModule, setCapModule] = useState<string>('ALL')
  const [capStatus, setCapStatus] = useState<string>('ALL')
  const [capExecOnly, setCapExecOnly] = useState<boolean>(false)
  const [expandedCapId, setExpandedCapId] = useState<string | null>(null)
  const [multimodalCards, setMultimodalCards] = useState<MultimodalCard[]>([])
  const [opsOverview, setOpsOverview] = useState<OperationsOverview | null>(null)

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

  const loadCapabilities = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: '100' })
      if (capModule !== 'ALL') params.set('moduleId', capModule)
      if (capStatus !== 'ALL') params.set('status', capStatus)
      if (capSearch.trim()) params.set('search', capSearch.trim())
      if (capExecOnly) params.set('executableOnly', 'true')

      const [sumRes, listRes] = await Promise.all([
        fetch(`${BRIDGE_HTTP_URL}/api/capabilities/summary`),
        fetch(`${BRIDGE_HTTP_URL}/api/capabilities?${params.toString()}`),
      ])
      if (sumRes.ok) {
        const sumData = await sumRes.json()
        if (sumData?.ok) setCapSummary(sumData)
      }
      if (listRes.ok) {
        const listData = await listRes.json()
        if (listData?.ok && Array.isArray(listData.items)) {
          setCapItems(listData.items)
          setStatusMsg('')
        }
      }
    } catch {
      setStatusMsg('Bridge indisponível para carregar o Catálogo de 1000 Capacidades.')
    }
  }, [capModule, capStatus, capSearch, capExecOnly])

  const loadMultimodalCards = useCallback(async () => {
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/multimodal/cards?limit=20`)
      if (!res.ok) return
      const data = await res.json()
      if (data?.ok && Array.isArray(data.cards)) {
        setMultimodalCards(data.cards)
        setStatusMsg('')
      }
    } catch {
      setStatusMsg('Bridge indisponível para carregar cards multimodais.')
    }
  }, [])

  const loadOperationsOverview = useCallback(async () => {
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/operations/overview`)
      if (!res.ok) return
      const data = await res.json()
      if (data?.ok) {
        setOpsOverview(data)
        setStatusMsg('')
      }
    } catch {
      setStatusMsg('Bridge indisponível para carregar painel operacional.')
    }
  }, [])

  const triggerMorningDigest = async () => {
    setStatusMsg('Gerando briefing operacional do dia...')
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/api/digest/morning`, { method: 'POST' })
      const data = await res.json()
      if (res.ok && data?.ok) {
        setStatusMsg(data.speech || 'Briefing gerado com sucesso.')
        void loadMultimodalCards()
        void loadOperationsOverview()
      } else {
        setStatusMsg(data?.error || 'Não foi possível gerar o briefing.')
      }
    } catch {
      setStatusMsg('Erro ao solicitar briefing na Bridge.')
    }
  }

  useEffect(() => {
    if (!open) return
    if (tab === 'review') void loadEvolution()
    else if (tab === 'memory') void loadMemories(workspace)
    else if (tab === 'capabilities') void loadCapabilities()
    else if (tab === 'cards') void loadMultimodalCards()
    else void loadOperationsOverview()
  }, [open, tab, workspace, loadEvolution, loadMemories, loadCapabilities, loadMultimodalCards, loadOperationsOverview])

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
            <button type="button" className={tab === 'capabilities' ? 'cc-tab active' : 'cc-tab'} onClick={() => setTab('capabilities')}>
              CAPACIDADES ({capSummary?.total ?? 1000})
            </button>
            <button type="button" className={tab === 'cards' ? 'cc-tab active' : 'cc-tab'} onClick={() => setTab('cards')}>
              CARDS ({multimodalCards.length})
            </button>
            <button type="button" className={tab === 'operations' ? 'cc-tab active' : 'cc-tab'} onClick={() => setTab('operations')}>
              OPERAÇÕES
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
        ) : tab === 'memory' ? (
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
        ) : tab === 'capabilities' ? (
          <div className="cc-body">
            {capSummary && (
              <div className="cc-meta" style={{ marginBottom: 8 }}>
                Total: <strong>{capSummary.total}</strong> · Executáveis agora:{' '}
                <strong>{capSummary.executableNowCount}</strong> · TESTED:{' '}
                <strong>{capSummary.byStatus?.TESTED ?? 0}</strong> · IMPLEMENTED:{' '}
                <strong>{capSummary.byStatus?.IMPLEMENTED ?? 0}</strong> · PARTIAL:{' '}
                <strong>{capSummary.byStatus?.PARTIAL ?? 0}</strong> · PLANNED:{' '}
                <strong>{capSummary.byStatus?.PLANNED ?? 0}</strong> · BLOCKED:{' '}
                <strong>{capSummary.byStatus?.BLOCKED ?? 0}</strong> · Home Assistant:{' '}
                <strong>
                  {capSummary.homeAssistant?.reachable
                    ? 'CONECTADO'
                    : capSummary.homeAssistant?.code || 'NÃO CONFIGURADO'}
                </strong>
              </div>
            )}

            <div className="cc-ws-bar" style={{ flexWrap: 'wrap', gap: 6 }}>
              <input
                type="search"
                value={capSearch}
                onChange={(e) => setCapSearch(e.target.value)}
                placeholder="Buscar por nome, intenção ou ferramenta..."
                aria-label="Buscar capacidade"
                style={{ minWidth: 200, padding: '4px 8px' }}
              />
              <select
                value={capModule}
                onChange={(e) => setCapModule(e.target.value)}
                aria-label="Filtrar por módulo"
              >
                <option value="ALL">Todos os 40 módulos</option>
                {(capSummary?.modules ?? []).map((mod) => (
                  <option key={mod.moduleId} value={String(mod.moduleId)}>
                    M{mod.moduleId} · {mod.name} ({mod.executableNow}/{mod.total})
                  </option>
                ))}
              </select>
              <select
                value={capStatus}
                onChange={(e) => setCapStatus(e.target.value)}
                aria-label="Filtrar por status"
              >
                {CAPABILITY_STATUSES.map((st) => (
                  <option key={st} value={st}>{st === 'ALL' ? 'Todos os status' : st}</option>
                ))}
              </select>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={capExecOnly}
                  onChange={(e) => setCapExecOnly(e.target.checked)}
                />
                Executáveis agora
              </label>
            </div>

            {capItems.length === 0 ? (
              <div className="cc-empty">Nenhuma capacidade encontrada com os filtros atuais.</div>
            ) : (
              <div className="cc-list">
                {capItems.map((cap) => {
                  const expanded = expandedCapId === cap.id
                  return (
                    <div key={cap.id} className="cc-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <div>
                          <strong>#{cap.catalogNumber} {cap.name}</strong>{' '}
                          <span className="cc-tag">{cap.implementationStatus} · {cap.permissionLevel}</span>
                          <div className="cc-meta">
                            M{cap.moduleId} ({cap.moduleName}) · Agente: {cap.specialistAgent} ·{' '}
                            {cap.executableNow ? 'Pronta para execução' : 'Não executável no ambiente atual'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedCapId(expanded ? null : cap.id)}
                        >
                          {expanded ? 'Ocultar' : 'Detalhes'}
                        </button>
                      </div>
                      {expanded && (
                        <div className="cc-meta" style={{ marginTop: 6, borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 6 }}>
                          <div>{cap.description}</div>
                          <div>Ferramentas: {cap.requiredTools.length ? cap.requiredTools.join(', ') : 'nenhuma'}</div>
                          {cap.missingTools.length > 0 && (
                            <div>Ferramentas ausentes: {cap.missingTools.join(', ')}</div>
                          )}
                          <div>Dependências: {cap.dependencies.length ? cap.dependencies.join(', ') : 'nenhuma'}</div>
                          {cap.missingDependencies.length > 0 && (
                            <div>Dependências ausentes: {cap.missingDependencies.join(', ')}</div>
                          )}
                          <div>
                            Validação: {cap.validationStatus} · Testes: {cap.associatedTests.length ? cap.associatedTests.join(', ') : 'nenhum'} ·
                            Execuções: {cap.totalExecutions ?? 0}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : tab === 'cards' ? (
          <div className="cc-body">
            {multimodalCards.length === 0 ? (
              <div className="cc-empty">Nenhum card multimodal emitido nesta sessão.</div>
            ) : (
              <div className="cc-list">
                {multimodalCards.map((card) => (
                  <div key={card.cardId} className="cc-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <div>
                      <strong>{card.title}</strong>{' '}
                      <span className="cc-tag">{card.type} · {card.severity.toUpperCase()}</span>
                      {card.subtitle && <div className="cc-meta">{card.subtitle}</div>}
                    </div>
                    {card.items.length > 0 && (
                      <div className="cc-meta" style={{ marginTop: 6 }}>
                        {card.items.map((it, idx) => (
                          <div key={`${card.cardId}-${idx}`}>
                            <strong>{it.label}:</strong> {it.value} {it.badge ? `[${it.badge}]` : ''}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="cc-body">
            {!opsOverview ? (
              <div className="cc-empty">Carregando telemetria operacional...</div>
            ) : (
              <div className="cc-list">
                <div className="cc-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong>Home Assistant, Hardware &amp; Intelligence Per Watt</strong>
                    <button type="button" onClick={() => void triggerMorningDigest()}>
                      Briefing do Dia
                    </button>
                  </div>
                  <div className="cc-meta">
                    HA: <strong>{opsOverview.homeAssistant.code}</strong> ({opsOverview.homeAssistant.supportedDomainsCount} domínios · {opsOverview.homeAssistant.cachedEntitiesCount} entidades em cache) ·
                    CPU: {opsOverview.hardware.cpus} threads · RAM livre: {opsOverview.hardware.freeRamMB}/{opsOverview.hardware.totalRamMB} MB ·
                    Auditorias R0–R4: {opsOverview.security.recentAuditEvents}
                  </div>
                  {opsOverview.ipwTelemetry && (
                    <div className="cc-meta">
                      Energia: <strong>{opsOverview.ipwTelemetry.gpu?.name || 'CPU'}</strong> ({opsOverview.ipwTelemetry.gpu?.powerWatts ?? 25}W
                      {opsOverview.ipwTelemetry.gpu?.vramTotalMB ? ` · VRAM ${opsOverview.ipwTelemetry.gpu.vramUsedMB}/${opsOverview.ipwTelemetry.gpu.vramTotalMB} MB` : ''}) ·
                      IPJ: {opsOverview.ipwTelemetry.totals?.averageIntelligencePerJoule ?? 0} tok/J ·
                      Economia acumulada ($0.00 gasto): <strong>US$ {(opsOverview.ipwTelemetry.totals?.savingsUsd ?? 0).toFixed(4)}</strong>
                    </div>
                  )}
                  <div className="cc-meta">
                    Fluxo Seguro (Taint/Injection): {opsOverview.security.informationFlow?.taintBlocks ?? 0} bloqueios taint ·{' '}
                    {opsOverview.security.informationFlow?.injectionsDetected ?? 0} injeções neutralizadas ·{' '}
                    {opsOverview.security.informationFlow?.credentialsStripped ?? 0} segredos redigidos ·
                    Grafo Híbrido (BM25+Dense): {opsOverview.knowledgeStore?.documentsCount ?? 0} docs ({opsOverview.knowledgeStore?.graphEntitiesCount ?? 0} entidades)
                  </div>
                </div>
                <div className="cc-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <strong>Capacidades Reais vs Planejadas ({opsOverview.capabilities.total})</strong>
                  <div className="cc-meta">
                    Executáveis agora: <strong>{opsOverview.capabilities.executableNowCount}</strong> ·
                    TESTED: {opsOverview.capabilities.byStatus?.TESTED ?? 0} ·
                    IMPLEMENTED: {opsOverview.capabilities.byStatus?.IMPLEMENTED ?? 0} ·
                    PARTIAL: {opsOverview.capabilities.byStatus?.PARTIAL ?? 0} ·
                    PLANNED: {opsOverview.capabilities.byStatus?.PLANNED ?? 0} ·
                    BLOCKED: {opsOverview.capabilities.byStatus?.BLOCKED ?? 0}
                  </div>
                </div>
                <div className="cc-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <strong>Agentes Especializados ({opsOverview.agents.total})</strong>
                  <div className="cc-meta">
                    {opsOverview.agents.items.map((a) => `${a.name} (R${a.maxRiskTier}, ${a.toolsCount} tools)`).join(' · ')}
                  </div>
                </div>
                <div className="cc-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <strong>Workflows Recentes ({opsOverview.workflows.total})</strong>
                  <div className="cc-meta">
                    {opsOverview.workflows.items.length === 0
                      ? 'Nenhum workflow planejado nesta sessão.'
                      : opsOverview.workflows.items.map((w) => `${w.goal} [${w.status}, ${w.stepsCount} etapas]`).join(' · ')}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
