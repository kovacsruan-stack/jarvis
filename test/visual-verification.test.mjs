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
