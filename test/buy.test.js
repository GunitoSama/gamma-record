import { test } from 'node:test';
import assert from 'node:assert/strict';
import { perMillion, priceOf, costUsd, findBalance, baseName } from '../src/buy/chutes.js';

test('prices given per token are turned into per million', () => {
  assert.ok(Math.abs(perMillion('0.0000004') - 0.4) < 1e-12);
  assert.equal(perMillion(0.25), 0.25);
  assert.equal(perMillion('x'), null);
});

test('cost of a call from the price list', () => {
  const price = priceOf({ pricing: { prompt: 0.1, completion: 1 } });
  assert.equal(costUsd(price, { prompt_tokens: 1_000_000, completion_tokens: 0 }), 0.1);
  assert.ok(Math.abs(costUsd(price, { prompt_tokens: 30, completion_tokens: 200 }) - 0.000203) < 1e-12);
  assert.equal(costUsd(price, null), null);
});

test('balance is read only from fields that clearly hold it', () => {
  assert.deepEqual(findBalance({ balance: 9.5 }), { field: 'balance', value: 9.5 });
  assert.deepEqual(findBalance({ credits: '3.2' }), { field: 'credits', value: 3.2 });
  assert.equal(findBalance({ username: 'x' }), null);
});

test('model names match across price lists', () => {
  assert.equal(baseName('Qwen/Qwen3-32B-TEE'), baseName('qwen/qwen3-32b'));
});
