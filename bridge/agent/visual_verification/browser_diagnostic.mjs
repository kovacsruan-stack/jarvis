/**
 * JARVIS 4.0 — Local Web & Visual Verification Engine
 * Diagnóstico automatizado de frontends e aplicações web em desenvolvimento local (localhost)
 * sem necessidade de ferramentas externas ou execução de código arbitrário.
 */

import { z } from 'zod';

export class LocalWebDiagnostic {
  constructor({ fetchImpl = globalThis.fetch } = {}) {
    this.fetchImpl = fetchImpl;
  }

  /**
   * Inspeciona uma aplicação web rodando localmente (ex: localhost:5173, 127.0.0.1:8787)
   */
  async inspectLocalWebApp({ url = 'http://127.0.0.1:5173', timeoutMs = 3000 } = {}) {
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error(`URL inválida: "${url}"`);
    }

    // Política de segurança estrita: apenas loopback local é permitido
    const isLocal =
      parsedUrl.hostname === 'localhost' ||
      parsedUrl.hostname === '127.0.0.1' ||
      parsedUrl.hostname === '::1';

    if (!isLocal) {
      throw new Error(
        `[SecurityViolation] Apenas endpoints locais (localhost/127.0.0.1) podem ser inspecionados. URL rejeitada: "${url}"`
      );
    }

    const start = Date.now();
    try {
      const response = await this.fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
      });

      const responseTimeMs = Date.now() - start;
      const contentType = response.headers.get('content-type') || '';
      const text = await response.text();

      // Diagnóstico de erros comuns em frontends Vite / React
      const issues = [];
      if (!response.ok) {
        issues.push(`HTTP_STATUS_${response.status}`);
      }
      if (text.includes('[vite] connecting...') && text.includes('Error:')) {
        issues.push('vite_runtime_overlay_error');
      }
      if (text.includes('Uncaught Error:') || text.includes('ReferenceError:') || text.includes('SyntaxError:')) {
        issues.push('javascript_unhandled_exception');
      }
      if (text.trim().length < 50 && response.ok) {
        issues.push('blank_or_truncated_html');
      }

      return {
        url,
        status: response.status,
        ok: response.ok && issues.length === 0,
        responseTimeMs,
        contentType,
        contentLength: text.length,
        hasErrorOverlay: issues.length > 0,
        issues,
        diagnosedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        url,
        status: null,
        ok: false,
        error: err.name === 'TimeoutError' ? 'timeout' : err.message,
        hasErrorOverlay: false,
        issues: ['server_unreachable_or_offline'],
        diagnosedAt: new Date().toISOString(),
      };
    }
  }
}

/**
 * Cria definições Zod para a ferramenta de diagnóstico visual e web local
 */
export function createVisualVerificationToolDefinitions(options = {}) {
  const diag = new LocalWebDiagnostic(options);

  return [
    {
      name: 'inspect_local_web_app',
      description: 'Inspeciona uma aplicação web ou frontend local (localhost) para detectar falhas de carregamento e overlays de erro.',
      inputSchema: z.object({
        url: z.string().default('http://127.0.0.1:5173').describe('URL local a ser inspecionada (apenas localhost/127.0.0.1)'),
        timeoutMs: z.number().int().min(500).max(10_000).default(3000),
      }),
      handler: async (args) => diag.inspectLocalWebApp(args),
    },
  ];
}
