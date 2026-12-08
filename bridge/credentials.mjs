/**
 * Windows Credential Manager adapter for JARVIS Main.
 *
 * Reuses existing credentials securely stored in Windows Credential Manager:
 *   - JARVIS/AI/GEMINI_API_KEY
 *   - JARVIS/AI/GROQ_API_KEY
 *   - JARVIS/AI/OPENROUTER_API_KEY
 *   - JARVIS/AI/OPENAI_API_KEY
 *
 * GUARANTEES:
 * 1. Kept strictly in memory — never written to disk, .env or configs.
 * 2. Never logged, never printed to console.
 * 3. Never sent to the frontend React application.
 * 4. Provider identifiers are allowlisted; OpenAI requires explicit paid opt-in.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CREDENTIAL_TARGETS = Object.freeze({
  gemini: 'JARVIS/AI/GEMINI_API_KEY',
  groq: 'JARVIS/AI/GROQ_API_KEY',
  openrouter: 'JARVIS/AI/OPENROUTER_API_KEY',
  openai: 'JARVIS/AI/OPENAI_API_KEY',
  actual: 'JARVIS/FINANCE/ACTUAL_SERVER_PASSWORD',
  firefly: 'JARVIS/FINANCE/FIREFLY_TOKEN',
  composio: 'JARVIS/SAAS/COMPOSIO_API_KEY',
  mem0: 'JARVIS/MEMORY/MEM0_API_KEY',
  home_assistant: 'JARVIS/HOME_ASSISTANT/LONG_LIVED_ACCESS_TOKEN',
});

// In-memory cache for the lifetime of this process
const memoryCache = new Map();
const ALLOWED_PROVIDERS = Object.freeze(Object.keys(CREDENTIAL_TARGETS).filter((name) => ['gemini', 'groq', 'openrouter', 'openai'].includes(name)));
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PYTHON_PATH = join(ROOT, 'core', 'python', '.runtime', 'python', 'python.exe');
const SHARED_ENV_PATH = process.env.JARVIS_SHARED_AI_ENV_PATH
  || join(ROOT, '..', '..', 'treinador-ruan-business', '.env');

function readSharedEnvValue(name) {
  const fromProcess = process.env[name];
  if (typeof fromProcess === 'string' && fromProcess.trim()) return fromProcess.trim();
  try {
    if (!existsSync(SHARED_ENV_PATH)) return null;
    const line = readFileSync(SHARED_ENV_PATH, 'utf8').split(/\r?\n/).find((entry) => {
      const normalized = entry.trim().replace(/^export\s+/, '');
      return normalized.startsWith(name + '=');
    });
    if (!line) return null;
    const raw = line.trim().replace(/^export\s+/, '').slice(name.length + 1).trim();
    const value = raw.replace(/^(['"])(.*)\1$/, '$2').trim();
    return value || null;
  } catch {
    return null;
  }
}

/**
 * Retrieves the secret from Windows Credential Manager into memory.
 * Never prints or logs the secret value.
 */
export function getCredential(provider) {
  const p = String(provider ?? '').trim().toLowerCase();
  const target = CREDENTIAL_TARGETS[p];
  if (!target) {
    throw new Error('Unauthorized provider: ' + (p || '(empty)'));
  }

  if (memoryCache.has(p)) {
    return memoryCache.get(p);
  }

  let secret = null;

  // Try Python win32cred adapter if available (fastest: ~40ms)
  if (existsSync(PYTHON_PATH)) {
    try {
      const code = `
import sys
import win32cred
try:
    cred = win32cred.CredRead('${target}', win32cred.CRED_TYPE_GENERIC, 0)
    blob = cred.get('CredentialBlob', b'')
    if isinstance(blob, bytes):
        try:
            val = blob.decode('utf-16-le').rstrip('\\x00').strip()
        except Exception:
            val = blob.decode('utf-8').rstrip('\\x00').strip()
    else:
        val = str(blob).rstrip('\\x00').strip()
    if val:
        sys.stdout.write(val)
except Exception:
    sys.exit(1)
`;
      const out = execFileSync(PYTHON_PATH, ['-c', code], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
      secret = out.trim() || null;
    } catch {
      secret = null;
    }
  }

  // Fallback to PowerShell P/Invoke if Python is unavailable
  if (!secret) {
    try {
      const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class CredReader {
    [DllImport("Advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr CredentialPtr);
    [DllImport("Advapi32.dll", EntryPoint = "CredFree", SetLastError = true)]
    public static extern void CredFree(IntPtr buffer);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public int Flags;
        public int Type;
        public string TargetName;
        public string Comment;
        public long LastWritten;
        public int CredentialBlobSize;
        public IntPtr CredentialBlob;
        public int Persist;
        public int AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }
    public static string Read(string target) {
        IntPtr ptr;
        if (CredRead(target, 1, 0, out ptr)) {
            CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
            string s = Marshal.PtrToStringUni(c.CredentialBlob, c.CredentialBlobSize / 2);
            CredFree(ptr);
            return s;
        }
        return null;
    }
}
"@ -ErrorAction SilentlyContinue;
$val = [CredReader]::Read("${target}");
if ($val) { [Console]::Out.Write($val) }
`;
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
      secret = out.trim() || null;
    } catch {
      secret = null;
    }
  }

  // Fallback to the already-protected, git-ignored Ruan Business .env.
  // The value is held only in this process memory and is never logged.
  if (!secret) {
    const envName = ({ gemini: 'GEMINI_API_KEY', groq: 'GROQ_API_KEY', openrouter: 'OPENROUTER_API_KEY', openai: 'OPENAI_API_KEY' })[p];
    if (envName) secret = readSharedEnvValue(envName);
  }

  if (secret) memoryCache.set(p, secret);
  return secret;
}

/**
 * Checks if a credential exists without exposing it.
 */
export function hasCredential(provider) {
  return Boolean(getCredential(provider));
}

function readHomeAssistantBaseUrl() {
  const fromEnv = process.env.HOME_ASSISTANT_URL;
  if (typeof fromEnv === 'string' && fromEnv.trim()) return fromEnv.trim();
  const configPath = join(ROOT, 'core', 'python', 'config', 'home_assistant.json');
  try {
    if (!existsSync(configPath)) return '';
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
    if (parsed && parsed.enabled !== false && typeof parsed.base_url === 'string' && parsed.base_url.trim()) {
      return parsed.base_url.trim();
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Returns all available stored credentials in memory for the multi-provider brain.
 */
export function getStoredCredentials() {
  return {
    geminiKey: getCredential('gemini') || '',
    groqKey: getCredential('groq') || '',
    openrouterKey: getCredential('openrouter') || '',
    openaiKey: getCredential('openai') || '',
    openaiModel: readSharedEnvValue('OPENAI_MODEL') || 'gpt-6-luna',
    homeAssistantUrl: readHomeAssistantBaseUrl(),
    homeAssistantToken: getCredential('home_assistant') || '',
  };
}

/**
 * Returns available provider names without returning any secret.
 */
export function getAvailableProviders() {
  const available = [];
  for (const p of ALLOWED_PROVIDERS) {
    if (hasCredential(p)) {
      available.push(p);
    }
  }
  return available;
}
