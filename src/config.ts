/**
 * Renderer configuration.
 *
 * Provider credentials and remote MCP tokens never belong in Vite variables:
 * anything prefixed with VITE_ is shipped to the browser bundle.
 */
function str(raw: unknown): string | undefined {
  const value = typeof raw === 'string' ? raw.trim() : ''
  return value === '' ? undefined : value
}

function choice<T extends string>(
  name: string,
  raw: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  const value = str(raw)
  if (value === undefined) return fallback
  if ((allowed as readonly string[]).includes(value)) return value as T
  console.warn(
    `[jarvis] ${name}="${value}" is not one of ${allowed.join(' | ')} — using "${fallback}".`,
  )
  return fallback
}

function flag(name: string, raw: unknown, fallback: boolean): boolean {
  const value = str(raw)?.toLowerCase()
  if (value === undefined) return fallback
  if (value === 'true' || value === '1') return true
  if (value === 'false' || value === '0') return false
  console.warn(`[jarvis] ${name}="${value}" is not true or false — using ${fallback}.`)
  return fallback
}

/** The desktop renderer is bridge-only; provider SDKs and credentials stay in Node. */
export const BACKEND = 'bridge' as const

function resolveDefaultBridgeWsUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search)
      const portRaw = Number(params.get('bridgePort'))
      if (Number.isInteger(portRaw) && portRaw >= 8787 && portRaw <= 8799) {
        return `ws://127.0.0.1:${portRaw}`
      }
    } catch {
      // Fall back to default IPv4 loopback
    }
  }
  return 'ws://127.0.0.1:8787'
}

export const BRIDGE_WS_URL = str(import.meta.env.VITE_BRIDGE_URL) ?? resolveDefaultBridgeWsUrl()
export const BRIDGE_HTTP_URL = BRIDGE_WS_URL.replace(/^ws/, 'http')

export const USE_ELEVENLABS = flag(
  'VITE_USE_ELEVENLABS',
  import.meta.env.VITE_USE_ELEVENLABS,
  false,
)

export const TTS_ENGINE: 'kokoro' | 'piper' | 'system' = choice(
  'VITE_TTS_ENGINE',
  import.meta.env.VITE_TTS_ENGINE,
  ['kokoro', 'piper', 'system'] as const,
  'piper',
)

export const KOKORO_VOICE = choice(
  'VITE_KOKORO_VOICE',
  import.meta.env.VITE_KOKORO_VOICE,
  ['bm_george', 'bm_fable', 'bm_lewis', 'bm_daniel'] as const,
  'bm_george',
)

export const PIPER_VOICE: 'faber' | 'dii' = choice(
  'VITE_PIPER_VOICE',
  import.meta.env.VITE_PIPER_VOICE,
  ['faber', 'dii'] as const,
  'faber',
)

/** Picovoice's browser SDK requires its app-scoped AccessKey for offline wake-word detection. */
export const env = {
  porcupineKey: str(import.meta.env.VITE_PICOVOICE_ACCESS_KEY) ?? '',
}

export const WAKE_ENGINE: 'speech' | 'porcupine' = env.porcupineKey
  ? 'porcupine'
  : 'speech'
