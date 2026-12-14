import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const CLI = new URL('../interactive-swe/cli.mjs', import.meta.url).pathname;

function runCli(args, env = {}) {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-cli-'));
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GREAT_PLAN_EVAL_CACHE: cache, ...env },
    timeout: 60000,
  });
  fs.rmSync(cache, { recursive: true, force: true });
  return result;
}

test('cli help exits zero and lists commands', () => {
  const result = runCli(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /selftest/);
  assert.match(result.stdout, /--confirm-live/);
});

test('cli rejects an unknown command', () => {
  const result = runCli(['nope']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unknown command/);
});

test('run is gated before any live work', () => {
  const result = runCli(['run', '--arm', 'full', '--issue-mode', 'hidden', '--limit', '1']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--confirm-live/);
});

test('clean refuses nothing outside the cache', () => {
  const result = runCli(['clean']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /removed/);
});
test('run configuration files fail offline with their path for every invalid shape', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-cli-config-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'comparison.json');
  const rejected = [null, [], '{invalid', { schemaVersion: 2 }, { schemaVersion: 1, extra: true }, { schemaVersion: 1, variant: 7 }, { schemaVersion: 1, compatibility: { model: 3 } }];
  for (const value of rejected) {
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    const result = runCli(['run', '--comparison-file', file]);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(file), result.stderr);
  }
  const missing = path.join(root, 'missing.json');
  const result = runCli(['run', '--comparison-file', missing]);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(missing));
  const unreadable = runCli(['run', '--comparison-file', root]);
  assert.equal(unreadable.status, 1);
  assert.ok(unreadable.stderr.includes(root));
  const prices = path.join(root, 'prices.json');
  for (const value of [{ schemaVersion: 2 }, { schemaVersion: 1, extra: 1 }, { schemaVersion: 1, prices: [] }, { schemaVersion: 1, prices: { 'p/m': { inputTokens: -1 } } }]) {
    fs.writeFileSync(prices, JSON.stringify(value));
    const rejectedPrice = runCli(['run', '--prices-file', prices]);
    assert.equal(rejectedPrice.status, 1);
    assert.ok(rejectedPrice.stderr.includes(prices));
  }
});

test('valid local comparison and price files load and forward to offline runBatch', async t => {
  const { readRunInputFiles } = await import('../interactive-swe/runner/input-files.mjs');
  const { runBatch } = await import('../interactive-swe/runner/runner.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-cli-forward-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const comparisonFile = path.join(root, 'comparison.json');
  const pricesFile = path.join(root, 'prices.json');
  const comparison = { schemaVersion: 1, variant: 'candidate', compatibility: { config: { answersCap: 3 } }, source: { pluginHead: 'candidate' } };
  const prices = { schemaVersion: 1, currency: 'USD', prices: { 'p/m': { inputTokens: 1, outputTokens: 2 } }, simulatorPrices: { inputTokens: 1 } };
  fs.writeFileSync(comparisonFile, JSON.stringify(comparison));
  fs.writeFileSync(pricesFile, JSON.stringify(prices));
  assert.deepEqual(readRunInputFiles({}), {});
  const inputs = readRunInputFiles({ 'comparison-file': comparisonFile, 'prices-file': pricesFile });
  assert.deepEqual(inputs, { comparison, currency: 'USD', prices: prices.prices, simulatorPrices: prices.simulatorPrices });
  const accepted = runCli(['run', '--comparison-file', comparisonFile, '--prices-file', pricesFile]);
  assert.equal(accepted.status, 2);
  assert.match(accepted.stderr, /--confirm-live/);
  const manifest = await runBatch({ ...inputs, tasks: [], runDir: path.join(root, 'run'), dryRun: true });
  assert.equal(manifest.comparison.variant, 'candidate');
  assert.equal(manifest.comparison.compatibility.toolRoster, undefined);
  const runOnly = runCli(['dry-run', '--comparison-file', comparisonFile]);
  assert.equal(runOnly.status, 1);
});
