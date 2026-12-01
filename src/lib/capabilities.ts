import { BRIDGE_HTTP_URL } from '../config'

export type Capabilities = {
  stt: boolean
  tts: boolean
}

let current: Capabilities = { stt: false, tts: false }
let probed = false

export function caps(): Capabilities {
  return current
}

export function capabilitiesProbed(): boolean {
  return probed
}

/** The bridge owns all provider credentials; a failed probe keeps local fallbacks available. */
export async function probeCapabilities(): Promise<Capabilities> {
  try {
    const response = await fetch(`${BRIDGE_HTTP_URL}/health`, {
      signal: AbortSignal.timeout(3000),
    })
    if (response.ok) {
      const health = (await response.json()) as { stt?: boolean; tts?: boolean }
      current = { stt: Boolean(health.stt), tts: Boolean(health.tts) }
    }
  } catch {
    // Bridge down or slow: retain browser speech fallbacks.
  }
  probed = true
  return current
}

export function engineLabel(): string {
  if (current.stt && current.tts) return 'ElevenLabs'
  if (current.tts) return 'ElevenLabs voice'
  return 'browser speech'
}
