/** Versioned descriptive and controlled performance statistics. */
import { bootstrapMeanCI, percentile } from './bootstrap.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
export function distribution(values) {
  const clean = values.filter(finite).sort((left, right) => left - right);
  return { n: clean.length, missing: values.length - clean.length, mean: clean.length === 0 ? null : clean.reduce((sum, value) => sum + value, 0) / clean.length, median: clean.length === 0 ? null : percentile(clean, 0.5), p95: clean.length === 0 ? null : percentile(clean, 0.95) };
}

export const PERFORMANCE_METRICS = {
  wallTimeMs: task => task.measurement?.wallTimeMs,
  allAttemptsWallTimeMs: task => task.accounting?.wallTimeMs,
  inputTokens: task => task.measurement?.usage?.inputTokens,
  outputTokens: task => task.measurement?.usage?.outputTokens,
  cacheReadTokens: task => task.measurement?.usage?.cacheReadTokens,
  cacheWriteTokens: task => task.measurement?.usage?.cacheWriteTokens,
  reasoningTokens: task => task.measurement?.usage?.reasoningTokens,
  totalTokens: task => task.measurement?.usage?.totalTokens,
  llmMs: task => task.measurement?.stats?.llmMs,
  toolMs: task => task.measurement?.stats?.toolMs,
  ttftMs: task => task.measurement?.stats?.ttftMs,
  decodeMs: task => task.measurement?.stats?.decodeMs,
  requestAttempts: task => Array.isArray(task.measurement?.attempts) ? task.measurement.attempts.length : null,
  retries: task => task.measurement?.retries,
  agentCost: task => task.measurement?.costs?.agent,
  simulatorCost: task => task.measurement?.costs?.simulator,
  totalCost: task => task.accounting?.totalCost,
};

export function summarizeMeasurements(tasks) {
  const metrics = Object.fromEntries(Object.entries(PERFORMANCE_METRICS).map(([name, get]) => [name, distribution(tasks.map(get))]));
  const qualified = tasks.filter(task => task.status === 'ok' && task.hasPlan === true && task.armIntegrity?.passed === true && task.measurement?.status === 'complete');
  const knownCosts = tasks.map(task => task.accounting?.totalCost);
  const totalCost = knownCosts.every(finite) ? knownCosts.reduce((sum, value) => sum + value, 0) : null;
  const currencies = new Set(tasks.map(task => task.measurement?.costs?.currency).filter(value => typeof value === 'string'));
  return { schemaVersion: 1, metrics, complete: tasks.filter(task => task.measurement?.status === 'complete').length, incomplete: tasks.filter(task => task.measurement?.status === 'incomplete').length, legacyMissing: tasks.filter(task => !task.measurement).length, failed: tasks.filter(task => task.status !== 'ok').length, qualifiedSuccesses: qualified.length, qualification: 'status-ok+nonempty-plan+arm-integrity+complete-measurement', totalCost: currencies.size > 1 ? null : totalCost, costPerQualifiedSuccess: totalCost === null || currencies.size > 1 || qualified.length === 0 ? null : totalCost / qualified.length, costsIncludeFailedAttempts: true, currency: currencies.size === 1 ? [...currencies][0] : null };
}

function canonical(value) {
  if (Array.isArray(value)) return JSON.stringify(value.map(item => JSON.parse(canonical(item))));
  if (value !== null && typeof value === 'object') return JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(key => [key, JSON.parse(canonical(value[key]))])));
  return JSON.stringify(value ?? null);
}
const present = value => value !== null && value !== undefined && (typeof value !== 'string' || value !== '');

export function comparisonGuard(baseline, candidate) {
  const reasons = [];
  const left = baseline.comparison;
  const right = candidate.comparison;
  for (const [name, key] of [['model', 'observedModel'], ['runtime', 'observedRuntime'], ['toolRoster', 'observedToolRoster'], ['config', 'observedConfig']]) {
    const a = baseline[key];
    const b = candidate[key];
    if (!present(a) || !present(b)) reasons.push(`missing-observed-${name}`);
    else {
      const normalize = value => name === 'runtime' ? { appVersion: value.appVersion ?? null, node: value.node ?? null, platform: value.platform ?? null } : name === 'toolRoster' && Array.isArray(value) ? [...value].sort() : value;
      if (canonical(normalize(a)) !== canonical(normalize(b))) reasons.push(`mismatched-observed-${name}`);
      if (name !== 'config') for (const task of [baseline, candidate]) {
        const declared = task.comparison?.compatibility?.[name];
        const observed = task[key];
        if (name === 'model' && declared != null) {
          if (['provider', 'model', 'reasoningEffort'].some(field => (observed?.[field] ?? null) !== (declared[field] ?? null))) reasons.push('declared-disagrees-observed-model');
        } else if (declared != null && canonical(normalize(observed)) !== canonical(normalize(declared))) reasons.push(`declared-disagrees-observed-${name}`);
      }
    }
  }
  if (left?.schemaVersion !== 1 || right?.schemaVersion !== 1) reasons.push('missing-comparison-provenance');
  for (const key of ['model', 'runtime', 'toolRoster', 'config', 'delegationPolicy']) {
    const a = left?.compatibility?.[key];
    const b = right?.compatibility?.[key];
    if (!present(a) || !present(b) || (Array.isArray(a) && a.length === 0) || (Array.isArray(b) && b.length === 0) || (typeof a === 'object' && Object.keys(a ?? {}).length === 0) || (typeof b === 'object' && Object.keys(b ?? {}).length === 0)) reasons.push(`missing-${key}`);
    else if (canonical(key === 'toolRoster' && Array.isArray(a) ? [...a].sort() : a) !== canonical(key === 'toolRoster' && Array.isArray(b) ? [...b].sort() : b)) reasons.push(`mismatched-${key}`);
  }
  for (const value of [left, right]) {
    const model = value?.compatibility?.model;
    if (!present(model?.provider) || !present(model?.model) || !Object.hasOwn(model ?? {}, 'reasoningEffort')) reasons.push('missing-model-route-or-effort');
    const runtime = value?.compatibility?.runtime;
    if (typeof runtime === 'object' && !['appVersion', 'node', 'platform'].every(key => typeof runtime?.[key] === 'string' && runtime[key] !== '')) reasons.push('missing-runtime-facts');
    const policy = value?.compatibility?.delegationPolicy;
    if (!(policy?.parallelExplorers >= 2 && policy?.planners >= 1)) reasons.push('fixed-depth-policy-unverified');
    if (!present(value?.source?.pluginHead) && !present(value?.source?.promptSha256)) reasons.push('missing-source-fingerprint');
  }
  if (!present(baseline.taskFingerprint) || !present(candidate.taskFingerprint)) reasons.push('missing-task-fingerprint');
  else if (baseline.taskFingerprint !== candidate.taskFingerprint) reasons.push('mismatched-task');
  if (baseline.issueMode !== candidate.issueMode || baseline.runMode !== candidate.runMode) reasons.push('mismatched-task-mode');
  return { status: reasons.length === 0 ? 'ok' : 'blocked', reasons: [...new Set(reasons)] };
}

export function pairedMeasurements(pairs, { seed = 12345, iterations = 1000 } = {}) {
  const accepted = [];
  const rejected = [];
  for (const [baseline, candidate] of pairs) {
    const guard = comparisonGuard(baseline, candidate);
    if (guard.status === 'ok') accepted.push([baseline, candidate]);
    else rejected.push({ instanceId: baseline.instanceId, ...guard });
  }
  const metrics = Object.fromEntries(Object.entries(PERFORMANCE_METRICS).map(([name, get], index) => {
    const deltas = [];
    const ratios = [];
    let missing = 0;
    let zeroBaseline = 0;
    for (const [baseline, candidate] of accepted) {
      const a = get(baseline);
      const b = get(candidate);
      if (!finite(a) || !finite(b)) { missing += 1; continue; }
      deltas.push(b - a);
      if (a > 0) ratios.push(b / a); else zeroBaseline += 1;
    }
    return [name, { difference: { ...distribution(deltas), ci95: bootstrapMeanCI(deltas, { seed: seed + index, iterations }) }, ratio: { ...distribution(ratios), ci95: bootstrapMeanCI(ratios, { seed: seed + index, iterations }) }, missingPairs: missing, zeroBaselinePairs: zeroBaseline }];
  }));
  return { schemaVersion: 1, status: accepted.length === 0 ? 'blocked' : rejected.length > 0 ? 'partial' : 'ok', n: accepted.length, rejected, metrics, confidence: 'paired-percentile-bootstrap-mean-95%;ratios-candidate-over-baseline;differences-candidate-minus-baseline', treatment: 'source-and-prompt-fingerprints-may-differ' };
}
