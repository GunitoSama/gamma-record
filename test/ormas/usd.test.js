// Test for a small paid coding task (Subnet Ledger test purchase at Ormas, SN76).
// The task: write src/util/usd.js so that this test passes. Nothing else uses it yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatUsd } from '../../src/util/usd.js';

test('whole and cent amounts', () => {
  assert.equal(formatUsd(0), '$0.00');
  assert.equal(formatUsd(1), '$1.00');
  assert.equal(formatUsd(2.5), '$2.50');
  assert.equal(formatUsd(1234.5), '$1,234.50');
  assert.equal(formatUsd(1234567.891), '$1,234,567.89');
});

test('amounts under one cent keep two significant digits', () => {
  assert.equal(formatUsd(0.000069), '$0.000069');
  assert.equal(formatUsd(0.00139), '$0.0014');
});

test('negative amounts and bad input', () => {
  assert.equal(formatUsd(-3.5), '-$3.50');
  assert.equal(formatUsd(NaN), '—');
  assert.equal(formatUsd('3'), '—');
});
