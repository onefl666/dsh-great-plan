import assert from 'node:assert/strict';
import test from 'node:test';

import { createTuiReviewController } from '../../lib/host/tui-actions.js';

function volatile(value) {
  return { get: () => value };
}

function planRequest(agent, signal) {
  return {
    agent,
    signal,
    questions: [{
      id: 'plan-review',
      header: 'Plan review',
      question: 'Approve this plan and leave plan mode?',
      detail: '# Plan\n\nDo the thing.',
      options: [
        { label: 'Approve', description: 'Leave plan mode.' },
        { label: 'Keep planning', description: 'Stay in plan mode.' },
      ],
      intent: { kind: 'plan-review', approve: 'Approve' },
    }],
  };
}

function createAgent(id, options = {}) {
  let selection = options.selection;
  const calls = [];
  const agent = {
    id,
    calls,
    session: {
      snapshotEvents: () => options.events ?? [
        { type: 'plan/mode', data: { active: true } },
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'original request' }] } },
      ],
    },
    model: {
      current: () => selection,
      select(next) {
        calls.push(['select', next]);
        selection = next;
      },
    },
    async cancel(cause) {
      calls.push(['cancel', cause]);
      options.onCancel?.();
    },
    async whenIdle() {
      calls.push(['whenIdle']);
    },
  };
  return agent;
}

function createChannel(overrides = {}) {
  const calls = [];
  const channel = {
    agentId: 'a',
    cwd: '/tmp/workspace',
    sessionTitle: 'Session',
    agentPreset: 'standard',
    working: false,
    calls,
    async listModels() { return [{ provider: 'deepseek', id: 'chat', name: 'Chat' }]; },
    async listProviders() { return [{ id: 'deepseek', name: 'DeepSeek' }]; },
    async listEfforts() { return { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'medium' }; },
    async listPresets() { return [{ id: 'standard', name: 'Standard', isDefault: true }]; },
    async newSession() {
      calls.push(['newSession']);
      channel.agentId = 'b';
      return true;
    },
    async switchPreset(id) {
      calls.push(['switchPreset', id]);
      channel.agentPreset = id;
      return true;
    },
    renameSession(title) {
      calls.push(['renameSession', title]);
    },
    async submit(text) {
      calls.push(['submit', text]);
    },
    async resumeTo(id) {
      calls.push(['resumeTo', id]);
      channel.agentId = id;
      return { ok: true };
    },
    ...overrides,
  };
  return channel;
}

function createHarness(options = {}) {
  const agents = new Map();
  const oldAgent = createAgent('a', options.agentOptions);
  agents.set('a', oldAgent);
  const newAgent = createAgent('b', options.newAgentOptions);
  agents.set('b', newAgent);
  const channel = createChannel(options.channelOptions);
  const compactCalls = [];
  const compactCommand = {
    async handler(invocation) {
      compactCalls.push(invocation);
      return options.compactResult ?? { kind: 'success', text: 'Compacted 2 history items (~10 tokens).' };
    },
  };
  const scene = { opened: 0, closed: 0 };
  const controller = createTuiReviewController({
    config: options.config ?? { enableTuiIntegration: volatile(true) },
    compactCommand,
    getAgents: () => ({ get: (id) => agents.get(id) }),
    openScene: () => {
      scene.opened += 1;
      return options.openScene ?? true;
    },
    closeScene: () => { scene.closed += 1; },
    createCancelledError: async () => {
      const error = new Error('dismissed');
      error.name = 'UserQuestionError';
      error.code = 'ASK_CANCELLED';
      return error;
    },
    readPromptSwitches: () => options.switches ?? {
      unlimitedBudget: true,
      includeOriginalInstructions: true,
      includeMinimalContext: true,
    },
    readRuntimeFacts: () => ({ system: 'linux', time: '2026-01-01T00:00:00+00:00[UTC]' }),
    idleTimeoutMs: 1000,
  });
  return { controller, oldAgent, newAgent, channel, compactCalls, scene, agents };
}

function nextAnswer() {
  return { answers: [{ id: 'plan-review', selected: ['Keep planning'] }] };
}

test('disabled integration delegates without opening the scene', async () => {
  const { controller, oldAgent, scene } = createHarness({
    config: { enableTuiIntegration: volatile(false) },
  });
  let nextCalls = 0;
  const answer = await controller.handleRequest(planRequest(oldAgent), async () => {
    nextCalls += 1;
    return nextAnswer();
  });
  assert.deepEqual(answer, nextAnswer());
  assert.equal(nextCalls, 1);
  assert.equal(scene.opened, 0);
});

test('non-plan-review requests and invalid intents delegate', async () => {
  const { controller, oldAgent, scene } = createHarness();
  let nextCalls = 0;
  const next = async () => { nextCalls += 1; return nextAnswer(); };
  const generic = planRequest(oldAgent);
  generic.questions[0].intent = { kind: 'approval', approve: 'Approve', reject: 'Reject' };
  await controller.handleRequest(generic, next);
  const multi = planRequest(oldAgent);
  multi.questions.push({ ...multi.questions[0], id: 'second' });
  await controller.handleRequest(multi, next);
  const noDetail = planRequest(oldAgent);
  noDetail.questions[0].detail = '';
  await controller.handleRequest(noDetail, next);
  assert.equal(nextCalls, 3);
  assert.equal(scene.opened, 0);
});

test('a valid request opens the scene and approve settles the native answer shape', async () => {
  const { controller, oldAgent, scene } = createHarness();
  const promise = controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  assert.equal(scene.opened, 1);
  const entry = controller.getEntryForAgent('a');
  assert.ok(entry);
  const result = await controller.approve(entry);
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(await promise, {
    answers: [{ id: 'plan-review', selected: ['Approve'] }],
  });
  assert.equal(controller.getEntryForAgent('a'), undefined);
  assert.equal(scene.closed, 0, 'the scene closes itself after a successful action');
});

test('dismiss rejects with the native ASK_CANCELLED error', async () => {
  const { controller, oldAgent } = createHarness();
  const promise = controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const result = await controller.dismiss(entry);
  assert.deepEqual(result, { ok: true });
  await assert.rejects(promise, (error) => error.code === 'ASK_CANCELLED');
});

test('delegate closes the scene before handing the request to the native answerer', async () => {
  const { controller, oldAgent, scene } = createHarness();
  let nextCalls = 0;
  const promise = controller.handleRequest(planRequest(oldAgent), async () => {
    nextCalls += 1;
    assert.equal(scene.closed, 1, 'the scene must be closed before the native panel appears');
    return nextAnswer();
  });
  const entry = controller.getEntryForAgent('a');
  assert.equal(await controller.delegate(entry), true);
  assert.deepEqual(await promise, nextAnswer());
  assert.equal(nextCalls, 1);
});

test('an aborted request rejects and never approves', async () => {
  const { controller, oldAgent } = createHarness();
  const abort = new AbortController();
  const promise = controller.handleRequest(planRequest(oldAgent, abort.signal), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  abort.abort();
  await assert.rejects(promise, /aborted/u);
  assert.equal(entry.state, 'settled');
  assert.equal(controller.getEntryForAgent('a'), undefined);
});

test('a scene that cannot open delegates immediately', async () => {
  const { controller, oldAgent, scene } = createHarness({ openScene: false });
  let nextCalls = 0;
  const answer = await controller.handleRequest(planRequest(oldAgent), async () => {
    nextCalls += 1;
    return nextAnswer();
  });
  assert.deepEqual(answer, nextAnswer());
  assert.equal(nextCalls, 1);
  assert.equal(scene.opened, 1);
});

test('only one active review is claimed; a second request delegates', async () => {
  const { controller, oldAgent } = createHarness();
  const first = controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  let nextCalls = 0;
  await controller.handleRequest(planRequest(oldAgent), async () => {
    nextCalls += 1;
    return nextAnswer();
  });
  assert.equal(nextCalls, 1);
  await controller.dismiss(controller.getEntryForAgent('a'));
  await assert.rejects(first, (error) => error.code === 'ASK_CANCELLED');
});

test('compact success approves; failure keeps the review open and never approves', async () => {
  const { controller, oldAgent, compactCalls } = createHarness();
  const promise = controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const success = await controller.compact(entry);
  assert.equal(success.ok, true);
  assert.equal(compactCalls.length, 1);
  assert.deepEqual(await promise, {
    answers: [{ id: 'plan-review', selected: ['Approve'] }],
  });

  const failing = createHarness({ compactResult: { kind: 'error', text: 'Compaction is unavailable.' } });
  const failingPromise = failing.controller.handleRequest(planRequest(failing.oldAgent), async () => nextAnswer());
  const failingEntry = failing.controller.getEntryForAgent('a');
  const failure = await failing.controller.compact(failingEntry);
  assert.deepEqual(failure, { ok: false, message: 'Compaction is unavailable.' });
  assert.equal(failingEntry.compactFailure, 'Compaction is unavailable.');
  assert.equal(failingEntry.state, 'pending');
  const approved = await failing.controller.approve(failingEntry);
  assert.equal(approved.ok, true);
  await failingPromise;
});

test('a compaction abort never approves and leaves the review pending', async () => {
  const { controller, oldAgent } = createHarness({
    compactResult: { kind: 'error', text: 'Compaction was cancelled.' },
  });
  const promise = controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const result = await controller.compact(entry);
  assert.equal(result.ok, false);
  assert.equal(entry.state, 'pending');
  await controller.dismiss(entry);
  await assert.rejects(promise, (error) => error.code === 'ASK_CANCELLED');
});

test('model selection uses the exact public agent.model.select payload', async () => {
  const { controller, oldAgent } = createHarness();
  controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const result = controller.selectModel(entry, { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' });
  assert.deepEqual(result, {
    ok: true,
    selection: { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' },
  });
  assert.deepEqual(oldAgent.calls.at(-1), ['select', { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' }]);
  assert.deepEqual(controller.readSelection(entry), { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' });
});

test('fresh execution stops the old turn, creates a session, applies preset/model, and submits', async () => {
  const abort = new AbortController();
  const { controller, oldAgent, newAgent, channel } = createHarness({
    agentOptions: { onCancel: () => abort.abort() },
  });
  const promise = controller.handleRequest(planRequest(oldAgent, abort.signal), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const preview = controller.buildFreshPreview(entry, {
    channel,
    presetId: 'minimal',
    switches: { unlimitedBudget: true, includeOriginalInstructions: true, includeMinimalContext: true },
  });
  assert.equal(preview.instructionCount, 1);
  const result = await controller.executeFresh(entry, {
    channel,
    preview,
    presetId: 'minimal',
    selection: { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' },
  });
  assert.equal(result.ok, true);
  assert.equal(result.sessionId, 'b');
  assert.deepEqual(oldAgent.calls.slice(0, 2), [['cancel', { kind: 'user' }], ['whenIdle']]);
  assert.deepEqual(channel.calls.map((call) => call[0]), ['newSession', 'switchPreset', 'renameSession', 'submit']);
  assert.deepEqual(newAgent.calls.at(-1), ['select', { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' }]);
  assert.equal(channel.calls.at(-1)[1], preview.text);
  await assert.rejects(promise, /aborted/u);
  assert.equal(entry.state, 'settled');
});

test('the TUI fresh preview carries the instruction completeness result', async () => {
  const { controller, oldAgent, channel } = createHarness();
  controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const preview = controller.buildFreshPreview(entry, { channel });
  assert.equal(preview.instructionsComplete, true);
  assert.equal(preview.instructionsReason, 'boundary-confirmed');
  assert.equal(preview.instructionRead.complete, true);
  assert.deepEqual(preview.instructionRead.texts, ['original request']);

  const ambiguous = createHarness({
    agentOptions: {
      events: [
        { type: 'user/message', seq: 9, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'visible only' }] } },
      ],
    },
  });
  ambiguous.controller.handleRequest(planRequest(ambiguous.oldAgent), async () => nextAnswer());
  const ambiguousEntry = ambiguous.controller.getEntryForAgent('a');
  const ambiguousPreview = ambiguous.controller.buildFreshPreview(ambiguousEntry, { channel: ambiguous.channel });
  assert.equal(ambiguousPreview.instructionsComplete, false);
  assert.equal(ambiguousPreview.instructionsReason, 'ambiguous');
  assert.deepEqual(ambiguousPreview.instructions, ['visible only']);
});

test('fresh execution refuses an incomplete instruction read before stopping the old turn', async () => {
  const abort = new AbortController();
  const { controller, oldAgent, channel } = createHarness({
    agentOptions: {
      onCancel: () => abort.abort(),
      events: [
        { type: 'user/message', seq: 9, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'visible only' }] } },
      ],
    },
  });
  const promise = controller.handleRequest(planRequest(oldAgent, abort.signal), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const preview = controller.buildFreshPreview(entry, { channel });
  assert.equal(preview.instructionsComplete, false);
  const result = await controller.executeFresh(entry, { channel, preview });
  assert.equal(result.ok, false);
  assert.match(result.message, /not been read completely/u);
  assert.equal(oldAgent.calls.some((call) => call[0] === 'cancel'), false);
  assert.equal(channel.calls.some((call) => call[0] === 'newSession'), false);
  await controller.dismiss(entry);
  await assert.rejects(promise, (error) => error.code === 'ASK_CANCELLED');
});

test('fresh execution with instructions off proceeds without the incomplete read', async () => {
  const abort = new AbortController();
  const { controller, oldAgent, channel } = createHarness({
    agentOptions: {
      onCancel: () => abort.abort(),
      events: [
        { type: 'user/message', seq: 9, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'visible only' }] } },
      ],
    },
    switches: { unlimitedBudget: false, includeOriginalInstructions: false, includeMinimalContext: false },
  });
  const promise = controller.handleRequest(planRequest(oldAgent, abort.signal), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const preview = controller.buildFreshPreview(entry, { channel });
  assert.equal(preview.instructionsComplete, true);
  const result = await controller.executeFresh(entry, { channel, preview });
  assert.equal(result.ok, true);
  assert.equal(channel.calls.at(-1)[1].includes('<plan-mode-user-instructions>'), false);
  await assert.rejects(promise, /aborted/u);
});

test('fresh execution re-reads at send time and sends the read texts, not the previewed copies', async () => {
  const abort = new AbortController();
  const events = [
    { type: 'plan/mode', data: { active: true } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'previewed instruction' }] } },
  ];
  const { controller, oldAgent, channel } = createHarness({
    agentOptions: { onCancel: () => abort.abort(), events },
  });
  const promise = controller.handleRequest(planRequest(oldAgent, abort.signal), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const preview = controller.buildFreshPreview(entry, { channel });
  assert.match(preview.text, /previewed instruction/u);

  // The live snapshot gains a user text after the preview was built.
  events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'added after preview' }] } });
  const result = await controller.executeFresh(entry, { channel, preview });
  assert.equal(result.ok, true);
  const sent = channel.calls.at(-1)[1];
  assert.match(sent, /previewed instruction/u);
  assert.match(sent, /added after preview/u, 'the send-time read texts are used');
  await assert.rejects(promise, /aborted/u);
});

test('fresh execution refuses when the send-time snapshot is no longer complete', async () => {
  const abort = new AbortController();
  const events = [
    { type: 'plan/mode', data: { active: true } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'previewed instruction' }] } },
  ];
  const { controller, oldAgent, channel } = createHarness({
    agentOptions: { onCancel: () => abort.abort(), events },
  });
  const promise = controller.handleRequest(planRequest(oldAgent, abort.signal), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const preview = controller.buildFreshPreview(entry, { channel });
  assert.equal(preview.instructionsComplete, true);

  // The live snapshot becomes a repaired/truncated log after the preview.
  events.length = 0;
  events.push({ type: 'user/message', seq: 9, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'visible only' }] } });
  const result = await controller.executeFresh(entry, { channel, preview });
  assert.equal(result.ok, false);
  assert.match(result.message, /not been read completely/u);
  assert.equal(oldAgent.calls.some((call) => call[0] === 'cancel'), false);
  assert.equal(channel.calls.some((call) => call[0] === 'newSession'), false);
  await controller.dismiss(entry);
  await assert.rejects(promise, (error) => error.code === 'ASK_CANCELLED');
});

test('fresh execution refuses a new session that did not switch and never submits', async () => {
  const abort = new AbortController();
  const { controller, oldAgent, channel } = createHarness({
    agentOptions: { onCancel: () => abort.abort() },
    channelOptions: {
      async newSession() { return false; },
    },
  });
  const promise = controller.handleRequest(planRequest(oldAgent, abort.signal), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const result = await controller.executeFresh(entry, { channel });
  assert.equal(result.ok, false);
  assert.match(result.message, /refused/u);
  assert.equal(channel.calls.some((call) => call[0] === 'submit'), false);
  await assert.rejects(promise, /aborted/u);
});

test('a post-create failure returns to the old session and reports the retained new session', async () => {
  const abort = new AbortController();
  const { controller, oldAgent, channel } = createHarness({
    agentOptions: { onCancel: () => abort.abort() },
    channelOptions: {
      async submit() { throw new Error('submit failed'); },
    },
  });
  const promise = controller.handleRequest(planRequest(oldAgent, abort.signal), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  const result = await controller.executeFresh(entry, { channel });
  assert.equal(result.ok, false);
  assert.equal(result.newSessionId, 'b');
  assert.match(result.message, /submit failed/u);
  assert.deepEqual(channel.calls.filter((call) => call[0] === 'resumeTo'), [['resumeTo', 'a']]);
  assert.equal(channel.agentId, 'a');
  await assert.rejects(promise, /aborted/u);
});

test('a stale channel refuses fresh execution before stopping the old turn', async () => {
  const { controller, oldAgent, channel } = createHarness();
  controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  const entry = controller.getEntryForAgent('a');
  channel.agentId = 'other';
  const result = await controller.executeFresh(entry, { channel });
  assert.equal(result.ok, false);
  assert.match(result.message, /changed/u);
  assert.equal(oldAgent.calls.some((call) => call[0] === 'cancel'), false);
});

test('unmount delegates a pending review and dismisses a mismatched one', async () => {
  const first = createHarness();
  first.controller.handleRequest(planRequest(first.oldAgent), async () => nextAnswer());
  const firstEntry = first.controller.getEntryForAgent('a');
  first.controller.onSceneUnmount(firstEntry, 'a');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.scene.closed, 1);

  const second = createHarness();
  const promise = second.controller.handleRequest(planRequest(second.oldAgent), async () => nextAnswer());
  const secondEntry = second.controller.getEntryForAgent('a');
  second.controller.onSceneUnmount(secondEntry, 'b');
  await assert.rejects(promise, (error) => error.code === 'ASK_CANCELLED');
});

test('dispose rejects every pending review and closes the scene', async () => {
  const { controller, oldAgent, scene } = createHarness();
  const promise = controller.handleRequest(planRequest(oldAgent), async () => nextAnswer());
  controller.dispose();
  await assert.rejects(promise, (error) => error.code === 'ASK_CANCELLED');
  assert.equal(scene.closed, 1);
  assert.equal(controller.isEnabled(), false);
});
