import test from 'node:test';
import assert from 'node:assert/strict';
import { getCredential, hasCredential, getAvailableProviders } from '../bridge/credentials.mjs';

test('credentials adapter rejects unauthorized providers', () => {
  assert.equal(typeof hasCredential('openai'), 'boolean');
  assert.throws(() => getCredential('anthropic'), /Unauthorized provider/);
  assert.throws(() => getCredential('unknown_cloud'), /Unauthorized provider/);
});

test('credentials adapter detects authorized providers in Windows Credential Manager', { skip: process.env.JARVIS_TEST_WINDOWS_CREDENTIALS !== 'true' }, () => {
  const available = getAvailableProviders();
  assert.ok(Array.isArray(available));
  assert.ok(available.includes('gemini'), 'gemini must be available in Windows Credential Manager');
  assert.ok(available.includes('groq'), 'groq must be available in Windows Credential Manager');
  assert.ok(available.includes('openrouter'), 'openrouter must be available in secure credential sources');
  assert.ok(available.includes('openai'), 'openai must be available in secure credential sources');
});

test('hasCredential returns boolean without exposing secrets', () => {
  assert.equal(typeof hasCredential('gemini'), 'boolean');
  assert.equal(typeof hasCredential('groq'), 'boolean');
  assert.equal(typeof hasCredential('openrouter'), 'boolean');
  assert.equal(typeof hasCredential('openai'), 'boolean');
});

test('getCredential returns string in memory without writing to files', { skip: process.env.JARVIS_TEST_WINDOWS_CREDENTIALS !== 'true' }, () => {
  const gemini = getCredential('gemini');
  assert.ok(gemini && typeof gemini === 'string');
  assert.ok(gemini.length > 10);

  const groq = getCredential('groq');
  assert.ok(groq && typeof groq === 'string');
  assert.ok(groq.length > 10);

  const openrouter = getCredential('openrouter');
  assert.ok(openrouter && typeof openrouter === 'string');
  assert.ok(openrouter.length > 10);
});

test('credential adapter accepts only the additional fixed integration targets', () => {
  assert.throws(() => getCredential('arbitrary'), /Unauthorized provider/)
  assert.throws(() => getCredential('../actual'), /Unauthorized provider/)
  assert.equal(typeof hasCredential('actual'), 'boolean')
  assert.equal(typeof hasCredential('firefly'), 'boolean')
  assert.equal(typeof hasCredential('composio'), 'boolean')
})
