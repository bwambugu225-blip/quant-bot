import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSISTANT_TOOLS, GROQ_MODEL } from '../src/lib/groq.js';

test('Groq uses the configured production model', () => {
  assert.equal(GROQ_MODEL, 'openai/gpt-oss-120b');
});

test('the assistant can set up the desk but never places orders', () => {
  const names = ASSISTANT_TOOLS.map(t => t.function.name);
  assert.ok(names.includes('set_market'));
  assert.ok(names.includes('set_barrier'));
  assert.ok(names.includes('set_ai_auto'));
  for (const forbidden of ['place_touch', 'place_multiplier', 'close_position']) {
    assert.equal(names.includes(forbidden), false);
  }
});
