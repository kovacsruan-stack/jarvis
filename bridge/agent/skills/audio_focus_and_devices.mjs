/**
 * JARVIS 4.0 — Audio Focus Manager, Dialog UX State Aggregator & Smart Device Registry.
 *
 * Architecturally inspired by:
 *  - AVS Device SDK (Apache-2.0): Activity Focus Manager (AFML) channels
 *    (DIALOG > ALERTS > COMMUNICATIONS > MEDIA) and DialogUXStateAggregator
 *    (IDLE / LISTENING / THINKING / SPEAKING / EXPECTING_SLOT).
 *  - alexa-smarthome (Apache-2.0 / MIT): Capability Interfaces
 *    (Discovery, PowerController, ThermostatController, BrightnessController).
 *
 * 100% local execution with zero Amazon cloud dependency.
 */

import { z } from 'zod'

export const AUDIO_CHANNELS = Object.freeze({
  DIALOG: { name: 'DIALOG', priority: 100 },
  ALERTS: { name: 'ALERTS', priority: 200 },
  COMMUNICATIONS: { name: 'COMMUNICATIONS', priority: 300 },
  MEDIA: { name: 'MEDIA', priority: 400 },
})

export const FOCUS_STATES = Object.freeze({
  FOREGROUND: 'FOREGROUND',
  BACKGROUND: 'BACKGROUND',
  NONE: 'NONE',
})

export class AudioFocusManager {
  constructor() {
    this.activeChannels = new Map() // channelName -> { interfaceName, priority, state, onFocusChanged }
  }

  acquireChannel(channelName, interfaceName, onFocusChanged = () => {}) {
    const def = AUDIO_CHANNELS[channelName]
    if (!def) throw new Error(`Canal de áudio desconhecido: ${channelName}`)

    this.activeChannels.set(channelName, {
      channelName,
      interfaceName: String(interfaceName || channelName),
      priority: def.priority,
      state: FOCUS_STATES.NONE,
      onFocusChanged,
    })
    this._recomputeFocus()
    return this.getChannelState(channelName)
  }

  releaseChannel(channelName) {
    const existing = this.activeChannels.get(channelName)
    if (!existing) return false
    this.activeChannels.delete(channelName)
    try { existing.onFocusChanged(FOCUS_STATES.NONE) } catch {}
    this._recomputeFocus()
    return true
  }

  /**
   * Barge-in: immediately yields DIALOG/TTS when user interrupts.
   */
  interruptDialog() {
    return this.releaseChannel('DIALOG')
  }

  _recomputeFocus() {
    const sorted = [...this.activeChannels.values()].sort((a, b) => a.priority - b.priority)
    sorted.forEach((entry, idx) => {
      const nextState = idx === 0 ? FOCUS_STATES.FOREGROUND : FOCUS_STATES.BACKGROUND
      if (entry.state !== nextState) {
        entry.state = nextState
        try { entry.onFocusChanged(nextState) } catch {}
      }
    })
  }

  getChannelState(channelName) {
    return this.activeChannels.get(channelName)?.state || FOCUS_STATES.NONE
  }

  getSnapshot() {
    return [...this.activeChannels.values()].map((c) => ({
      channel: c.channelName,
      interfaceName: c.interfaceName,
      priority: c.priority,
      state: c.state,
    }))
  }
}

export const DIALOG_UX_STATES = Object.freeze({
  IDLE: 'IDLE',
  LISTENING: 'LISTENING',
  THINKING: 'THINKING',
  SPEAKING: 'SPEAKING',
  EXPECTING_SLOT: 'EXPECTING_SLOT',
})

export class DialogUXStateAggregator {
  constructor() {
    this.state = DIALOG_UX_STATES.IDLE
    this.listeners = new Set()
    this.history = []
  }

  setState(nextState) {
    if (!Object.values(DIALOG_UX_STATES).includes(nextState)) {
      throw new Error(`Estado de diálogo inválido: ${nextState}`)
    }
    if (this.state === nextState) return this.state
    const prev = this.state
    this.state = nextState
    const event = { from: prev, to: nextState, at: new Date().toISOString() }
    this.history.push(event)
    if (this.history.length > 30) this.history.shift()
    for (const fn of this.listeners) {
      try { fn(event) } catch {}
    }
    return this.state
  }

  subscribe(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot() {
    return {
      state: this.state,
      recentTransitions: this.history.slice(-10),
    }
  }
}

/**
 * Local Smart Home & Endpoint Capability Registry (alexa-smarthome Capability Interface pattern).
 */
export const CAPABILITY_INTERFACES = Object.freeze([
  'Jarvis.Discovery',
  'Jarvis.PowerController',
  'Jarvis.BrightnessController',
  'Jarvis.ThermostatController',
  'Jarvis.SensorMonitor',
  'Jarvis.SystemEndpoint',
])

export class LocalDeviceRegistry {
  constructor() {
    this.endpoints = new Map()
    // Register local desktop host as a built-in discoverable endpoint
    this.registerEndpoint({
      endpointId: 'local_desktop_host',
      friendlyName: 'Computador Principal Windows',
      manufacturer: 'JARVIS Local',
      category: 'COMPUTER',
      capabilities: ['Jarvis.Discovery', 'Jarvis.SystemEndpoint'],
      state: { online: true, powerState: 'ON' },
    })
  }

  registerEndpoint(endpoint) {
    if (!endpoint || typeof endpoint.endpointId !== 'string' || !endpoint.endpointId.trim()) {
      throw new TypeError('endpointId é obrigatório.')
    }
    const caps = Array.isArray(endpoint.capabilities)
      ? endpoint.capabilities.filter((c) => CAPABILITY_INTERFACES.includes(c))
      : ['Jarvis.Discovery']
    const record = {
      endpointId: endpoint.endpointId.trim().slice(0, 64),
      friendlyName: String(endpoint.friendlyName || endpoint.endpointId).slice(0, 100),
      manufacturer: String(endpoint.manufacturer || 'Local').slice(0, 80),
      category: String(endpoint.category || 'OTHER').slice(0, 40),
      capabilities: caps.length > 0 ? caps : ['Jarvis.Discovery'],
      state: endpoint.state && typeof endpoint.state === 'object' ? { ...endpoint.state } : {},
      discoveredAt: new Date().toISOString(),
    }
    this.endpoints.set(record.endpointId, record)
    return record
  }

  discoverEndpoints({ category = null, capability = null } = {}) {
    let items = [...this.endpoints.values()]
    if (category) items = items.filter((e) => e.category.toLowerCase() === String(category).toLowerCase())
    if (capability) items = items.filter((e) => e.capabilities.includes(capability))
    return items.map((e) => ({ ...e, capabilities: [...e.capabilities], state: { ...e.state } }))
  }

  executeDirective({ endpointId, interfaceName, directive, payload = {}, userAuthorized = false } = {}) {
    const ep = this.endpoints.get(endpointId)
    if (!ep) return { success: false, error: 'ENDPOINT_NOT_FOUND' }
    if (!ep.capabilities.includes(interfaceName)) {
      return { success: false, error: 'UNSUPPORTED_CAPABILITY' }
    }

    // Mutating directives require explicit R2 user authorization
    if (interfaceName !== 'Jarvis.Discovery' && interfaceName !== 'Jarvis.SensorMonitor' && userAuthorized !== true) {
      return {
        success: false,
        requiresAuthorization: true,
        error: 'AUTHORIZATION_REQUIRED',
        message: `Diretiva ${interfaceName}.${directive} em "${ep.friendlyName}" exige autorização explícita (R2).`,
      }
    }

    if (interfaceName === 'Jarvis.PowerController') {
      if (directive === 'TurnOn') ep.state.powerState = 'ON'
      else if (directive === 'TurnOff') ep.state.powerState = 'OFF'
      else return { success: false, error: 'INVALID_DIRECTIVE' }
    } else if (interfaceName === 'Jarvis.BrightnessController' && directive === 'SetBrightness') {
      const level = Math.max(0, Math.min(100, Number(payload.brightness) || 0))
      ep.state.brightness = level
    } else if (interfaceName === 'Jarvis.ThermostatController' && directive === 'SetTargetTemperature') {
      const temp = Math.max(16, Math.min(30, Number(payload.temperature) || 22))
      ep.state.targetTemperature = temp
    }

    return { success: true, endpointId, interfaceName, directive, state: { ...ep.state } }
  }
}

export function createDeviceRegistryToolDefinitions(deviceRegistry) {
  if (!deviceRegistry) return []
  return [
    {
      name: 'discover_local_devices',
      description: 'Descobre dispositivos e endpoints registrados localmente com suas interfaces de capacidade (estilo Capability Interface).',
      inputSchema: z.object({
        category: z.string().max(40).optional(),
        capability: z.string().max(60).optional(),
      }),
      handler: async (args) => ({
        endpoints: deviceRegistry.discoverEndpoints(args),
      }),
    },
  ]
}
