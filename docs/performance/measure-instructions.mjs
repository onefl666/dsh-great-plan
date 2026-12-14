// Reproducible measurement of plan-mode instruction reading.
// Usage: GP_DIR=<checkout> node docs/performance/measure-instructions.mjs
// Baseline values in optimization-report.md came from a /tmp worktree at d399ba7.
// The fake event source mirrors the public SessionEventStream snapshot shape
// ({ entries: [{ seq, event }], hasMore }) and counts loadOlder/getSnapshot calls.
import assert from 'node:assert/strict';
const dir = process.env.GP_DIR ?? new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
let registration;
globalThis.window = { __ModuleLoader__: { load(value) { registration = value; } } };
await import(`${dir}/lib/client.actions.js`);
const actions = registration.factory(() => { throw new Error('no requires'); });

function makeHistory({ totalPages, markerPageFromOldest }) {
  const pages = [];
  for (let page = 0; page < totalPages; page += 1) {
    const events = [];
    if (page === markerPageFromOldest) events.push({ type: 'plan/mode', data: { active: true } });
    events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `instruction ${page}` }] } });
    events.push({ type: 'assistant/message', data: { content: [{ type: 'text', text: `answer ${page}` }] } });
    pages.push(events);
  }
  return pages;
}

function makeSession(pages) {
  const total = pages.length;
  let loaded = 1;
  const stats = { loadOlder: 0, getSnapshot: 0 };
  const source = {
    getSnapshot() {
      stats.getSnapshot += 1;
      const entries = [];
      for (let index = total - loaded; index < total; index += 1) {
        for (const event of pages[index]) entries.push({ type: 'event', event: { seq: entries.length + 1, ...event } });
      }
      return { entries, hasMore: loaded < total, revision: loaded };
    },
  };
  const session = {
    async loadOlder() { stats.loadOlder += 1; if (loaded < total) loaded += 1; },
  };
  const ctx = { sessions: { binding: () => ({ eventSource: source, session }) } };
  return { ctx, stats };
}

function summarize(read) {
  return { pagesLoaded: read.pagesLoaded, found: read.found, textCount: read.texts.length, texts: read.texts, complete: read.complete ?? null, reason: read.reason ?? null };
}

const results = {};

// A: marker nine pages back (needs 9 loadOlder, cap is 8).
{
  const harness = makeSession(makeHistory({ totalPages: 20, markerPageFromOldest: 11 }));
  results.ninePagesBack = { read: summarize(await actions.readPlanModeInstructions(harness.ctx, 'a')), loadOlderCalls: harness.stats.loadOlder, snapshots: harness.stats.getSnapshot };
}

// B: marker far outside the batch: silent latest-text fallback.
{
  const harness = makeSession(makeHistory({ totalPages: 20, markerPageFromOldest: 2 }));
  results.farOutsideBatch = { read: summarize(await actions.readPlanModeInstructions(harness.ctx, 'b')), loadOlderCalls: harness.stats.loadOlder, snapshots: harness.stats.getSnapshot };
}

// C: repeated reads of the far history repeat the same paging RPCs.
{
  const harness = makeSession(makeHistory({ totalPages: 20, markerPageFromOldest: 2 }));
  const first = summarize(await actions.readPlanModeInstructions(harness.ctx, 'c'));
  const afterFirst = harness.stats.loadOlder;
  summarize(await actions.readPlanModeInstructions(harness.ctx, 'c'));
  results.repeatFar = { firstTextCount: first.textCount, firstPages: first.pagesLoaded, firstBatchLoads: afterFirst, secondBatchLoads: harness.stats.loadOlder - afterFirst, totalLoadOlder: harness.stats.loadOlder };
}

// D: three concurrent consumers of one source.
{
  const harness = makeSession(makeHistory({ totalPages: 20, markerPageFromOldest: 2 }));
  await Promise.all([1, 2, 3].map(() => actions.readPlanModeInstructions(harness.ctx, 'd')));
  results.concurrentFar = { loadOlderCalls: harness.stats.loadOlder, snapshots: harness.stats.getSnapshot };
}

// G: unchanged complete result re-read (cache hit should cost no pages and no folds).
{
  const harness = makeSession(makeHistory({ totalPages: 6, markerPageFromOldest: 3 }));
  const first = summarize(await actions.readPlanModeInstructions(harness.ctx, 'g'));
  const afterFirst = { ...harness.stats };
  const second = await actions.readPlanModeInstructions(harness.ctx, 'g');
  results.completeReread = {
    firstPages: first.pagesLoaded,
    firstFound: first.found,
    firstTextCount: first.textCount,
    firstLoads: afterFirst.loadOlder,
    secondPages: second.pagesLoaded,
    secondLoads: harness.stats.loadOlder - afterFirst.loadOlder,
    secondSnapshots: harness.stats.getSnapshot - afterFirst.getSnapshot,
    secondComplete: second.complete ?? null,
    secondReason: second.reason ?? null,
  };
}

// E: verbatim preservation of user text and plan body.
{
  const pages = [[
    { type: 'plan/mode', data: { active: true } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '  keep   spacing  ' }] } },
  ]];
  const harness = makeSession(pages);
  const read = summarize(await actions.readPlanModeInstructions(harness.ctx, 'e'));
  let planOut;
  try {
    planOut = actions.composeFreshPrompt({ plan: '\n\n# Plan\n\nbody\n\n', presetId: 'default', instructions: read.texts, switches: {} }).includes('\n\n# Plan\n\nbody\n\n');
  } catch (error) { planOut = `error: ${error.message}`; }
  results.verbatim = { texts: read.texts, planBodyKeptVerbatim: planOut };
}

// F: repeated committed active marker resets the episode start.
{
  const pages = [[
    { type: 'plan/mode', data: { active: true } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'first' }] } },
    { type: 'plan/mode', data: { active: true } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'second' }] } },
  ]];
  const harness = makeSession(pages);
  results.repeatMarker = { read: summarize(await actions.readPlanModeInstructions(harness.ctx, 'f')) };
}

process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);