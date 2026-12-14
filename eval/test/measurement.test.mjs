import assert from 'node:assert/strict';
import test from 'node:test';
import { measureSession, sumUsage, priceUsage } from '../interactive-swe/session/measurement.mjs';
import { collectSessionTree } from '../interactive-swe/session/tree.mjs';

const event = (seq, type, data = {}, time = seq * 10) => ({ seq, type, data, time });
const usage = (inputTokens, outputTokens, rest = {}) => ({ inputTokens, outputTokens, ...rest });
const settled = (seq, type, value, step = 1) => event(seq, type, { turn: 1, step, stream: [{ type: 'chunk', time: seq * 10, chunk: { type: 'usage', usage: value } }] });

test('native attempt accounting replaces samples, preserves raw usage and counts retries', () => {
  const raw = usage(5, 2, { cacheReadTokens: 7, reasoningTokens: 1, totalTokens: 14 });
  const result = measureSession([event(0, 'step/start', { turn: 1, step: 1 }), settled(1, 'assistant/attempt', raw), event(2, 'llm/retry-started', { turn: 1, step: 1 }), settled(3, 'assistant/attempt', usage(9, 3)), event(4, 'assistant/message', { turn: 1, step: 1, usage: usage(8, 4) }), event(5, 'step/end', { turn: 1, step: 1 })]);
  assert.equal(result.attempts.length, 2);
  assert.equal(result.retries, 1);
  assert.equal(result.usage.inputTokens, 13);
  assert.equal(result.usage.outputTokens, 6);
  assert.equal(result.usage.cacheReadTokens, null);
  assert.deepEqual(result.attempts[0].samples[0].rawUsage, raw);
  assert.equal(result.attempts[1].samples.length, 2);
});

test('missing usage and unsafe counts stay unknown while explicit zero stays zero', () => {
  const result = measureSession([event(0, 'step/start', { turn: 1, step: 1 }), event(1, 'assistant/attempt', { turn: 1, step: 1, stream: [] }), event(2, 'step/end', { turn: 1, step: 1 })]);
  assert.equal(result.usage.inputTokens, null);
  assert.equal(result.attempts[0].status, 'missing-usage');
  assert.equal(sumUsage([{ inputTokens: 0 }, { inputTokens: null }]).inputTokens, null);
  assert.equal(measureSession([settled(0, 'assistant/message', usage(-1, 0))]).usage.inputTokens, null);
  assert.equal(measureSession([settled(0, 'assistant/message', usage(0, 0))]).usage.outputTokens, 0);
});

test('native timing distinguishes cumulative model and tool time and retains retry first token', () => {
  const result = measureSession([event(0, 'step/start', { turn: 1, step: 1 }, 100), event(1, 'assistant/attempt', { turn: 1, step: 1, stream: [{ type: 'text-chunks', index: 0, time0: 120, dt: [], texts: ['a'] }] }, 140), event(2, 'llm/retry-started', { turn: 1, step: 1 }, 150), event(3, 'assistant/message', { turn: 1, step: 1, stream: [], usage: usage(2, 4) }, 200), event(4, 'tool/call', { callId: 'constructor' }, 210), event(5, 'tool/result', { message: { source: { callId: 'constructor' } } }, 250), event(6, 'step/end', { turn: 1, step: 1 }, 260)]);
  assert.equal(result.stats.llmMs, 100);
  assert.equal(result.stats.toolMs, 40);
  assert.equal(result.stats.ttftMs, 20);
  assert.equal(result.stats.decodeMs, 80);
  assert.equal(result.stats.decodeTokens, 4);
});

test('tree collection merges stream and durable by session+seq and excludes inherited usage by marker', () => {
  const parent = [settled(0, 'assistant/message', usage(10, 2)), event(1, 'subagent/catalog', { childId: 'child', name: 'planner', version: 3, mode: 'continuable' })];
  const child = [...parent, event(2, 'session/end-seed', { inherited: true }), settled(3, 'assistant/message', usage(10, 2, { cacheReadTokens: 8 })), event(4, 'subagent/catalog', { childId: 'grandchild', version: 3, name: 'reader', mode: 'continuable' })];
  const tree = collectSessionTree({ rootSessionId: 'root', streamed: parent.map(e => ({ sessionId: 'root', event: e })), logs: [{ header: { id: 'root' }, events: parent, warnings: [] }, { header: { id: 'child', parentSession: 'root', origin: 'subagent', isSeeded: true }, events: child, warnings: [] }, { header: { id: 'grandchild', parentSession: 'child', origin: 'subagent' }, events: [settled(0, 'assistant/message', usage(3, 1))], warnings: [] }] });
  assert.equal(tree.sessions.length, 3);
  assert.equal(tree.usage.inputTokens, 23);
  assert.equal(tree.usage.outputTokens, 5);
  assert.equal(tree.sessions.find(s => s.sessionId === 'child').inheritedThroughSeq, 1);
  assert.equal(tree.sessions.find(s => s.sessionId === 'child').inheritedEventCount, 2);
  assert.equal(tree.sessions[0].eventCount, 2);
  assert.equal(tree.status, 'complete');
});

test('missing child logs, conflicting events, missing fork cuts and PTC activation remain explicit', () => {
  const root = [event(0, 'tool/ptc-dispatch', { name: 'subagent', meta: { kind: 'activation', name: 'lost' } }), event(1, 'subagent/catalog', { childId: 'fork', name: 'fork' })];
  const result = collectSessionTree({ rootSessionId: 'root', streamed: [{ sessionId: 'root', event: { ...root[0], time: 999 } }], logs: [{ header: { id: 'root' }, events: root, warnings: ['truncated'] }, { header: { id: 'fork', isSeeded: true }, events: [settled(0, 'assistant/message', usage(99, 9))], warnings: [] }] });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.usage.inputTokens, null);
  assert.ok(result.issues.some(issue => issue.kind === 'event-conflict'));
  assert.ok(result.issues.some(issue => issue.kind === 'unresolved-activation'));
  assert.ok(result.issues.some(issue => issue.kind === 'missing-inherited-cut'));
});

test('pricing requires every applicable usage bucket and route price', () => {
  assert.equal(priceUsage({ inputTokens: 5, outputTokens: 2, cacheReadTokens: null }, { inputTokens: 1, outputTokens: 2 }).total, null);
  const result = priceUsage({ inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 }, { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 });
  assert.equal(result.total, 0.000009);
});
test('native extraction includes nested PTC calls and source callId metadata', async () => {
  const { extractSession } = await import('../interactive-swe/session/events.mjs');
  const result = extractSession([event(0, 'tool/ptc-dispatch-start', { turn: 1, step: 1, callId: 'code', dispatchId: 'nested', name: 'subagent', arguments: '{"prompt":"Explore"}' }), event(1, 'tool/ptc-dispatch', { turn: 1, step: 1, callId: 'code', dispatchId: 'nested', name: 'subagent', meta: { kind: 'activation', name: 'explorer' } }), event(2, 'tool/result', { message: { source: { callId: 'code' }, isError: true, content: [] }, meta: { kind: 'activation', name: 'planner' } })]);
  assert.equal(result.toolCalls[0].name, 'subagent');
  assert.equal(result.toolResults[1].callId, 'code');
  assert.equal(result.toolResults[1].isError, true);
  assert.equal(result.toolResults[1].meta.name, 'planner');
});
test('runner persists whole-tree measurement and task fingerprints with nullable costs', async (t) => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { runTask } = await import('../interactive-swe/runner/runner.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-measure-run-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const meta = await runTask({ task: { instance_id: 'metric-task', problem_statement: 'Fix widget', base_commit: 'abc' }, runDir: root, home: path.join(root, 'home'), dryRun: true, sessionId: 'root', askUserQuestion: false });
  assert.equal(meta.measurement.schemaVersion, 1);
  assert.equal(meta.measurement.sessions.length, 2);
  assert.equal(meta.measurement.wallTimeMs, meta.durationMs);
  assert.equal(meta.measurement.costs.total, null);
  assert.equal(meta.taskFingerprint.length, 64);
  assert.equal(fs.existsSync(path.join(root, 'tasks', 'metric-task', 'session-tree.json')), true);
});
test('reports block historical pairing and compare equal-depth variants with source differences', async () => {
  const { buildReport } = await import('../interactive-swe/score/report.mjs');
  const compatibility = { model: { provider: 'p', model: 'm', reasoningEffort: null }, runtime: { appVersion: 'v1', node: 'node', platform: 'platform' }, toolRoster: ['subagent', 'subagent_fork'], config: { answersCap: 3 }, delegationPolicy: { parallelExplorers: 2, planners: 1 } };
  const task = (wallTimeMs, totalCost, status = 'ok') => ({ instanceId: 'x', taskFingerprint: 'known-task', arm: 'full', issueMode: 'hidden', runMode: 'plan', status, failureKind: status === 'ok' ? null : status, hasPlan: true, armIntegrity: { passed: true, expected: 'full' }, toolCalls: 2, turns: 1, durationMs: wallTimeMs, cost: {}, measurement: { schemaVersion: 1, status: 'complete', wallTimeMs, usage: usage(20, 5), stats: { llmMs: 300, toolMs: 80 }, attempts: [{}, {}], retries: 0, costs: { total: totalCost, agent: totalCost, simulator: 0, currency: 'USD' } }, accounting: { totalCost } });
  const run = (variant, tasks, source) => ({ manifest: { runId: variant, arm: 'full', issueMode: 'hidden', runMode: 'plan', model: compatibility.model, env: compatibility.runtime, policy: { answersCap: 3 }, simulator: { kind: 'none' }, patches: [], comparison: { schemaVersion: 1, variant, compatibility, source: { pluginHead: source } } }, tasks: tasks.map(task => ({ ...task, toolRoster: { checked: true, tools: compatibility.toolRoster } })) });
  const report = buildReport([run('baseline', [task(100, 2)], 'old'), run('candidate', [task(80, 3)], 'new')], { iterations: 50 });
  assert.equal(report.measurementVersion, 1);
  const pair = report.paired[0];
  assert.equal(pair.performance.status, 'ok');
  assert.equal(pair.performance.metrics.wallTimeMs.difference.mean, -20);
  assert.equal(pair.performance.metrics.wallTimeMs.ratio.mean, 0.8);
  assert.equal(report.perArm.baseline.measurement.metrics.wallTimeMs.median, 100);
  const historical = buildReport([{ tasks: [task(100, 2)] }, { tasks: [{ ...task(80, 3), arm: 'native' }] }]);
  assert.equal(historical.paired[0].performance.status, 'blocked');
  const mismatched = run('bad', [task(80, 3)], 'different');
  mismatched.manifest.comparison.compatibility = { ...compatibility, model: { ...compatibility.model, reasoningEffort: 'high' } };
  const blocked = buildReport([run('baseline', [task(100, 2)], 'old'), mismatched]);
  assert.equal(blocked.paired[0].performance.status, 'blocked');
});
test('rerun accounting keeps failed task attempts in cost per qualified success', async (t) => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { runTask } = await import('../interactive-swe/runner/runner.mjs');
  const { summarizeMeasurements } = await import('../interactive-swe/score/measurements.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-retry-run-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { task: { instance_id: 'retry-task', problem_statement: 'Fix widget' }, runDir: root, home: path.join(root, 'home'), dryRun: true, askUserQuestion: false };
  const failed = await runTask({ ...options, omitTools: ['subagent'] });
  assert.notEqual(failed.status, 'ok');
  const success = await runTask(options);
  assert.equal(success.accounting.attemptCount, 2);
  assert.equal(success.accounting.failedAttempts, 1);
  assert.equal(success.accounting.totalCost, null);
  const summary = summarizeMeasurements([{ status: 'internal', hasPlan: false, accounting: { totalCost: 3 }, measurement: { status: 'complete', costs: { currency: 'USD' } } }, { status: 'ok', hasPlan: true, armIntegrity: { passed: true }, accounting: { totalCost: 2 }, measurement: { status: 'complete', costs: { currency: 'USD' } } }]);
  assert.equal(summary.costPerQualifiedSuccess, 5);
  assert.equal(summary.failed, 1);
});
test('equivalent object key order deduplicates and unrelated scratch logs do not taint the tree', () => {
  const original = settled(0, 'assistant/message', usage(5, 2));
  const reordered = { time: original.time, data: original.data, type: original.type, seq: original.seq };
  const tree = collectSessionTree({ rootSessionId: 'root', streamed: [{ sessionId: 'root', event: reordered }], logs: [{ header: { id: 'root' }, events: [original], warnings: [] }, { header: { id: 'unrelated' }, events: [{ ...original, time: 333 }], warnings: ['ignored unrelated corruption'] }] });
  assert.equal(tree.status, 'complete');
  assert.equal(tree.usage.inputTokens, 5);
});

test('comparison guards reject missing runtime facts and preserve order-sensitive config arrays', async () => {
  const { comparisonGuard } = await import('../interactive-swe/score/measurements.mjs');
  const comparison = { schemaVersion: 1, compatibility: { model: { provider: 'p', model: 'm', reasoningEffort: null }, runtime: { appVersion: null }, toolRoster: ['subagent'], config: { ordered: ['a', 'b'] }, delegationPolicy: { parallelExplorers: 2, planners: 1 } }, source: { pluginHead: 'head' } };
  const left = { comparison, taskFingerprint: 'f', issueMode: 'hidden', runMode: 'plan' };
  assert.equal(comparisonGuard(left, left).status, 'blocked');
  const known = { ...comparison, compatibility: { ...comparison.compatibility, runtime: { appVersion: 'v', node: 'n', platform: 'p' } } };
  const a = { ...left, comparison: known };
  const b = { ...a, comparison: { ...known, compatibility: { ...known.compatibility, config: { ordered: ['b', 'a'] } } } };
  assert.ok(comparisonGuard(a, b).reasons.includes('mismatched-config'));
});
test('successful delegation without child provenance cannot report a complete zero-child tree', () => {
  const events = [event(0, 'tool/call', { callId: 'spawn', name: 'subagent', arguments: '{"name":"worker"}' }), event(1, 'tool/result', { callId: 'spawn', message: { content: [{ type: 'text', text: 'worker completed' }] } })];
  const tree = collectSessionTree({ rootSessionId: 'root', logs: [{ header: { id: 'root' }, events, warnings: [] }] });
  assert.equal(tree.status, 'incomplete');
  assert.equal(tree.usage.inputTokens, null);
  assert.ok(tree.issues.some(issue => issue.kind === 'unresolved-delegation'));
});
test('comparison metadata cannot conceal different observed model routes', async () => {
  const { comparisonGuard } = await import('../interactive-swe/score/measurements.mjs');
  const model = { provider: 'p', model: 'm', reasoningEffort: null };
  const runtime = { appVersion: 'v', node: 'n', platform: 'p' };
  const tools = ['subagent'];
  const comparison = { schemaVersion: 1, compatibility: { model, runtime, toolRoster: tools, config: { policy: 'fixed' }, delegationPolicy: { parallelExplorers: 2, planners: 1 } }, source: { pluginHead: 'head' } };
  const baseline = { comparison, taskFingerprint: 'f', issueMode: 'hidden', runMode: 'plan', observedModel: model, observedRuntime: runtime, observedToolRoster: tools, observedConfig: { policy: { fixed: true }, simulator: { kind: 'none' }, patches: [] } };
  const candidate = { ...baseline, observedModel: { ...model, reasoningEffort: 'high' } };
  assert.equal(comparisonGuard(baseline, candidate).status, 'blocked');
  assert.ok(comparisonGuard(baseline, candidate).reasons.some(reason => reason.includes('observed-model')));
});
test('step ending without final assistant leaves model timing unknown and usage incomplete', () => {
  const result = measureSession([event(0, 'step/start', { turn: 1, step: 1 }, 100), event(1, 'assistant/attempt', { turn: 1, step: 1, stream: [] }, 120), event(2, 'step/end', { turn: 1, step: 1 }, 140)]);
  assert.equal(result.stats.llmMs, null);
  assert.equal(result.stats.ttftMs, null);
  assert.equal(result.stats.decodeMs, null);
  assert.equal(result.usage.inputTokens, null);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.stats.steps, 1);
});
