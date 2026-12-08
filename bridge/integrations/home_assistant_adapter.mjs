/**
 * JARVIS 4.0 — Home Assistant Modular Integration Adapter (Cycle 3)
 *
 * Modular 17-domain Home Assistant adapter with:
 * - REST API client (SSRF-safe, no redirects, timeout-bounded, injectable fetchImpl for mocked tests)
 * - WebSocket real-time state stream client (injectable WebSocketImpl)
 * - TTL entity/service discovery cache
 * - Unavailable/unknown entity diagnostics
 * - Sync with LocalDeviceRegistry
 * - R0–R4 security enforcement (lock & alarm_control_panel require R3 + explicit user + additional auth;
 *   wake word Alexa/JARVIS NEVER grants authorization)
 * - Extensible registry for future IoT protocols (Zigbee, Z-Wave, Matter, MQTT, ESPHome, Shelly,
 *   Tuya, IP cameras, presence sensors, energy meters)
 */

import { z } from 'zod'
import { getStoredCredentials } from '../credentials.mjs'

export const HOME_ASSISTANT_DOMAINS = Object.freeze({
  light: {
    domain: 'light',
    label: 'Iluminação',
    defaultRiskTier: 'R2',
    allowedServices: ['turn_on', 'turn_off', 'toggle'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  switch: {
    domain: 'switch',
    label: 'Interruptores',
    defaultRiskTier: 'R2',
    allowedServices: ['turn_on', 'turn_off', 'toggle'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  plug: {
    domain: 'plug',
    haServiceDomain: 'switch',
    label: 'Tomadas Inteligentes',
    defaultRiskTier: 'R2',
    allowedServices: ['turn_on', 'turn_off', 'toggle'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  fan: {
    domain: 'fan',
    label: 'Ventiladores',
    defaultRiskTier: 'R2',
    allowedServices: ['turn_on', 'turn_off', 'toggle', 'set_percentage', 'oscillate'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  climate: {
    domain: 'climate',
    label: 'Climatização / Ar-condicionado',
    defaultRiskTier: 'R2',
    allowedServices: ['turn_on', 'turn_off', 'set_temperature', 'set_hvac_mode', 'set_fan_mode'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  sensor: {
    domain: 'sensor',
    label: 'Sensores',
    defaultRiskTier: 'R0',
    allowedServices: [],
    readOnly: true,
    requiresAdditionalAuth: false,
  },
  binary_sensor: {
    domain: 'binary_sensor',
    label: 'Sensores Binários / Presença / Abertura',
    defaultRiskTier: 'R0',
    allowedServices: [],
    readOnly: true,
    requiresAdditionalAuth: false,
  },
  cover: {
    domain: 'cover',
    label: 'Cortinas / Persianas / Portões',
    defaultRiskTier: 'R2',
    allowedServices: ['open_cover', 'close_cover', 'stop_cover', 'set_cover_position'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  lock: {
    domain: 'lock',
    label: 'Fechaduras Inteligentes',
    defaultRiskTier: 'R3',
    allowedServices: ['lock', 'unlock'],
    readOnly: false,
    requiresAdditionalAuth: true,
  },
  alarm_control_panel: {
    domain: 'alarm_control_panel',
    label: 'Painel de Alarme',
    defaultRiskTier: 'R3',
    allowedServices: ['alarm_arm_home', 'alarm_arm_away', 'alarm_arm_night', 'alarm_disarm'],
    readOnly: false,
    requiresAdditionalAuth: true,
  },
  media_player: {
    domain: 'media_player',
    label: 'Reprodutores de Mídia / TV',
    defaultRiskTier: 'R2',
    allowedServices: ['turn_on', 'turn_off', 'media_play', 'media_pause', 'media_stop', 'volume_set', 'volume_mute'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  camera: {
    domain: 'camera',
    label: 'Câmeras IP',
    defaultRiskTier: 'R0',
    allowedServices: ['snapshot'],
    readOnly: true,
    requiresAdditionalAuth: false,
  },
  scene: {
    domain: 'scene',
    label: 'Cenas Residenciais',
    defaultRiskTier: 'R2',
    allowedServices: ['turn_on'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  automation: {
    domain: 'automation',
    label: 'Automações Home Assistant',
    defaultRiskTier: 'R2',
    allowedServices: ['trigger', 'turn_on', 'turn_off', 'toggle'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  script: {
    domain: 'script',
    label: 'Scripts Home Assistant',
    defaultRiskTier: 'R2',
    allowedServices: ['turn_on', 'turn_off', 'reload'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  vacuum: {
    domain: 'vacuum',
    label: 'Aspiradores Robô',
    defaultRiskTier: 'R2',
    allowedServices: ['start', 'pause', 'stop', 'return_to_base', 'locate'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
  notify: {
    domain: 'notify',
    label: 'Notificações Residenciais',
    defaultRiskTier: 'R2',
    allowedServices: ['notify', 'persistent_notification'],
    readOnly: false,
    requiresAdditionalAuth: false,
  },
})

export const DEFAULT_FUTURE_IOT_PROTOCOLS = Object.freeze([
  { id: 'zigbee', name: 'Zigbee (ZHA / Zigbee2MQTT)', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'zwave', name: 'Z-Wave JS', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'matter', name: 'Matter / Thread', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'mqtt', name: 'MQTT Broker Local', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'esphome', name: 'ESPHome Local API', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'shelly', name: 'Shelly Local RPC', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'tuya', name: 'Tuya Local / LocalTuya', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'ip_cameras', name: 'Câmeras IP (RTSP / ONVIF)', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'presence_sensors', name: 'Sensores de Presença (mmWave / BLE)', configured: false, status: 'PLANNED_EXTENSIBLE' },
  { id: 'energy_meters', name: 'Medidores de Energia (CT / Smart Plug)', configured: false, status: 'PLANNED_EXTENSIBLE' },
])

function normalizeBaseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return ''
  const trimmed = rawUrl.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('URL do Home Assistant inválida.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL do Home Assistant deve usar protocolo http:// ou https://.')
  }
  return `${parsed.protocol}//${parsed.host}`
}

function inferLogicalDomain(entity) {
  const entityId = String(entity?.entity_id || '')
  const rawDomain = entityId.includes('.') ? entityId.split('.')[0].toLowerCase() : 'unknown'
  if (rawDomain === 'switch') {
    const deviceClass = String(entity?.attributes?.device_class || '').toLowerCase()
    if (deviceClass === 'outlet' || deviceClass === 'plug' || /tomada|plug/i.test(entityId)) {
      return 'plug'
    }
  }
  return rawDomain
}

export class HomeAssistantWebSocketClient {
  constructor({
    baseUrl,
    token,
    WebSocketImpl = globalThis.WebSocket,
    onStateChanged = null,
    autoReconnect = true,
    reconnectDelayMs = 1_000,
    maxReconnectDelayMs = 30_000,
    maxReconnectAttempts = 5,
  } = {}) {
    this.baseUrl = baseUrl ? normalizeBaseUrl(baseUrl) : ''
    this.token = token || ''
    this.WebSocketImpl = WebSocketImpl || null
    this.onStateChanged = typeof onStateChanged === 'function' ? onStateChanged : null
    this.autoReconnect = Boolean(autoReconnect)
    this.reconnectDelayMs = Math.max(20, Number(reconnectDelayMs) || 1_000)
    this.maxReconnectDelayMs = Math.max(this.reconnectDelayMs, Number(maxReconnectDelayMs) || 30_000)
    this.maxReconnectAttempts = Math.max(0, Number(maxReconnectAttempts) || 5)
    this.socket = null
    this.connected = false
    this.authenticated = false
    this.subscriptionId = null
    this.msgSeq = 1
    this.eventsReceived = 0
    this.reconnectAttempts = 0
    this._manualDisconnect = false
    this._reconnectTimer = null
  }

  getWebSocketUrl() {
    if (!this.baseUrl) return ''
    return `${this.baseUrl.replace(/^http/i, 'ws')}/api/websocket`
  }

  _scheduleReconnect() {
    if (!this.autoReconnect || this._manualDisconnect) return false
    if (this.reconnectAttempts >= this.maxReconnectAttempts) return false
    if (this._reconnectTimer) return false

    const delay = Math.min(this.maxReconnectDelayMs, this.reconnectDelayMs * (2 ** this.reconnectAttempts))
    this.reconnectAttempts += 1
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null
      if (!this._manualDisconnect) {
        void this.connect()
      }
    }, delay)
    if (typeof this._reconnectTimer.unref === 'function') {
      this._reconnectTimer.unref()
    }
    return true
  }

  async connect() {
    this._manualDisconnect = false
    if (!this.baseUrl || !this.token) {
      return { ok: false, reason: 'CREDENTIAL_MISSING', message: 'Base URL ou token do Home Assistant ausente.' }
    }
    if (!this.WebSocketImpl) {
      return { ok: false, reason: 'WEBSOCKET_UNAVAILABLE', message: 'Implementação de WebSocket indisponível neste runtime.' }
    }

    const wsUrl = this.getWebSocketUrl()
    return new Promise((resolve) => {
      let settled = false
      const finish = (payload) => {
        if (!settled) {
          settled = true
          resolve(payload)
        }
      }

      try {
        const ws = new this.WebSocketImpl(wsUrl)
        this.socket = ws

        ws.addEventListener('message', (event) => {
          let msg
          try {
            msg = JSON.parse(String(event?.data || '{}'))
          } catch {
            return
          }

          if (msg.type === 'auth_required') {
            ws.send(JSON.stringify({ type: 'auth', access_token: this.token }))
            return
          }

          if (msg.type === 'auth_ok') {
            this.connected = true
            this.authenticated = true
            this.reconnectAttempts = 0
            const subId = this.msgSeq++
            this.subscriptionId = subId
            ws.send(JSON.stringify({ id: subId, type: 'subscribe_events', event_type: 'state_changed' }))
            finish({ ok: true, connected: true, authenticated: true, subscriptionId: subId })
            return
          }

          if (msg.type === 'auth_invalid') {
            this.connected = false
            this.authenticated = false
            this._manualDisconnect = true // Never loop reconnect on bad token
            finish({ ok: false, reason: 'AUTH_INVALID', message: String(msg.message || 'Token inválido.') })
            return
          }

          if (msg.type === 'event' && msg.event?.event_type === 'state_changed') {
            this.eventsReceived += 1
            if (this.onStateChanged) {
              this.onStateChanged(msg.event.data)
            }
          }
        })

        ws.addEventListener('error', () => {
          this.connected = false
          finish({ ok: false, reason: 'WEBSOCKET_ERROR', message: 'Falha na conexão WebSocket do Home Assistant.' })
        })

        ws.addEventListener('close', () => {
          this.connected = false
          this.authenticated = false
          this._scheduleReconnect()
        })
      } catch (err) {
        finish({ ok: false, reason: 'WEBSOCKET_EXCEPTION', message: String(err?.message || err) })
      }
    })
  }

  disconnect() {
    this._manualDisconnect = true
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer)
      this._reconnectTimer = null
    }
    if (this.socket && typeof this.socket.close === 'function') {
      try {
        this.socket.close()
      } catch {
        // Ignore close errors
      }
    }
    this.socket = null
    this.connected = false
    this.authenticated = false
    this.subscriptionId = null
  }

  getStatus() {
    return {
      connected: this.connected,
      authenticated: this.authenticated,
      subscriptionId: this.subscriptionId,
      eventsReceived: this.eventsReceived,
      reconnectAttempts: this.reconnectAttempts,
      autoReconnect: this.autoReconnect,
    }
  }
}

export class HomeAssistantAdapter {
  constructor({
    baseUrl = null,
    token = null,
    fetchImpl = globalThis.fetch,
    WebSocketImpl = globalThis.WebSocket,
    policyLayer = null,
    deviceRegistry = null,
    discoveryTtlMs = 60_000,
    requestTimeoutMs = 5_000,
  } = {}) {
    const stored = (!baseUrl || !token) ? this._safeReadStoredCredentials() : {}
    const resolvedUrl = baseUrl ?? process.env.HOME_ASSISTANT_URL ?? stored.homeAssistantUrl ?? ''
    const resolvedToken = token ?? process.env.HOME_ASSISTANT_TOKEN ?? stored.homeAssistantToken ?? ''

    this.baseUrl = resolvedUrl ? normalizeBaseUrl(resolvedUrl) : ''
    this.token = typeof resolvedToken === 'string' ? resolvedToken.trim() : ''
    this.fetchImpl = fetchImpl
    this.WebSocketImpl = WebSocketImpl
    this.policyLayer = policyLayer
    this.deviceRegistry = deviceRegistry
    this.discoveryTtlMs = Math.max(1_000, Number(discoveryTtlMs) || 60_000)
    this.requestTimeoutMs = Math.max(500, Number(requestTimeoutMs) || 5_000)

    this._entityCache = { fetchedAt: 0, entities: [] }
    this._serviceCache = { fetchedAt: 0, services: [] }
    this._stateListeners = new Set()
    this._stateHistory = new Map()
    this.protocolAdapters = new Map(
      DEFAULT_FUTURE_IOT_PROTOCOLS.map((proto) => [proto.id, { ...proto }])
    )
    this.wsClient = new HomeAssistantWebSocketClient({
      baseUrl: this.baseUrl,
      token: this.token,
      WebSocketImpl: this.WebSocketImpl,
      onStateChanged: (data) => this._handleRealtimeStateChange(data),
    })
  }

  onStateChange(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener precisa ser função.')
    this._stateListeners.add(listener)
    return () => this._stateListeners.delete(listener)
  }

  _safeReadStoredCredentials() {
    try {
      return getStoredCredentials() || {}
    } catch {
      return {}
    }
  }

  _handleRealtimeStateChange(data) {
    const newState = data?.new_state
    if (!newState || !newState.entity_id) return
    const idx = this._entityCache.entities.findIndex((e) => e.entity_id === newState.entity_id)
    if (idx >= 0) {
      this._entityCache.entities[idx] = newState
    } else {
      this._entityCache.entities.push(newState)
    }

    const hist = this._stateHistory.get(newState.entity_id) || []
    hist.push({
      from: data?.old_state?.state ?? null,
      to: newState.state,
      at: new Date().toISOString(),
    })
    if (hist.length > 20) hist.shift()
    this._stateHistory.set(newState.entity_id, hist)

    for (const listener of this._stateListeners) {
      try {
        listener({ entityId: newState.entity_id, newState, oldState: data?.old_state || null })
      } catch {
        // External listeners must never break state stream
      }
    }
  }

  getEntityHistory(entityId) {
    return [...(this._stateHistory.get(String(entityId || '').trim()) || [])]
  }

  /**
   * Executes a domain action under centralized R0-R4 authorization and NEVER treats
   * HTTP 200 as proof of physical execution: re-queries the entity state to verify.
   */
  async executeAndVerifyDomainAction({
    domain,
    service,
    entityId,
    expectedState = null,
    serviceData = {},
    userAuthorized = false,
    additionalAuthConfirmed = false,
    triggeredByWakeWord = false,
  }) {
    const before = entityId ? await this.getEntityState(entityId) : null
    const execResult = await this.executeDomainAction({
      domain,
      service,
      entityId,
      serviceData,
      userAuthorized,
      additionalAuthConfirmed,
      triggeredByWakeWord,
      dryRun: false,
    })
    if (!execResult.ok) {
      return {
        ...execResult,
        verified: false,
        beforeState: before?.ok ? before.state : null,
        afterState: before?.ok ? before.state : null,
      }
    }

    if (!entityId) {
      return { ...execResult, verified: true, beforeState: null, afterState: null }
    }

    const after = await this.getEntityState(entityId)
    const afterState = after?.ok ? after.state : null
    const verified = expectedState
      ? afterState === expectedState
      : Boolean(after?.ok && afterState !== 'unavailable')

    return {
      ...execResult,
      verified,
      expectedState,
      beforeState: before?.ok ? before.state : null,
      afterState,
      verificationNote: verified
        ? `Estado confirmado pós-execução: ${afterState}.`
        : `API respondeu OK, mas estado final '${afterState}' não confirmou '${expectedState || 'disponível'}'.`,
    }
  }

  /**
   * Resolves Portuguese natural-language room/entity phrases (e.g. "luz da sala",
   * "ar do quarto") against discovered/cached Home Assistant entities.
   */
  async resolveEntityByNaturalQuery(query, { domain = null } = {}) {
    const raw = String(query || '').trim()
    if (!raw) {
      return { ok: false, ambiguous: true, matches: [], error: 'Consulta de entidade vazia.' }
    }
    const discovery = await this.discoverEntities({ domain })
    if (!discovery.ok) {
      return { ok: false, code: discovery.code, error: discovery.error, matches: [] }
    }

    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    const tokens = norm(raw)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2 && !['da', 'do', 'de', 'na', 'no', 'os', 'as', 'ligue', 'desligue', 'acenda', 'apague', 'abrir', 'fechar'].includes(t))

    const domainSynonyms = {
      luz: 'light',
      luzes: 'light',
      lampada: 'light',
      lampadas: 'light',
      tomada: 'plug',
      interruptor: 'switch',
      ventilador: 'fan',
      ar: 'climate',
      clima: 'climate',
      termostato: 'climate',
      cortina: 'cover',
      persiana: 'cover',
      fechadura: 'lock',
      porta: 'lock',
      alarme: 'alarm_control_panel',
      tv: 'media_player',
      camera: 'camera',
      aspirador: 'vacuum',
      sensor: 'sensor',
    }

    const inferredDomain = domain || tokens.map((t) => domainSynonyms[t]).find(Boolean) || null

    const scored = discovery.entities
      .map((ent) => {
        const hay = norm(`${ent.friendly_name} ${ent.entity_id} ${ent.attributes?.area_name || ''}`)
        let score = 0
        if (inferredDomain && ent.domain === inferredDomain) score += 2
        for (const tok of tokens) {
          if (hay.includes(tok)) score += 3
        }
        return { entity: ent, score }
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)

    if (scored.length === 0) {
      return { ok: false, ambiguous: false, matches: [], error: `Nenhuma entidade encontrada para '${raw}'.` }
    }

    const topScore = scored[0].score
    const topMatches = scored.filter((s) => s.score === topScore).map((s) => s.entity)
    return {
      ok: true,
      ambiguous: topMatches.length > 1,
      bestMatch: topMatches.length === 1 ? topMatches[0] : null,
      matches: scored.slice(0, 5).map((s) => s.entity),
    }
  }

  isConfigured() {
    return Boolean(this.baseUrl && this.token)
  }

  getSupportedDomains() {
    return Object.keys(HOME_ASSISTANT_DOMAINS)
  }

  getDomainSpec(domain) {
    return HOME_ASSISTANT_DOMAINS[String(domain || '').toLowerCase()] || null
  }

  registerProtocolAdapter(protocolId, spec) {
    const id = String(protocolId || '').trim().toLowerCase()
    if (!id) throw new Error('protocolId obrigatório.')
    this.protocolAdapters.set(id, {
      id,
      name: String(spec?.name || id),
      configured: Boolean(spec?.configured),
      status: String(spec?.status || (spec?.configured ? 'ACTIVE' : 'PLANNED_EXTENSIBLE')),
    })
    return this.protocolAdapters.get(id)
  }

  listProtocolAdapters() {
    return [...this.protocolAdapters.values()]
  }

  invalidateCache() {
    this._entityCache = { fetchedAt: 0, entities: [] }
    this._serviceCache = { fetchedAt: 0, services: [] }
  }

  async _request(endpoint, { method = 'GET', body = null, timeoutMs = this.requestTimeoutMs } = {}) {
    if (!this.baseUrl) {
      return { ok: false, status: 0, code: 'URL_MISSING', error: 'HOME_ASSISTANT_URL não configurado.' }
    }
    if (!this.token) {
      return { ok: false, status: 401, code: 'CREDENTIAL_MISSING', error: 'Token do Home Assistant ausente (configure no Windows Credential Manager).' }
    }
    if (typeof this.fetchImpl !== 'function') {
      return { ok: false, status: 0, code: 'FETCH_UNAVAILABLE', error: 'Cliente HTTP indisponível.' }
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const url = `${this.baseUrl}${endpoint}`
    try {
      const response = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: controller.signal,
      })

      const text = typeof response.text === 'function' ? await response.text() : ''
      let data = null
      if (text) {
        try {
          data = JSON.parse(text)
        } catch {
          data = text
        }
      }

      if (!response.ok) {
        const code = response.status === 401 || response.status === 403 ? 'AUTH_FAILED' : `HTTP_${response.status}`
        return {
          ok: false,
          status: response.status,
          code,
          error: `Home Assistant retornou HTTP ${response.status}`,
          data,
        }
      }

      return { ok: true, status: response.status, data }
    } catch (err) {
      const isTimeout = err?.name === 'AbortError'
      return {
        ok: false,
        status: 0,
        code: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        error: isTimeout ? `Timeout após ${timeoutMs}ms ao conectar ao Home Assistant.` : String(err?.message || err),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async getDiagnostics() {
    const supportedDomains = this.getSupportedDomains()
    const baseInfo = {
      configured: this.isConfigured(),
      hasUrl: Boolean(this.baseUrl),
      hasToken: Boolean(this.token),
      baseUrl: this.baseUrl || null,
      supportedDomainsCount: supportedDomains.length,
      supportedDomains,
      websocket: this.wsClient.getStatus(),
      cache: {
        entitiesCached: this._entityCache.entities.length,
        entitiesAgeMs: this._entityCache.fetchedAt ? Date.now() - this._entityCache.fetchedAt : null,
        ttlMs: this.discoveryTtlMs,
      },
      futureProtocols: this.listProtocolAdapters(),
    }

    if (!this.isConfigured()) {
      return {
        ...baseInfo,
        ok: false,
        reachable: false,
        code: !this.baseUrl ? 'URL_MISSING' : 'CREDENTIAL_MISSING',
        message: !this.baseUrl
          ? 'Home Assistant sem URL configurada.'
          : 'Home Assistant sem token configurado no Windows Credential Manager.',
      }
    }

    const ping = await this._request('/api/')
    return {
      ...baseInfo,
      ok: ping.ok,
      reachable: ping.ok,
      httpStatus: ping.status,
      code: ping.ok ? 'CONNECTED' : ping.code,
      message: ping.ok ? String(ping.data?.message || 'API running.') : ping.error,
    }
  }

  async discoverEntities({ domain = null, forceRefresh = false } = {}) {
    const now = Date.now()
    const cacheValid = !forceRefresh && this._entityCache.fetchedAt > 0 && (now - this._entityCache.fetchedAt) < this.discoveryTtlMs

    let entities = this._entityCache.entities
    let fromCache = true

    if (!cacheValid) {
      const res = await this._request('/api/states')
      if (!res.ok) {
        return { ok: false, code: res.code, error: res.error, entities: [] }
      }
      entities = Array.isArray(res.data) ? res.data : []
      this._entityCache = { fetchedAt: now, entities }
      fromCache = false
    }

    const normalized = entities.map((e) => {
      const logicalDomain = inferLogicalDomain(e)
      const domainSpec = this.getDomainSpec(logicalDomain)
      return {
        entity_id: String(e.entity_id || ''),
        domain: logicalDomain,
        supported: Boolean(domainSpec),
        friendly_name: String(e?.attributes?.friendly_name || e.entity_id || ''),
        state: String(e.state ?? 'unknown'),
        riskTier: domainSpec?.defaultRiskTier || 'R2',
        attributes: e?.attributes || {},
        last_changed: e?.last_changed || null,
      }
    })

    const filtered = domain
      ? normalized.filter((e) => e.domain === String(domain).toLowerCase())
      : normalized

    return {
      ok: true,
      fromCache,
      total: filtered.length,
      entities: filtered,
    }
  }

  async getEntityState(entityId) {
    const safeId = String(entityId || '').trim()
    if (!/^[a-z0-9_]+\.[a-z0-9_]+$/i.test(safeId)) {
      return { ok: false, code: 'INVALID_ENTITY_ID', error: 'entity_id inválido (formato esperado: dominio.nome).' }
    }
    const res = await this._request(`/api/states/${encodeURIComponent(safeId)}`)
    if (!res.ok) {
      return { ok: false, code: res.code, error: res.error }
    }
    const logicalDomain = inferLogicalDomain(res.data)
    return {
      ok: true,
      entity_id: safeId,
      domain: logicalDomain,
      state: String(res.data?.state ?? 'unknown'),
      friendly_name: String(res.data?.attributes?.friendly_name || safeId),
      attributes: res.data?.attributes || {},
      last_changed: res.data?.last_changed || null,
    }
  }

  async listServices({ domain = null, forceRefresh = false } = {}) {
    const now = Date.now()
    const cacheValid = !forceRefresh && this._serviceCache.fetchedAt > 0 && (now - this._serviceCache.fetchedAt) < this.discoveryTtlMs

    let services = this._serviceCache.services
    let fromCache = true

    if (!cacheValid) {
      const res = await this._request('/api/services')
      if (!res.ok) {
        return { ok: false, code: res.code, error: res.error, services: [] }
      }
      services = Array.isArray(res.data) ? res.data : []
      this._serviceCache = { fetchedAt: now, services }
      fromCache = false
    }

    const filtered = domain
      ? services.filter((s) => String(s.domain || '').toLowerCase() === String(domain).toLowerCase())
      : services

    return {
      ok: true,
      fromCache,
      total: filtered.length,
      services: filtered,
    }
  }

  async diagnoseUnavailableEntities({ forceRefresh = false } = {}) {
    const discovery = await this.discoverEntities({ forceRefresh })
    if (!discovery.ok) {
      return { ok: false, code: discovery.code, error: discovery.error, unavailable: [] }
    }

    const unavailable = discovery.entities
      .filter((e) => e.state === 'unavailable' || e.state === 'unknown')
      .map((e) => ({
        entity_id: e.entity_id,
        domain: e.domain,
        friendly_name: e.friendly_name,
        state: e.state,
        recommendation:
          e.state === 'unavailable'
            ? 'Verificar alimentação, conectividade Wi-Fi/Zigbee ou integração no Home Assistant.'
            : 'Entidade ainda sem leitura inicial registrada; aguarde atualização ou force refresh.',
      }))

    return {
      ok: true,
      totalChecked: discovery.total,
      unavailableCount: unavailable.length,
      healthyCount: discovery.total - unavailable.length,
      unavailable,
    }
  }

  async syncToLocalDeviceRegistry(deviceRegistry = this.deviceRegistry, { forceRefresh = false } = {}) {
    if (!deviceRegistry || typeof deviceRegistry.registerEndpoint !== 'function') {
      return { ok: false, code: 'DEVICE_REGISTRY_MISSING', error: 'LocalDeviceRegistry não disponível.' }
    }

    const discovery = await this.discoverEntities({ forceRefresh })
    if (!discovery.ok) {
      return { ok: false, code: discovery.code, error: discovery.error, syncedCount: 0 }
    }

    let syncedCount = 0
    for (const entity of discovery.entities) {
      if (!entity.supported) continue
      const spec = this.getDomainSpec(entity.domain)
      deviceRegistry.registerEndpoint({
        endpointId: `ha:${entity.entity_id}`,
        friendlyName: entity.friendly_name,
        description: `Home Assistant (${spec.label})`,
        manufacturerName: 'Home Assistant',
        displayCategories: [entity.domain.toUpperCase()],
        capabilities: spec.allowedServices.length > 0 ? spec.allowedServices : ['read_state'],
        metadata: {
          source: 'home_assistant',
          entityId: entity.entity_id,
          domain: entity.domain,
          state: entity.state,
          riskTier: spec.defaultRiskTier,
          online: entity.state !== 'unavailable',
        },
      })
      syncedCount += 1
    }

    return {
      ok: true,
      syncedCount,
      totalDiscovered: discovery.total,
    }
  }

  async executeDomainAction({
    domain,
    service,
    entityId = null,
    serviceData = {},
    userAuthorized = false,
    additionalAuthConfirmed = false,
    triggeredByWakeWord = false,
    dryRun = false,
  }) {
    const normalizedDomain = String(domain || '').trim().toLowerCase()
    const normalizedService = String(service || '').trim().toLowerCase()
    const spec = this.getDomainSpec(normalizedDomain)

    if (!spec) {
      return {
        ok: false,
        code: 'UNSUPPORTED_DOMAIN',
        error: `Domínio '${normalizedDomain}' não suportado pelo adaptador Home Assistant.`,
      }
    }

    if (spec.readOnly && !spec.allowedServices.includes(normalizedService)) {
      return {
        ok: false,
        code: 'READ_ONLY_DOMAIN',
        error: `Domínio '${normalizedDomain}' é somente leitura; serviço '${normalizedService}' não permitido.`,
      }
    }

    if (!spec.allowedServices.includes(normalizedService)) {
      return {
        ok: false,
        code: 'SERVICE_NOT_ALLOWED',
        error: `Serviço '${normalizedService}' não permitido no domínio '${normalizedDomain}'. Permitidos: ${spec.allowedServices.join(', ')}`,
      }
    }

    // Wake word (Alexa/JARVIS) NEVER grants authorization for R2/R3 actions.
    const effectiveUserAuthorized = triggeredByWakeWord ? false : Boolean(userAuthorized)
    const effectiveAdditionalAuth = triggeredByWakeWord ? false : Boolean(additionalAuthConfirmed)

    if (spec.requiresAdditionalAuth && (!effectiveUserAuthorized || !effectiveAdditionalAuth)) {
      return {
        ok: false,
        code: 'R3_AUTHORIZATION_REQUIRED',
        riskTier: 'R3',
        error: `Ação crítica em '${normalizedDomain}.${normalizedService}' requer autorização explícita do usuário e confirmação adicional (wake word não autoriza).`,
      }
    }

    if (spec.defaultRiskTier === 'R2' && !effectiveUserAuthorized) {
      return {
        ok: false,
        code: 'R2_AUTHORIZATION_REQUIRED',
        riskTier: 'R2',
        error: `Ação operacional em '${normalizedDomain}.${normalizedService}' requer autorização explícita do usuário (R2).`,
      }
    }

    if (this.policyLayer && typeof this.policyLayer.evaluate === 'function') {
      const evalRes = this.policyLayer.evaluate({
        operation: `ha:${normalizedDomain}.${normalizedService}`,
        description: `Home Assistant ${normalizedDomain}.${normalizedService} ${entityId || ''}`,
        args: { entityId, domain: normalizedDomain, triggeredByWakeWord },
        userAuthorized: effectiveUserAuthorized,
        writeModeEnabled: effectiveUserAuthorized,
      })
      if (!evalRes.allowed) {
        return {
          ok: false,
          code: 'POLICY_DENIED',
          riskTier: spec.defaultRiskTier,
          error: evalRes.reason || 'Ação bloqueada pela ExecutionPolicyLayer.',
        }
      }
    }

    const haDomain = spec.haServiceDomain || spec.domain
    const payload = {
      ...(serviceData && typeof serviceData === 'object' ? serviceData : {}),
      ...(entityId ? { entity_id: String(entityId) } : {}),
    }

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        domain: normalizedDomain,
        haServiceDomain: haDomain,
        service: normalizedService,
        riskTier: spec.defaultRiskTier,
        payload,
      }
    }

    const res = await this._request(`/api/services/${encodeURIComponent(haDomain)}/${encodeURIComponent(normalizedService)}`, {
      method: 'POST',
      body: payload,
    })

    if (!res.ok) {
      return {
        ok: false,
        code: res.code,
        error: res.error,
        domain: normalizedDomain,
        service: normalizedService,
      }
    }

    return {
      ok: true,
      domain: normalizedDomain,
      haServiceDomain: haDomain,
      service: normalizedService,
      riskTier: spec.defaultRiskTier,
      entityId: entityId || null,
      result: res.data,
    }
  }
}

export function createHomeAssistantAdapterToolDefinitions(adapter) {
  return [
    {
      name: 'ha_adapter_diagnostics',
      description: 'Retorna diagnóstico completo da integração Home Assistant (conectividade, 17 domínios suportados, WebSocket, cache e protocolos IoT futuros).',
      inputSchema: z.object({}),
      handler: async () => adapter.getDiagnostics(),
    },
    {
      name: 'ha_discover_entities',
      description: 'Descobre entidades no Home Assistant com cache TTL e filtro opcional por domínio.',
      inputSchema: z.object({
        domain: z.string().optional().describe('Domínio opcional (ex: light, switch, plug, climate, sensor, lock)'),
        forceRefresh: z.boolean().optional().default(false),
      }),
      handler: async ({ domain, forceRefresh }) => adapter.discoverEntities({ domain, forceRefresh }),
    },
    {
      name: 'ha_get_entity_state',
      description: 'Consulta o estado atual de uma entidade específica do Home Assistant (somente leitura R0).',
      inputSchema: z.object({
        entityId: z.string().min(3).describe('Identificador da entidade (ex: light.sala)'),
      }),
      handler: async ({ entityId }) => adapter.getEntityState(entityId),
    },
    {
      name: 'ha_list_services',
      description: 'Lista serviços disponíveis no Home Assistant, opcionalmente filtrados por domínio.',
      inputSchema: z.object({
        domain: z.string().optional(),
        forceRefresh: z.boolean().optional().default(false),
      }),
      handler: async ({ domain, forceRefresh }) => adapter.listServices({ domain, forceRefresh }),
    },
    {
      name: 'ha_sync_local_devices',
      description: 'Sincroniza entidades descobertas do Home Assistant com o LocalDeviceRegistry do JARVIS.',
      inputSchema: z.object({
        forceRefresh: z.boolean().optional().default(false),
      }),
      handler: async ({ forceRefresh }) => adapter.syncToLocalDeviceRegistry(adapter.deviceRegistry, { forceRefresh }),
    },
    {
      name: 'ha_diagnose_unavailable',
      description: 'Diagnostica dispositivos indisponíveis (unavailable) ou sem estado (unknown) no Home Assistant.',
      inputSchema: z.object({
        forceRefresh: z.boolean().optional().default(false),
      }),
      handler: async ({ forceRefresh }) => adapter.diagnoseUnavailableEntities({ forceRefresh }),
    },
    {
      name: 'ha_execute_domain_action',
      description: 'Executa ação controlada em um dos 17 domínios do Home Assistant respeitando política R0–R3 (fechaduras e alarmes exigem R3 com autorização adicional; wake word nunca autoriza).',
      inputSchema: z.object({
        domain: z.string().min(2),
        service: z.string().min(2),
        entityId: z.string().optional(),
        serviceData: z.record(z.any()).optional(),
        userAuthorized: z.boolean().optional().default(false),
        additionalAuthConfirmed: z.boolean().optional().default(false),
        triggeredByWakeWord: z.boolean().optional().default(false),
        dryRun: z.boolean().optional().default(false),
      }),
      handler: async (args) => adapter.executeDomainAction(args),
    },
  ]
}
