import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalWebDiagnostic, createVisualVerificationToolDefinitions } from '../bridge/agent/visual_verification/browser_diagnostic.mjs';

test('LocalWebDiagnostic: inspeciona resposta saudável de frontend local', async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Map([['content-type', 'text/html; charset=utf-8']]),
    text: async () => '<!DOCTYPE html><html><head><title>App</title></head><body><div id="root">Hello JARVIS</div></body></html>',
  });

  const diag = new LocalWebDiagnostic({ fetchImpl: mockFetch });
  const result = await diag.inspectLocalWebApp({ url: 'http://localhost:5173' });

  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(result.hasErrorOverlay, false);
  assert.equal(result.issues.length, 0);
});

test('LocalWebDiagnostic: detecta erro de runtime em HTML', async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Map([['content-type', 'text/html']]),
    text: async () => '<html><body><div>[vite] connecting... Error: Uncaught Error: Crash in Component</div></body></html>',
  });

  const diag = new LocalWebDiagnostic({ fetchImpl: mockFetch });
  const result = await diag.inspectLocalWebApp({ url: 'http://127.0.0.1:5173' });

  assert.equal(result.ok, false);
  assert.equal(result.hasErrorOverlay, true);
  assert.ok(result.issues.includes('vite_runtime_overlay_error'));
});

test('LocalWebDiagnostic: rejeita URLs externas fora da allowlist local', async () => {
  const diag = new LocalWebDiagnostic();
  await assert.rejects(
    () => diag.inspectLocalWebApp({ url: 'https://google.com' }),
    /SecurityViolation/
  );
});

test('createVisualVerificationToolDefinitions: retorna definição válida Zod', () => {
  const defs = createVisualVerificationToolDefinitions();
  assert.equal(defs.length, 1);
  assert.equal(defs[0].name, 'inspect_local_web_app');
});

test('LocalWebDiagnostic: bloqueia redirects e não segue destinos externos', async () => {
  let requestOptions
  const diag = new LocalWebDiagnostic({
    fetchImpl: async (_url, options) => {
      requestOptions = options
      return {
        ok: false,
        status: 302,
        headers: new Map([['location', 'http://169.254.169.254/latest/meta-data']]),
        text: async () => { throw new Error('body should not be read') },
      }
    },
  })

  const result = await diag.inspectLocalWebApp({ url: 'http://localhost:5173' })
  assert.equal(requestOptions.redirect, 'error')
  assert.equal(result.ok, false)
  assert.ok(result.issues.includes('redirect_blocked'))
})
 
test('LocalWebDiagnostic: limita tamanho de resposta e remove query da telemetria', async () => {
  const diag = new LocalWebDiagnostic({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      url: 'http://127.0.0.1:5173/dashboard?access_token=must-not-leak',
      headers: new Map([['content-type', 'text/html']]),
      text: async () => 'x'.repeat(2 * 1024 * 1024 + 1),
    }),
  })

  const result = await diag.inspectLocalWebApp({
    url: 'http://127.0.0.1:5173/dashboard?secret=private',
  })
  assert.equal(result.ok, false)
  assert.ok(result.issues.includes('response_too_large'))
  assert.equal(result.url, 'http://127.0.0.1:5173/dashboard')
  assert.equal(JSON.stringify(result).includes('must-not-leak'), false)
})
 
test('LocalWebDiagnostic: rejeita credenciais embutidas, protocolos e timeouts inválidos', async () => {
  const diag = new LocalWebDiagnostic()
  await assert.rejects(
    () => diag.inspectLocalWebApp({ url: 'http://user:password@localhost:5173' }),
    /SecurityViolation/,
  )
  await assert.rejects(
    () => diag.inspectLocalWebApp({ url: 'file:///etc/passwd' }),
    /SecurityViolation/,
  )
  await assert.rejects(
    () => diag.inspectLocalWebApp({ url: 'http://localhost:5173', timeoutMs: 50 }),
    /timeoutMs/,
  )
})
