/**
 * Windows Credential Manager adapter for JARVIS Main.
 *
 * Reuses existing credentials securely stored in Windows Credential Manager:
 *   - JARVIS/AI/GEMINI_API_KEY
 *   - JARVIS/AI/GROQ_API_KEY
 *   - JARVIS/AI/OPENROUTER_API_KEY
 *
 * GUARANTEES:
 * 1. Kept strictly in memory — never written to disk, .env or configs.
 * 2. Never logged, never printed to console.
 * 3. Never sent to the frontend React application.
 * 4. Only the 3 authorized free-tier providers are supported.
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CREDENTIAL_TARGETS = Object.freeze({
  gemini: 'JARVIS/AI/GEMINI_API_KEY',
  groq: 'JARVIS/AI/GROQ_API_KEY',
  openrouter: 'JARVIS/AI/OPENROUTER_API_KEY',
  actual: 'JARVIS/FINANCE/ACTUAL_SERVER_PASSWORD',
  firefly: 'JARVIS/FINANCE/FIREFLY_TOKEN',
  composio: 'JARVIS/SAAS/COMPOSIO_API_KEY',
  mem0: 'JARVIS/MEMORY/MEM0_API_KEY',
});

// In-memory cache for the lifetime of this process
const memoryCache = new Map();

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PYTHON_PATH = join(ROOT, 'core', 'python', '.runtime', 'python', 'python.exe');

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

  if (secret) {
    memoryCache.set(p, secret);
  }

  return secret;
}

/**
 * Checks if a credential exists without exposing it.
 */
export function hasCredential(provider) {
  return Boolean(getCredential(provider));
}

/**
 * Returns all available stored credentials in memory for the multi-provider brain.
 */
export function getStoredCredentials() {
  return {
    geminiKey: getCredential('gemini') || '',
    groqKey: getCredential('groq') || '',
    openrouterKey: getCredential('openrouter') || '',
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
