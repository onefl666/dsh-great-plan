/** Collect the full delegated Session tree with durable provenance and no text matching. */
import fs from 'node:fs';
import path from 'node:path';
import { readSessionLog } from './zstd-log.mjs';
import { measureSession, sumUsage, unknownUsage, STATS_FIELDS } from './measurement.mjs';
import { extractSession, DELEGATION_TOOLS } from './events.mjs';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

/** Read only a scratch home's known Session-log layout. Decode failures remain evidence. */
export function readHomeSessionLogs(home) {
  const logs = [];
  const issues = [];
  const root = path.join(home, 'sessions');
  let slugs;
  try { slugs = fs.readdirSync(root, { withFileTypes: true }); } catch { return { logs, issues }; }
  for (const slug of slugs.filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = path.join(root, slug.name);
    let ids;
    try { ids = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const id of ids.filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, id.name, 'session.v4.jsonl.zstd');
      if (!fs.existsSync(file)) continue;
      try { logs.push({ ...readSessionLog(file), file }); } catch (error) { issues.push({ kind: 'decode-error', sessionId: id.name, message: error.message }); }
    }
  }
  return { logs, issues };
}

/** Last tagged marker is this Session's cut, including forks of forks. */
export function ownedSessionEvents(events, header = {}) {
  const cut = events.findLast(event => event.type === 'session/end-seed' && event.data?.inherited === true);
  if (header.isSeeded === true && cut === undefined) return { events: [], inheritedThroughSeq: null, inheritedEventCount: null, status: 'unknown' };
  return { events: cut === undefined ? events : events.filter(event => event.seq >= cut.seq), inheritedThroughSeq: cut === undefined || cut.seq === 0 ? null : cut.seq - 1, inheritedEventCount: cut?.seq ?? 0, status: 'known' };
}

export function collectSessionTree({ rootSessionId, streamed = [], logs = [], issues: readIssues = [], streamComplete = false } = {}) {
  const all = new Map();
  const issues = [];
  const get = id => {
    if (!all.has(id)) all.set(id, { sessionId: id, header: { id }, sources: [], events: new Map(), unsequenced: [], warnings: [] });
    return all.get(id);
  };
  const add = (id, event, source) => {
    const session = get(id);
    if (!Number.isSafeInteger(event.seq) || event.seq < 0) { session.unsequenced.push(event); session.warnings.push('missing event sequence'); return; }
    const previous = session.events.get(event.seq);
    if (previous !== undefined && JSON.stringify(canonical(previous)) !== JSON.stringify(canonical(event))) issues.push({ kind: 'event-conflict', sessionId: id, seq: event.seq });
    session.events.set(event.seq, event);
    if (!session.sources.includes(source)) session.sources.push(source);
  };
  get(rootSessionId);
  for (const row of streamed) add(row.sessionId ?? rootSessionId, row.event ?? row, 'stream');
  for (const log of logs) {
    const id = log.header?.id;
    if (typeof id !== 'string') continue;
    const session = get(id);
    session.header = log.header;
    session.warnings.push(...(log.warnings ?? []));
    if (!session.sources.includes('durable')) session.sources.push('durable');
    for (const event of log.events ?? []) add(id, event, 'durable');
  }
  const selected = new Set([rootSessionId]);
  const queue = [rootSessionId];
  const activations = [];
  while (queue.length > 0) {
    const id = queue.shift();
    const session = get(id);
    const events = [...session.events.values()].sort((left, right) => left.seq - right.seq);
    const owned = ownedSessionEvents(events, session.header);
    session.owned = owned;
    const facts = extractSession(owned.events);
    for (const call of facts.toolCalls.filter(call => DELEGATION_TOOLS.includes(call.name))) {
      const result = facts.toolResults.find(result => result.callId === call.callId);
      if (result?.isError === true) continue;
      const creation = owned.events.some(event => event.type === 'subagent/catalog' && event.seq > call.seq && (result === undefined || event.seq <= result.seq));
      if (!creation && result?.meta?.kind !== 'activation') issues.push({ kind: 'unresolved-delegation', sessionId: id, seq: call.seq, callId: call.callId ?? null, name: call.name });
    }
    const childIds = new Set();
    for (const event of owned.events) {
      const data = event.data ?? {};
      if (event.type === 'subagent/catalog' && typeof data.childId === 'string') childIds.add(data.childId);
      const meta = data.meta;
      if (['tool/result', 'tool/ptc-dispatch'].includes(event.type) && meta?.kind === 'activation' && typeof meta.name === 'string') activations.push({ parentSessionId: id, name: meta.name });
    }
    for (const candidate of all.values()) if (candidate.header.origin === 'subagent' && candidate.header.parentSession === id) childIds.add(candidate.sessionId);
    for (const child of childIds) if (!selected.has(child)) { selected.add(child); queue.push(child); get(child); }
  }
  const sessions = [];
  for (const id of selected) {
    const session = get(id);
    const events = [...session.events.values()].sort((left, right) => left.seq - right.seq);
    const owned = session.owned ?? ownedSessionEvents(events, session.header);
    if (owned.status === 'unknown') issues.push({ kind: 'missing-inherited-cut', sessionId: id });
    if (!session.sources.includes('durable') && !(streamComplete && session.sources.includes('stream'))) issues.push({ kind: 'missing-durable-log', sessionId: id });
    if (events.length === 0 && session.sources.length === 0) issues.push({ kind: 'missing-session', sessionId: id });
    for (let index = 1; index < events.length; index += 1) if (events[index].seq !== events[index - 1].seq + 1) issues.push({ kind: 'sequence-gap', sessionId: id, afterSeq: events[index - 1].seq });
    if (events.length > 0 && events[0].seq !== 0) issues.push({ kind: 'missing-prefix', sessionId: id });
    for (const warning of session.warnings) issues.push({ kind: 'log-warning', sessionId: id, message: warning });
    const measurement = measureSession(owned.events, { sessionId: id });
    sessions.push({ ...measurement, header: session.header, sources: session.sources, eventCount: events.length, inheritedThroughSeq: owned.inheritedThroughSeq, inheritedEventCount: owned.inheritedEventCount, events: [...events, ...session.unsequenced], ownEventCount: owned.events.length });
  }
  for (const activation of activations) {
    const parent = sessions.find(session => session.sessionId === activation.parentSessionId);
    const catalog = ownedSessionEvents(parent.events, parent.header).events.filter(event => event.type === 'subagent/catalog');
    if (!catalog.some(event => event.data?.name === activation.name || activation.name.endsWith('/' + event.data?.name))) issues.push({ kind: 'unresolved-activation', ...activation });
  }
  issues.push(...readIssues.filter(issue => selected.has(issue.sessionId)));
  const relevantIssues = issues.filter(issue => selected.has(issue.sessionId ?? issue.parentSessionId));
  const complete = relevantIssues.length === 0;
  const usage = complete ? sumUsage(sessions.map(session => session.usage)) : unknownUsage();
  const stats = Object.fromEntries(STATS_FIELDS.map(key => {
    const values = sessions.map(session => session.stats[key]);
    return [key, !complete || values.some(value => value === null) ? null : values.reduce((sum, value) => sum + value, 0)];
  }));
  return { schemaVersion: 1, rootSessionId, status: complete && sessions.every(session => session.status === 'complete') ? 'complete' : 'incomplete', usage, stats, sessions, issues: relevantIssues, attempts: sessions.flatMap(session => session.attempts), retries: sessions.reduce((sum, session) => sum + session.retries, 0), provenance: 'session+seq;last-tagged-inherited-cut;native-attempt-replacement' };
}
