import test from 'node:test';
import assert from 'node:assert/strict';
import { selectModelForSpecialist } from '../bridge/agent/task_router.mjs';

test('specialists default to local Ollama models', () => {
  for (const name of ['Jarvis Analyst', 'Jarvis Planner', 'Jarvis General', 'Jarvis System', 'Jarvis Memory', 'Jarvis Home']) {
    assert.deepEqual(selectModelForSpecialist(name), {
      provider: 'ollama',
      model: 'qwen3:1.7b',
    }, 'specialist must use local default: ' + name);
  }
});

test('unknown specialists stay local by default', () => {
  assert.deepEqual(selectModelForSpecialist('Unknown Specialist'), {
    provider: 'ollama',
    model: 'qwen3:1.7b',
  });
});

test('the multimodal Gemma specialist remains local and specialized', () => {
  assert.deepEqual(selectModelForSpecialist('Jarvis Gemma'), {
    provider: 'ollama',
    model: 'gemma4:e2b',
  });
});

test('forceLocal keeps specialists on the local provider', () => {
  assert.deepEqual(selectModelForSpecialist('Jarvis Planner', { forceLocal: true }), {
    provider: 'ollama',
    model: 'qwen3:1.7b',
  });
});