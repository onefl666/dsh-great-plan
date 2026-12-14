import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FRESH_PROMPT_INTRO,
  FRESH_PROMPT_WARN_CHARS,
  FRESH_SESSION_NOTE,
  PLAN_APPROVED_HANDOFF,
  PLAN_MODE_INSTRUCTIONS_HEADING,
  UNLIMITED_BUDGET_REMINDER,
  buildMinimalRuntimeContext,
  collectPlanModeInstructions,
  composeFreshPrompt,
  composeFreshTitle,
  describeFreshPrompt,
  findPlanModeStart,
  findTurnStart,
  formatTimestamp,
  normalizePromptSwitches,
  planPreviewText,
  readHostRuntimeFacts,
  readPlanModeInstructionsFromSession,
  readPromptSwitches,
  readTuiIntegrationEnabled,
} from '../../lib/host/fresh-prompt.js';

/*
 * The Web Client chunk is a browser-module factory. Materialize it once with a
 * fake loader so the Host twin can be compared byte-for-byte with the shipped
 * Web implementation.
 */
const registry = new Map();
globalThis.window = {
  __ModuleLoader__: {
    load(registration) {
      registry.set(registration.chunk ?? 'entry', registration);
    },
  },
};
await import('../../lib/client.actions.js');
const web = registry.get('client.actions.js').factory(() => {
  throw new Error('client.actions.js must not require a sibling synchronously');
});

function volatile(value) {
  return { get: () => value };
}

test('the Host fresh-prompt constants are the fixed English Web constants', () => {
  assert.equal(FRESH_PROMPT_INTRO, web.FRESH_PROMPT_INTRO);
  assert.equal(UNLIMITED_BUDGET_REMINDER, web.UNLIMITED_BUDGET_REMINDER);
  assert.equal(PLAN_MODE_INSTRUCTIONS_HEADING, web.PLAN_MODE_INSTRUCTIONS_HEADING);
  assert.equal(PLAN_APPROVED_HANDOFF, web.PLAN_APPROVED_HANDOFF);
  assert.equal(FRESH_PROMPT_WARN_CHARS, web.FRESH_PROMPT_WARN_CHARS);
  for (const text of [FRESH_PROMPT_INTRO, UNLIMITED_BUDGET_REMINDER, PLAN_MODE_INSTRUCTIONS_HEADING, FRESH_SESSION_NOTE, PLAN_APPROVED_HANDOFF]) {
    assert.equal(/[\u3400-\u9fff]/u.test(text), false, 'model-facing text must stay English');
  }
});

test('composeFreshPrompt and describeFreshPrompt match the Web implementation over a matrix', () => {
  const plans = [
    '# Plan\n\nDo the thing.',
    '## 中文计划\n\n保留用户语言与计划正文。',
    '# Huge\n\n' + 'x'.repeat(40000),
  ];
  const presets = [undefined, 'minimal', 'standard'];
  const instructionSets = [[], ['first instruction'], ['first', 'second\nwith newline']];
  const switchSets = [
    { unlimitedBudget: true, includeOriginalInstructions: true, includeMinimalContext: true },
    { unlimitedBudget: false, includeOriginalInstructions: true, includeMinimalContext: true },
    { unlimitedBudget: true, includeOriginalInstructions: false, includeMinimalContext: true },
    { unlimitedBudget: true, includeOriginalInstructions: true, includeMinimalContext: false },
    { unlimitedBudget: false, includeOriginalInstructions: false, includeMinimalContext: false },
  ];
  const runtimeFacts = { system: 'darwin', time: '2026-11-24T19:37:18+08:00[Asia/Shanghai]' };
  for (const plan of plans) {
    for (const presetId of presets) {
      for (const instructions of instructionSets) {
        for (const switches of switchSets) {
          const args = {
            plan,
            presetId,
            instructions,
            workspaceDirectory: '/tmp/workspace',
            runtimeFacts,
            switches,
          };
          assert.equal(composeFreshPrompt(args), web.composeFreshPrompt(args));
          assert.deepEqual(describeFreshPrompt(args), web.describeFreshPrompt(args));
        }
      }
    }
  }
});

test('the Host preview keeps the six ordered blocks and the oversized boundary', () => {
  const preview = describeFreshPrompt({
    plan: '# Plan\n\nBody',
    presetId: 'minimal',
    instructions: ['one', 'two'],
    workspaceDirectory: '/tmp/w',
    runtimeFacts: { system: 'linux', time: '2026-01-01T00:00:00+00:00[UTC]' },
    switches: { unlimitedBudget: true, includeOriginalInstructions: true, includeMinimalContext: true },
  });
  assert.deepEqual(preview.blocks.map((block) => block.id), ['intro', 'budget', 'runtime', 'instructions', 'plan', 'approved']);
  assert.equal(preview.blocks.reduce((total, block) => total + block.chars, 0), preview.totalChars);
  assert.equal(preview.instructionCount, 2);
  assert.equal(preview.oversized, false);
  assert.equal(preview.text.endsWith(PLAN_APPROVED_HANDOFF), true);

  const boundary = describeFreshPrompt({ plan: '# P\n\n' + 'x'.repeat(FRESH_PROMPT_WARN_CHARS) });
  assert.equal(boundary.oversized, true);
});

test('an empty plan throws the stable emptyPlan code', () => {
  assert.throws(() => composeFreshPrompt({ plan: '   ' }), (error) => error.code === 'emptyPlan');
  assert.throws(() => describeFreshPrompt({ plan: undefined }), (error) => error.code === 'emptyPlan');
});

test('planPreviewText and composeFreshTitle match the Web implementation', () => {
  for (const plan of ['', 'plain text', '# Heading\n\nParagraph **bold**', '## 中文标题\n\n正文', '# ' + 'x'.repeat(500)]) {
    assert.deepEqual(planPreviewText(plan), web.planPreviewText(plan));
  }
  for (const [title, suffix] of [['Session', ' · Fresh'], ['', ' · Fresh'], ['A'.repeat(100), ' · Fresh'], ['Already · Fresh', ' · Fresh']]) {
    assert.equal(composeFreshTitle(title, suffix), web.composeFreshTitle(title, suffix));
  }
});

test('plan-mode instruction folding matches the Web implementation', () => {
  const events = [
    { type: 'turn/start', data: {} },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'before plan' }] } },
    { type: 'command/run', data: { name: 'plan', args: 'first request' } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'after plan' }] } },
    { type: 'user/message', data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'injected' }] } },
    { type: 'plan/mode', data: { active: true } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'second' }] } },
    { type: 'command/run', data: { name: 'plan', args: 'repeat' } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'third' }] } },
    { type: 'plan/mode', data: { active: false } },
    { type: 'command/run', data: { name: 'plan', args: 'new episode' } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'fourth' }] } },
  ];
  const entries = events.map((event) => ({ event }));
  assert.deepEqual(findPlanModeStart(events), web.findPlanModeStart(entries));
  assert.deepEqual(findTurnStart(events), web.findTurnStart(entries));
  assert.deepEqual(
    collectPlanModeInstructions(events, findPlanModeStart(events)),
    web.collectPlanModeInstructions(entries, web.findPlanModeStart(entries)),
  );
  assert.deepEqual(
    collectPlanModeInstructions(events, undefined),
    web.collectPlanModeInstructions(entries, undefined),
  );
});

test('readPlanModeInstructionsFromSession reads the full snapshot and degrades safely', () => {
  const events = [
    { type: 'plan/mode', data: { active: true } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'one' }] } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'two' }] } },
  ];
  assert.deepEqual(readPlanModeInstructionsFromSession({ snapshotEvents: () => events }), {
    texts: ['one', 'two'],
    found: true,
    kind: 'plan-mode',
    pagesLoaded: 0,
    complete: true,
    reason: 'boundary-confirmed',
  });
  assert.deepEqual(readPlanModeInstructionsFromSession({ snapshotEvents: () => { throw new Error('boom'); } }), {
    texts: [],
    found: false,
    kind: undefined,
    pagesLoaded: 0,
    complete: false,
    reason: 'read-failed',
  });
  assert.deepEqual(readPlanModeInstructionsFromSession(undefined), {
    texts: [],
    found: false,
    kind: undefined,
    pagesLoaded: 0,
    complete: false,
    reason: 'source-unavailable',
  });
});

test('the Host completeness reasons match the Web contract', () => {
  // No marker and the snapshot reaches the session start: every real user text
  // belongs to the episode; injected contexts are excluded.
  const sessionStart = [
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'first request' }] } },
    { type: 'user/message', seq: 2, data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'injected' }] } },
    { type: 'user/message', seq: 3, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'second request' }] } },
  ];
  assert.deepEqual(readPlanModeInstructionsFromSession({ snapshotEvents: () => sessionStart }), {
    texts: ['first request', 'second request'],
    found: true,
    kind: 'session-start',
    pagesLoaded: 0,
    complete: true,
    reason: 'session-start',
  });

  // A truncated/repaired log cannot prove the episode start.
  const repaired = [
    { type: 'user/message', seq: 9, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'visible' }] } },
  ];
  assert.deepEqual(readPlanModeInstructionsFromSession({ snapshotEvents: () => repaired }), {
    texts: ['visible'],
    found: true,
    kind: undefined,
    pagesLoaded: 0,
    complete: false,
    reason: 'ambiguous',
  });

  // A complete empty result is legitimate.
  assert.deepEqual(readPlanModeInstructionsFromSession({ snapshotEvents: () => [] }), {
    texts: [],
    found: false,
    kind: 'session-start',
    pagesLoaded: 0,
    complete: true,
    reason: 'session-start',
  });
});

test('the Host fold and collector keep verbatim texts and never append command args', () => {
  const events = [
    { type: 'command/run', seq: 1, data: { name: 'plan', args: '  raw command text  ' } },
    { type: 'user/message', seq: 2, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '  spaced text  ' }] } },
    { type: 'plan/mode', seq: 3, data: { active: true } },
  ];
  const start = findPlanModeStart(events);
  assert.equal(start.kind, 'plan-mode');
  assert.deepEqual(collectPlanModeInstructions(events, start), ['  spaced text  ']);

  const commandOnly = [{ type: 'command/run', seq: 1, data: { name: 'plan', args: 'only args' } }];
  assert.deepEqual(collectPlanModeInstructions(commandOnly, findPlanModeStart(commandOnly)), []);
});

test('the Web and Host readers agree on folding, completeness, and verbatim texts', async () => {
  const fixtures = [
    {
      name: 'committed transition with an initiating text',
      events: [
        { type: 'command/run', seq: 1, data: { commandId: 'c1', name: 'plan', args: '  raw  ' } },
        { type: 'user/message', seq: 2, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '  verbatim request  ' }] } },
        { type: 'plan/mode', seq: 3, data: { active: true } },
        { type: 'user/message', seq: 4, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'second request' }] } },
      ],
    },
    {
      name: 'no marker reaching the session start',
      events: [
        { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'first request' }] } },
        { type: 'user/message', seq: 2, data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'injected' }] } },
      ],
    },
    {
      name: 'truncated log',
      events: [
        { type: 'user/message', seq: 7, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'visible only' }] } },
      ],
    },
  ];
  for (const [index, fixture] of fixtures.entries()) {
    const entries = fixture.events.map((event) => ({ event }));
    const webResult = await web.readPlanModeInstructions(
      {
        sessions: {
          binding: () => ({
            eventSource: { getSnapshot: () => ({ entries, hasMore: false }) },
            session: {},
          }),
        },
      },
      'session-1',
      { reviewKey: 'parity-' + index },
    );
    const hostResult = readPlanModeInstructionsFromSession({ snapshotEvents: () => fixture.events });
    assert.deepEqual(webResult.texts, hostResult.texts, fixture.name);
    assert.equal(webResult.found, hostResult.found, fixture.name);
    assert.equal(webResult.kind, hostResult.kind, fixture.name);
    assert.equal(webResult.complete, hostResult.complete, fixture.name);
    assert.equal(webResult.reason, hostResult.reason, fixture.name);
    assert.equal(webResult.pagesLoaded, 0, fixture.name);
    assert.equal(hostResult.pagesLoaded, 0, fixture.name);
  }
});

test('Host runtime facts use the Host platform and the same timestamp format', () => {
  const now = new Date('2026-11-24T11:37:18.000Z');
  const facts = readHostRuntimeFacts({ now, timeZone: 'Asia/Shanghai', system: 'linux' });
  assert.equal(facts.system, 'linux');
  assert.equal(facts.time, formatTimestamp(now, 'Asia/Shanghai'));
  assert.equal(facts.time, '2026-11-24T19:37:18+08:00[Asia/Shanghai]');
  assert.equal(readHostRuntimeFacts({ now, timeZone: 'Asia/Shanghai', system: '  ' }).system, undefined);
});

test('Config readers keep the documented defaults and volatile references', () => {
  assert.deepEqual(readPromptSwitches(undefined), {
    unlimitedBudget: true,
    includeOriginalInstructions: true,
    includeMinimalContext: true,
  });
  assert.deepEqual(readPromptSwitches({
    injectUnlimitedBudgetPrompt: volatile(false),
    includeOriginalUserInstructions: volatile(false),
    includeMinimalRuntimeContext: volatile(false),
  }), {
    unlimitedBudget: false,
    includeOriginalInstructions: false,
    includeMinimalContext: false,
  });
  assert.equal(readTuiIntegrationEnabled(undefined), false);
  assert.equal(readTuiIntegrationEnabled({ enableTuiIntegration: volatile(true) }), true);
  assert.equal(readTuiIntegrationEnabled({ enableTuiIntegration: volatile(false) }), false);
  assert.deepEqual(normalizePromptSwitches(() => ({ unlimitedBudget: false })), {
    unlimitedBudget: false,
    includeOriginalInstructions: true,
    includeMinimalContext: true,
  });
  assert.deepEqual(normalizePromptSwitches(() => { throw new Error('boom'); }), {
    unlimitedBudget: true,
    includeOriginalInstructions: true,
    includeMinimalContext: true,
  });
});

test('buildMinimalRuntimeContext keeps the fixed English labels and note', () => {
  const text = buildMinimalRuntimeContext({
    workspaceDirectory: '/tmp/w',
    system: 'darwin',
    time: '2026-01-01T00:00:00+00:00[UTC]',
  });
  assert.equal(text, '<fresh-session-context>\nWorkspace: /tmp/w\nPlatform: darwin\nTime: 2026-01-01T00:00:00+00:00[UTC]\nFresh session: the previous conversation is not included.\n</fresh-session-context>');
  assert.equal(text, web.buildMinimalRuntimeContext({
    workspaceDirectory: '/tmp/w',
    system: 'darwin',
    time: '2026-01-01T00:00:00+00:00[UTC]',
  }));
});
