import assert from 'node:assert/strict';
import test from 'node:test';

let registration;
globalThis.window = {
  __ModuleLoader__: {
    load(value) {
      registration = value;
    },
  },
};

await import('../../lib/client.actions.js');

const actions = registration.factory(() => {
  throw new Error('client.actions.js must not require a module');
});

/*
 * Regression coverage for the instruction-completeness contract: the plan-mode
 * episode fold, the complete/reason result, the complete-result cache, shared
 * page loading across consumers, and the fresh-execution overlap.
 */

function event(type, data, seq = 0) {
  return { type: 'event', event: { type, seq, data } };
}

function userMessage(text, seq, source = { kind: 'user' }) {
  return event('user/message', {
    role: 'user',
    source,
    content: [{ type: 'text', text }],
  }, seq);
}

function injectedMessage(kind, text, seq) {
  return userMessage(text, seq, { kind });
}

function commandRun(args, seq) {
  return event('command/run', { commandId: 'c' + seq, name: 'plan', args }, seq);
}

function planMode(active, seq) {
  return event('plan/mode', { active }, seq);
}

/** A source whose loadOlder appends one synthetic page per call. */
function pagedSource(options = {}) {
  const pageSize = options.pageSize ?? 2;
  const totalPages = options.totalPages ?? 3;
  const markerAfterPage = options.markerAfterPage ?? 0;
  const state = { loads: 0, snapshots: 0, concurrent: 0, maxConcurrent: 0 };
  let loadedPages = 0;
  let entries = [];
  let baseSeq = 1;
  const build = () => {
    const next = [];
    for (let page = 1; page <= loadedPages; page += 1) {
      if (page === markerAfterPage) {
        next.push(planMode(true, baseSeq));
        baseSeq += 1;
        next.push(userMessage('instruction after page ' + page, baseSeq));
        baseSeq += 1;
      }
      for (let index = 0; index < pageSize; index += 1) {
        next.push(event('turn/start', { turn: page * 100 + index }, baseSeq));
        baseSeq += 1;
      }
    }
    return next;
  };
  if (markerAfterPage === 0) {
    entries = [planMode(true, 1), userMessage('first instruction', 2)];
    baseSeq = 3;
  }
  const windowOf = () => ({ entries: [...entries], hasMore: loadedPages < totalPages });
  const binding = {
    eventSource: {
      getSnapshot: () => {
        state.snapshots += 1;
        return windowOf();
      },
    },
    session: {
      async loadOlder() {
        state.loads += 1;
        state.concurrent += 1;
        state.maxConcurrent = Math.max(state.maxConcurrent, state.concurrent);
        try {
          if (options.gate !== undefined) await options.gate.promise;
          if (options.loadOlderThrows === true) throw new Error('load failed');
          if (options.stalled === true) return;
          loadedPages += 1;
          entries = build();
        } finally {
          state.concurrent -= 1;
        }
      },
    },
  };
  return { binding, state };
}

test('the fold never resets the episode start on a repeated plan/mode true or repeated /plan', () => {
  const entries = [
    commandRun('first request', 1),
    userMessage('initiating request', 2),
    planMode(true, 3),
    userMessage('second constraint', 4),
    planMode(true, 5),
    commandRun('another constraint', 6),
    userMessage('another constraint', 7),
  ];
  const start = actions.findPlanModeStart(entries);
  assert.equal(start.kind, 'plan-mode');
  assert.equal(start.index, 0, 'the /plan selection is the episode start, before the committed state event');
  assert.deepEqual(
    actions.collectPlanModeInstructions(entries, start),
    ['initiating request', 'second constraint', 'another constraint'],
  );
});

test('the fold includes a user text committed before plan/mode true and never adds command args', () => {
  const entries = [
    commandRun('  verbatim /plan text  ', 1),
    userMessage('  verbatim /plan text  ', 2),
    planMode(true, 3),
  ];
  const start = actions.findPlanModeStart(entries);
  assert.equal(start.index, 0);
  assert.deepEqual(actions.collectPlanModeInstructions(entries, start), ['  verbatim /plan text  ']);

  const commandOnly = [commandRun('only the arguments', 1), planMode(true, 2)];
  assert.deepEqual(actions.collectPlanModeInstructions(commandOnly, actions.findPlanModeStart(commandOnly)), []);
});

test('an in-turn /plan entry can be cancelled and /plan off ends a committed episode', () => {
  const cancelled = [commandRun('entry', 1), commandRun('off', 2), userMessage('not plan mode', 3), planMode(false, 4)];
  assert.equal(actions.findPlanModeStart(cancelled), undefined);

  const ended = [planMode(true, 1), userMessage('inside', 2), commandRun('off', 3), planMode(false, 4), userMessage('outside', 5)];
  assert.equal(actions.findPlanModeStart(ended), undefined);

  const restarted = [planMode(true, 1), userMessage('first episode', 2), planMode(false, 3), commandRun('second', 4), userMessage('second episode', 5), planMode(true, 6)];
  const start = actions.findPlanModeStart(restarted);
  assert.equal(start.index, 3);
  assert.deepEqual(actions.collectPlanModeInstructions(restarted, start), ['second episode']);
});

test('instruction texts and the plan body are preserved verbatim', async () => {
  const ctx = {
    sessions: {
      binding: () => ({
        eventSource: {
          getSnapshot: () => ({
            entries: [
              planMode(true, 1),
              userMessage('  keep the spacing  ', 2),
              injectedMessage('runtime-context', 'injected', 3),
              event('user/message', { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'line one' }, { type: 'text', text: 'line two' }] }, 4),
            ],
            hasMore: false,
          }),
        },
        session: {},
      }),
    },
  };
  const result = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'verbatim' });
  assert.equal(result.complete, true);
  assert.deepEqual(result.texts, ['  keep the spacing  ', 'line one\nline two']);
  const composed = actions.composeFreshPrompt({
    plan: '  # Plan\n\nkeep me  ',
    presetId: 'standard',
    instructions: result.texts,
    switches: { unlimitedBudget: false, includeOriginalInstructions: true, includeMinimalContext: false },
  });
  assert.match(composed, /<approved-plan>\n  # Plan\n\nkeep me  \n<\/approved-plan>/);
  assert.match(composed, /  keep the spacing  /);
});

test('a complete read reports boundary-confirmed and loads no page when the start is loaded', async () => {
  const source = pagedSource({ totalPages: 2, markerAfterPage: 0 });
  const result = await actions.readPlanModeInstructions({ sessions: { binding: () => source.binding } }, 'session-1', { reviewKey: 'boundary' });
  assert.deepEqual(result, {
    texts: ['first instruction'],
    found: true,
    kind: 'plan-mode',
    pagesLoaded: 0,
    complete: true,
    reason: 'boundary-confirmed',
  });
  assert.equal(source.state.loads, 0);
});

test('a page batch limit is incomplete, and continue loads another batch until the episode start is proven', async () => {
  const source = pagedSource({ totalPages: 20, markerAfterPage: 18, pageSize: 1 });
  const ctx = { sessions: { binding: () => source.binding } };
  const first = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'batch' });
  assert.equal(first.complete, false);
  assert.equal(first.reason, 'batch-limit');
  assert.equal(first.pagesLoaded, 8);

  const second = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'batch' });
  assert.equal(second.reason, 'batch-limit');
  assert.equal(source.state.loads, 16);

  const third = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'batch' });
  assert.equal(third.complete, true);
  assert.equal(third.reason, 'boundary-confirmed');
  assert.equal(third.pagesLoaded, 2);
  assert.deepEqual(third.texts, ['instruction after page 18']);
});

test('a stalled page makes no progress and stops immediately', async () => {
  const source = pagedSource({ totalPages: 3, markerAfterPage: -1, stalled: true });
  const result = await actions.readPlanModeInstructions({ sessions: { binding: () => source.binding } }, 'session-1', { reviewKey: 'stall' });
  assert.equal(result.complete, false);
  assert.equal(result.reason, 'stalled');
  assert.equal(result.pagesLoaded, 1);
  assert.equal(source.state.loads, 1);
});

test('unreadable sources and failed reads are incomplete with partial texts', async () => {
  const missing = await actions.readPlanModeInstructions({}, 'session-1');
  assert.equal(missing.complete, false);
  assert.equal(missing.reason, 'source-unavailable');
  assert.deepEqual(missing.texts, []);

  const unavailableLoad = {
    eventSource: { getSnapshot: () => ({ entries: [userMessage('visible', 1)], hasMore: true }) },
    session: {},
  };
  const noLoader = await actions.readPlanModeInstructions({ sessions: { binding: () => unavailableLoad } }, 'session-1', { reviewKey: 'no-loader' });
  assert.equal(noLoader.reason, 'source-unavailable');
  assert.deepEqual(noLoader.texts, ['visible']);

  const failedLoadBinding = {
    eventSource: { getSnapshot: () => ({ entries: [userMessage('visible before failure', 1)], hasMore: true }) },
    session: { async loadOlder() { throw new Error('load failed'); } },
  };
  const failed = await actions.readPlanModeInstructions({ sessions: { binding: () => failedLoadBinding } }, 'session-1', { reviewKey: 'load-failed' });
  assert.equal(failed.reason, 'read-failed');
  assert.deepEqual(failed.texts, ['visible before failure']);

  const throwingSnapshot = { eventSource: { getSnapshot() { throw new Error('gone'); } }, session: {} };
  const broken = await actions.readPlanModeInstructions({ sessions: { binding: () => throwingSnapshot } }, 'session-1', { reviewKey: 'snapshot-failed' });
  assert.equal(broken.reason, 'read-failed');
  assert.deepEqual(broken.texts, []);
});

test('a cancelled consumer keeps its partial progress and never loads a page', async () => {
  const source = pagedSource({ totalPages: 3 });
  const controller = new AbortController();
  controller.abort();
  const result = await actions.readPlanModeInstructions(
    { sessions: { binding: () => source.binding } },
    'session-1',
    { signal: controller.signal, reviewKey: 'cancelled' },
  );
  assert.equal(result.complete, false);
  assert.equal(result.reason, 'cancelled');
  assert.deepEqual(result.texts, ['first instruction']);
  assert.equal(source.state.loads, 0);
});

test('an exhausted history that reaches the session start is complete with every user text', async () => {
  const entries = [
    userMessage('session start request', 1),
    injectedMessage('time-context', 'injected', 2),
    userMessage('later request', 3),
  ];
  const ctx = { sessions: { binding: () => ({ eventSource: { getSnapshot: () => ({ entries, hasMore: false }) }, session: {} }) } };
  const result = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'session-start' });
  assert.equal(result.complete, true);
  assert.equal(result.reason, 'session-start');
  assert.equal(result.kind, 'session-start');
  assert.deepEqual(result.texts, ['session start request', 'later request']);

  const emptyCtx = { sessions: { binding: () => ({ eventSource: { getSnapshot: () => ({ entries: [], hasMore: false }) }, session: {} }) } };
  const empty = await actions.readPlanModeInstructions(emptyCtx, 'session-1', { reviewKey: 'empty' });
  assert.equal(empty.complete, true);
  assert.deepEqual(empty.texts, []);
});

test('an exhausted history that does not reach the session start is ambiguous and incomplete', async () => {
  const entries = [userMessage('repaired-log text', 7)];
  const ctx = { sessions: { binding: () => ({ eventSource: { getSnapshot: () => ({ entries, hasMore: false }) }, session: {} }) } };
  const result = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'ambiguous' });
  assert.equal(result.complete, false);
  assert.equal(result.reason, 'ambiguous');
  assert.deepEqual(result.texts, ['repaired-log text']);
});

test('a cached complete read reuses the result with no pages and one signature read', async () => {
  const source = pagedSource({ totalPages: 4, markerAfterPage: 2, pageSize: 1 });
  const ctx = { sessions: { binding: () => source.binding } };
  const first = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'cache' });
  assert.equal(first.complete, true);
  assert.equal(source.state.loads, 2);
  const snapshots = source.state.snapshots;

  const second = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'cache' });
  assert.equal(second, first, 'the cached complete result is returned by identity');
  assert.equal(source.state.loads, 2, 'a cached complete read loads no page');
  assert.equal(source.state.snapshots, snapshots + 1, 'one cheap snapshot read validates the signature');

  const other = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'other-review' });
  assert.notEqual(other, first, 'a different review request is a different cache key');
});

test('a changed snapshot invalidates the cached complete read', async () => {
  const entries = [planMode(true, 1), userMessage('first', 2)];
  const binding = {
    eventSource: { getSnapshot: () => ({ entries: [...entries], hasMore: false }) },
    session: {},
  };
  const ctx = { sessions: { binding: () => binding } };
  const first = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'invalidate' });
  assert.deepEqual(first.texts, ['first']);

  entries.push(userMessage('second', 3));
  const second = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'invalidate' });
  assert.notEqual(second, first);
  assert.deepEqual(second.texts, ['first', 'second']);
});

test('a cached complete read never folds the window again', async () => {
  const entries = [planMode(true, 1), userMessage('guarded instruction', 2), event('assistant/message', {}, 3)];
  let serveGuarded = false;
  const binding = {
    eventSource: {
      getSnapshot: () => {
        if (!serveGuarded) return { entries: [...entries], hasMore: false };
        // The folded entry (index 1) throws when touched; only the cache
        // signature fields (length, first, last) may be read on a cache hit.
        const guarded = new Proxy([...entries], {
          get(target, key) {
            if (key === '1') throw new Error('the window was folded again');
            return Reflect.get(target, key);
          },
        });
        return { entries: guarded, hasMore: false };
      },
    },
    session: {},
  };
  const ctx = { sessions: { binding: () => binding } };
  const first = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'no-fold' });
  assert.equal(first.complete, true);
  serveGuarded = true;
  const second = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'no-fold' });
  assert.equal(second, first);
});

test('the action face can clear its cached results on unmount', async () => {
  const entries = [planMode(true, 1), userMessage('first', 2)];
  const binding = {
    eventSource: { getSnapshot: () => ({ entries, hasMore: false }) },
    session: {},
  };
  const face = actions.createActions({ sessions: { binding: () => binding } }, 'session-1', () => ({}));
  const first = await face.readPlanModeInstructions({ reviewKey: 'clear' });
  assert.equal(await face.readPlanModeInstructions({ reviewKey: 'clear' }), first);
  assert.equal(typeof face.clearInstructionCache, 'function');
  face.clearInstructionCache({ reviewKey: 'clear' });
  const after = await face.readPlanModeInstructions({ reviewKey: 'clear' });
  assert.notEqual(after, first);
  assert.deepEqual(after.texts, ['first']);
});

test('three concurrent consumers share at most one in-flight loadOlder', async () => {
  let release;
  const gate = { promise: new Promise((resolve) => { release = resolve; }) };
  const source = pagedSource({ totalPages: 3, markerAfterPage: 2, pageSize: 1, gate });
  const ctx = { sessions: { binding: () => source.binding } };
  const reads = [
    actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'shared-a' }),
    actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'shared-b' }),
    actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'shared-c' }),
  ];
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(source.state.loads, 1, 'the three consumers join the same in-flight page load');
  assert.equal(source.state.maxConcurrent, 1);
  release();
  const results = await Promise.all(reads);
  for (const result of results) {
    assert.equal(result.complete, true);
    assert.equal(result.reason, 'boundary-confirmed');
  }
  assert.equal(source.state.maxConcurrent, 1, 'page loads are never issued concurrently for one source');
});

test('one consumer aborting does not cancel another consumer or the shared load', async () => {
  let release;
  const gate = { promise: new Promise((resolve) => { release = resolve; }) };
  const source = pagedSource({ totalPages: 2, markerAfterPage: 1, pageSize: 1, gate });
  const ctx = { sessions: { binding: () => source.binding } };
  const controller = new AbortController();
  const aborted = actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'abort-a', signal: controller.signal });
  const surviving = actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'abort-b' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(source.state.loads, 1);
  controller.abort();
  release();
  const abortedResult = await aborted;
  assert.equal(abortedResult.reason, 'cancelled');
  const survivingResult = await surviving;
  assert.equal(survivingResult.complete, true);
  assert.deepEqual(survivingResult.texts, ['instruction after page 1']);
});

function freshHarness(options = {}) {
  const log = [];
  const prompts = [];
  const archived = [];
  const createGate = options.createGate;
  const readGate = options.readGate;
  let loaded = false;
  const entries = options.ambiguous === true
    ? [userMessage('repaired-log text', 7)]
    : [planMode(true, 1), userMessage('original request', 2)];
  if (options.ambiguous === true) loaded = true;
  const binding = {
    eventSource: {
      getSnapshot: () => (loaded
        ? { entries, hasMore: false }
        : { entries: [], hasMore: true }),
    },
    session: {
      async loadOlder() {
        log.push('loadOlder');
        if (readGate !== undefined) await readGate.promise;
        loaded = true;
      },
      cancel: async () => ({ ok: true }),
    },
  };
  const ctx = {
    sessions: {
      create: async () => {
        log.push('create');
        if (createGate !== undefined) await createGate.promise;
        return 'new-session';
      },
      using: async (_id, _options, operation) => {
        log.push('using');
        return operation({
          binding: {
            session: {
              rename: async () => { log.push('rename'); },
              prompt: async (content) => { log.push('prompt'); prompts.push(content); return { ok: true }; },
            },
          },
        });
      },
      binding: () => binding,
    },
    remote: { session: { selectModel: async () => { log.push('selectModel'); return { ok: true }; } } },
    uiWorkspace: {
      openSession: (id) => log.push('open:' + id),
      archiveSession: async (id) => { log.push('archive:' + id); archived.push(id); },
    },
  };
  return { ctx, log, prompts, archived };
}

test('fresh execution starts binding, rename, and model selection while the instruction read continues', async () => {
  const createGate = { promise: undefined, resolve: undefined };
  createGate.promise = new Promise((resolve) => { createGate.resolve = resolve; });
  const readGate = { promise: undefined, resolve: undefined };
  readGate.promise = new Promise((resolve) => { readGate.resolve = resolve; });
  const harness = freshHarness({ createGate, readGate });
  const execution = actions.createFreshExecution({
    ctx: harness.ctx,
    sessionId: 'old-session',
    review: { plan: '# Plan' },
    presetId: 'standard',
    workspaceId: 'workspace-1',
    title: 'Old title',
    titleSuffix: ' · Execute plan',
    selection: { provider: 'p', model: 'm' },
    signal: new AbortController().signal,
    readPromptSwitches: () => ({ unlimitedBudget: false, includeOriginalInstructions: true, includeMinimalContext: false }),
    switches: { unlimitedBudget: false, includeOriginalInstructions: true, includeMinimalContext: false },
    stillPending: () => true,
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.log.includes('create'), true);
  createGate.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.log.includes('rename'), true, 'rename starts as soon as creation resolves');
  assert.equal(harness.log.includes('selectModel'), true, 'model selection starts as soon as creation resolves');
  assert.equal(harness.log.includes('prompt'), false, 'the prompt waits for the instruction read');
  assert.equal(harness.log.includes('using'), true);
  readGate.resolve();
  const result = await execution;
  assert.equal(result.sessionId, 'new-session');
  assert.match(harness.prompts[0][0].text, /original request/);
  assert.ok(harness.log.indexOf('prompt') < harness.log.indexOf('open:new-session'));
});

test('fresh execution refuses an incomplete instruction read before prompting and archives the session', async () => {
  const harness = freshHarness({ ambiguous: true });
  await assert.rejects(
    () => actions.createFreshExecution({
      ctx: harness.ctx,
      sessionId: 'old-session',
      review: { plan: '# Plan' },
      presetId: 'standard',
      workspaceId: 'workspace-1',
      selection: null,
      signal: new AbortController().signal,
      readPromptSwitches: () => ({ unlimitedBudget: true, includeOriginalInstructions: true, includeMinimalContext: false }),
      switches: { unlimitedBudget: true, includeOriginalInstructions: true, includeMinimalContext: false },
    }),
    (error) => {
      assert.equal(error.code, 'instructionsIncomplete');
      assert.equal(error.params.reason, 'ambiguous');
      return true;
    },
  );
  assert.equal(harness.log.includes('prompt'), false);
  assert.deepEqual(harness.archived, ['new-session']);
});

test('fresh execution skips the instruction read when the this-run switch is off', async () => {
  const harness = freshHarness();
  await actions.createFreshExecution({
    ctx: harness.ctx,
    sessionId: 'old-session',
    review: { plan: '# Plan' },
    presetId: 'standard',
    workspaceId: 'workspace-1',
    selection: null,
    signal: new AbortController().signal,
    readPromptSwitches: () => ({ unlimitedBudget: true, includeOriginalInstructions: false, includeMinimalContext: false }),
    switches: { unlimitedBudget: true, includeOriginalInstructions: false, includeMinimalContext: false },
  });
  assert.equal(harness.log.includes('loadOlder'), false);
  const text = harness.prompts[0][0].text;
  assert.equal(text.includes('<plan-mode-user-instructions>'), false);
});

/** The real Client window shape: { type, event }, with seq on the event. */
function windowEntry(event) {
  return { type: 'event', event };
}

/** A counting source for send-time re-read assertions. */
function rereadHarness({ entries = [planMode(true, 1), userMessage('cached instruction', 2)], hasMore = false, loadOlder } = {}) {
  const counters = { snapshots: 0, loads: 0 };
  const state = { entries, hasMore };
  const prompts = [];
  const archived = [];
  const log = [];
  const binding = {
    eventSource: {
      getSnapshot() {
        counters.snapshots += 1;
        return { entries: [...state.entries], hasMore: state.hasMore };
      },
    },
    session: {
      async loadOlder() {
        counters.loads += 1;
        if (loadOlder !== undefined) await loadOlder();
      },
      cancel: async () => ({ ok: true }),
    },
  };
  const ctx = {
    sessions: {
      create: async () => { log.push('create'); return 'new-session'; },
      using: async (_id, _options, operation) => operation({
        binding: {
          session: {
            rename: async () => { log.push('rename'); },
            prompt: async (content) => { log.push('prompt'); prompts.push(content); return { ok: true }; },
          },
        },
      }),
      binding: () => binding,
    },
    remote: { session: { selectModel: async () => ({ ok: true }) } },
    uiWorkspace: {
      openSession: (id) => log.push('open:' + id),
      archiveSession: async (id) => { log.push('archive:' + id); archived.push(id); },
    },
  };
  return { ctx, counters, state, prompts, archived, log, binding };
}

function rereadArgs(ctx, reviewKey) {
  return {
    ctx,
    sessionId: 'old-session',
    review: { plan: '# Plan' },
    presetId: 'standard',
    workspaceId: 'workspace-1',
    selection: null,
    signal: new AbortController().signal,
    readPromptSwitches: () => ({ unlimitedBudget: false, includeOriginalInstructions: true, includeMinimalContext: false }),
    switches: { unlimitedBudget: false, includeOriginalInstructions: true, includeMinimalContext: false },
    reviewKey,
  };
}

test('send-time re-read of an unchanged source is one snapshot read, zero pages, same texts', async () => {
  const harness = rereadHarness();
  const populated = await actions.readPlanModeInstructions(
    { sessions: { binding: () => harness.binding } },
    'old-session',
    { reviewKey: 'reread' },
  );
  assert.equal(populated.complete, true);
  harness.counters.snapshots = 0;
  harness.counters.loads = 0;
  const result = await actions.createFreshExecution({
    ...rereadArgs(harness.ctx, 'reread'),
    instructionRead: { texts: ['cached instruction'], complete: true, reason: 'boundary-confirmed' },
  });
  assert.equal(result.sessionId, 'new-session');
  assert.equal(harness.counters.loads, 0, 'a cache hit loads no page');
  assert.equal(harness.counters.snapshots, 1, 'a cache hit reads the snapshot once for its signature');
  assert.match(harness.prompts[0][0].text, /cached instruction/);
});

test('send-time re-read of a now-ambiguous source fails instead of trusting the supplied preview', async () => {
  const harness = rereadHarness();
  await actions.readPlanModeInstructions({ sessions: { binding: () => harness.binding } }, 'old-session', { reviewKey: 'reread-ambiguous' });
  harness.state.entries = [userMessage('repaired-log text', 9)];
  harness.counters.snapshots = 0;
  harness.counters.loads = 0;
  await assert.rejects(
    () => actions.createFreshExecution({
      ...rereadArgs(harness.ctx, 'reread-ambiguous'),
      instructionRead: { texts: ['cached instruction'], complete: true, reason: 'boundary-confirmed' },
    }),
    (error) => error.code === 'instructionsIncomplete' && error.params.reason === 'ambiguous',
  );
  assert.equal(harness.prompts.length, 0, 'no prompt is sent when send-time completeness fails');
  assert.deepEqual(harness.archived, ['new-session']);
});

test('send-time re-read of a stalled source fails instead of trusting the supplied preview', async () => {
  const harness = rereadHarness({ entries: [], hasMore: true, loadOlder: async () => {} });
  await assert.rejects(
    () => actions.createFreshExecution({
      ...rereadArgs(harness.ctx, 'reread-stalled'),
      instructionRead: { texts: ['cached instruction'], complete: true, reason: 'boundary-confirmed' },
    }),
    (error) => error.code === 'instructionsIncomplete' && error.params.reason === 'stalled',
  );
  assert.equal(harness.prompts.length, 0);
  assert.deepEqual(harness.archived, ['new-session']);
});
test('the window revision is the primary cache signature', async () => {
  const entries = [windowEntry(planMode(true, 1).event), windowEntry(userMessage('cached instruction', 2).event)];
  let revision = 7;
  let guarded = false;
  const guardedEntries = new Proxy([...entries], {
    get(target, key) {
      if (key === '0') throw new Error('the window was folded again');
      return Reflect.get(target, key);
    },
  });
  const binding = {
    eventSource: {
      getSnapshot: () => ({ entries: guarded ? guardedEntries : entries, hasMore: false, revision }),
    },
    session: {},
  };
  const ctx = { sessions: { binding: () => binding } };
  const first = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'revision' });
  assert.equal(first.complete, true);

  // Same revision: a hit, proven by touching no entry at all.
  guarded = true;
  const second = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'revision' });
  assert.equal(second, first, 'an unchanged revision reuses the cached result');

  // A different revision invalidates even with identical entries and hasMore.
  guarded = false;
  revision = 8;
  const third = await actions.readPlanModeInstructions(ctx, 'session-1', { reviewKey: 'revision' });
  assert.notEqual(third, first, 'a changed revision must miss the cache');
  assert.deepEqual(third.texts, ['cached instruction']);
});
