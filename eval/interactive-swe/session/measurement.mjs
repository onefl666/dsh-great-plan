/** Offline native usage and timing folds. Unknown evidence remains null. */
export const USAGE_FIELDS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens'];
export const STATS_FIELDS = ['turns', 'steps', 'llmMs', 'toolMs', 'ttftMs', 'ttftSteps', 'decodeMs', 'decodeTokens'];
export const unknownUsage = () => Object.fromEntries(USAGE_FIELDS.map(key => [key, null]));
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const timeOf = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const dataOf = event => event?.data ?? event ?? {};

export function sumUsage(values) {
  return Object.fromEntries(USAGE_FIELDS.map(key => {
    const counts = values.map(value => count(value?.[key]));
    const total = counts.reduce((sum, value) => sum + (value ?? 0), 0);
    return [key, counts.some(value => value === null) || !Number.isSafeInteger(total) ? null : total];
  }));
}

function rawUsage(data) {
  if (data.usage !== undefined) return { value: data.usage, source: 'data.usage' };
  const samples = (Array.isArray(data.stream) ? data.stream : []).filter(record => record.type === 'chunk' && record.chunk?.type === 'usage');
  if (samples.length > 0) return { value: samples.at(-1).chunk.usage, source: 'stream.usage' };
  if (data.message?.usage !== undefined) return { value: data.message.usage, source: 'message.usage-legacy' };
  return { value: null, source: 'missing' };
}

function firstToken(stream) {
  for (const record of Array.isArray(stream) ? stream : []) {
    if (record.type === 'text-chunks' || record.type === 'reasoning-chunks' || record.type === 'tool-call-chunks') {
      let time = timeOf(record.time0);
      const texts = record.texts ?? record.args ?? [];
      for (let index = 0; index < texts.length; index += 1) {
        if (index > 0) time = time === null || !Number.isFinite(record.dt?.[index - 1]) ? null : time + record.dt[index - 1];
        if (typeof texts[index] === 'string' && texts[index] !== '') return time;
      }
    } else if (record.type === 'chunk') {
      const chunk = record.chunk;
      if (['text-delta', 'reasoning-delta'].includes(chunk?.type) && chunk.text !== '') return timeOf(record.time);
      if (chunk?.type === 'tool-call-delta' && (chunk.name || chunk.argumentsDelta)) return timeOf(record.time);
    }
  }
  return null;
}

/** Native inputTokens is uncached input. Cache and reasoning are optional, never imputed. */
export function measureSession(events, { sessionId = null } = {}) {
  const attempts = [];
  const slots = new Map();
  const stats = Object.fromEntries(STATS_FIELDS.map(key => [key, 0]));
  const timingSamples = { llm: 0, tool: 0, firstToken: 0, decode: 0 };
  const timingMissing = new Set();
  const turns = new Set();
  const pendingCalls = new Map();
  let open = null;
  let route = null;
  let retries = 0;
  const ensureAttempt = (data, seq) => {
    const identified = Number.isSafeInteger(data.turn) && Number.isSafeInteger(data.step);
    const key = identified ? `${data.turn}:${data.step}` : `unidentified:${seq}`;
    if (!slots.has(key)) {
      const attempt = { sessionId, turn: data.turn ?? null, step: data.step ?? null, index: attempts.length, route, samples: [], usage: unknownUsage(), status: 'missing-usage', settled: false };
      slots.set(key, attempt);
      attempts.push(attempt);
    }
    return slots.get(key);
  };
  for (const event of events) {
    const data = dataOf(event);
    const time = timeOf(event.time);
    if (event.type === 'request/header') route = data.header?.config ?? data.config ?? null;
    if (event.type === 'step/start') {
      open = { turn: data.turn, step: data.step, time, first: null };
      ensureAttempt(data, event.seq);
    }
    if (event.type === 'llm/retry-started') {
      const previous = ensureAttempt(data, event.seq);
      previous.settled = true;
      slots.delete(`${data.turn}:${data.step}`);
      retries += 1;
      ensureAttempt(data, event.seq);
    }
    if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
      const attempt = ensureAttempt(data, event.seq);
      const sample = rawUsage(data);
      attempt.route = route;
      attempt.settled = true;
      attempt.samples.push({ seq: event.seq ?? null, type: event.type, source: sample.source, rawUsage: sample.value });
      attempt.usage = Object.fromEntries(USAGE_FIELDS.map(key => [key, count(sample.value?.[key])]));
      attempt.status = sample.value === null ? 'missing-usage' : attempt.usage.inputTokens === null || attempt.usage.outputTokens === null ? 'invalid-usage' : 'reported';
      if (open !== null && open.turn === data.turn && open.step === data.step) {
        open.first ??= firstToken(data.stream);
        if (event.type === 'assistant/message') {
          if (time !== null && open.time !== null) { stats.llmMs += Math.max(0, time - open.time); timingSamples.llm += 1; } else timingMissing.add('llmMs');
          if (open.first !== null && open.time !== null) { stats.ttftMs += Math.max(0, open.first - open.time); stats.ttftSteps += 1; timingSamples.firstToken += 1; } else timingMissing.add('ttftMs');
          const output = count(data.usage?.outputTokens);
          if (open.first !== null && time !== null && output !== null) { stats.decodeMs += Math.max(0, time - open.first); stats.decodeTokens += output; timingSamples.decode += 1; } else timingMissing.add('decodeMs');
          open = null;
        }
      } else if (event.type === 'assistant/message') {
        timingMissing.add('llmMs'); timingMissing.add('ttftMs'); timingMissing.add('decodeMs');
      }
    }
    if (event.type === 'tool/call') pendingCalls.set(data.callId ?? data.id, time);
    if (event.type === 'tool/result') {
      const id = data.message?.source?.callId ?? data.callId ?? data.message?.callId ?? data.message?.toolCallId;
      if (pendingCalls.has(id)) {
        const start = pendingCalls.get(id);
        if (time !== null && start !== null) { stats.toolMs += Math.max(0, time - start); timingSamples.tool += 1; } else timingMissing.add('toolMs');
        pendingCalls.delete(id);
      } else timingMissing.add('toolMs');
    }
    if (event.type === 'step/end') {
      stats.steps += 1;
      turns.add(data.turn);
      if (open !== null) { timingMissing.add('llmMs'); timingMissing.add('ttftMs'); timingMissing.add('decodeMs'); }
      open = null;
    }
    if (event.type === 'turn/end') { if (pendingCalls.size > 0) timingMissing.add('toolMs'); pendingCalls.clear(); }
  }
  if (pendingCalls.size > 0) timingMissing.add('toolMs');
  if (open !== null) timingMissing.add('llmMs');
  stats.turns = turns.size;
  if (stats.steps === 0 && attempts.length > 0) { stats.steps = null; stats.turns = null; }
  for (const key of timingMissing) stats[key] = null;
  if (stats.ttftMs === null) stats.ttftSteps = null;
  if (stats.decodeMs === null) stats.decodeTokens = null;
  return { schemaVersion: 1, sessionId, usage: sumUsage(attempts.map(attempt => attempt.usage)), attempts, retries, stats, timingSamples, usageSemantics: 'native-uncached-input-cache-separate', status: attempts.some(attempt => attempt.status !== 'reported') ? 'incomplete' : 'complete' };
}

/** Prices are currency units per million tokens for each separate native bucket. */
export function priceUsage(usage, prices) {
  const fields = USAGE_FIELDS.slice(0, 4);
  const missing = fields.filter(key => count(usage?.[key]) === null || !(typeof prices?.[key] === 'number' && Number.isFinite(prices[key]) && prices[key] >= 0));
  return { total: missing.length > 0 ? null : fields.reduce((sum, key) => sum + usage[key] * prices[key] / 1e6, 0), missing, currency: prices?.currency ?? null, unit: 'per-million-tokens' };
}
