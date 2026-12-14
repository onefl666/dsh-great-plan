import assert from 'node:assert/strict';
import test from 'node:test';

import { createGreatPlanScene } from '../../lib/host/tui-scene.js';

function createElement(type, props, ...children) {
  const normalized = children.length === 0 ? undefined : children.length === 1 ? children[0] : children;
  return {
    type,
    props: {
      ...(props === null || props === undefined ? {} : props),
      ...normalized === undefined ? {} : { children: normalized },
    },
    children: normalized,
  };
}

const hookFrames = [];
function currentFrame() {
  return hookFrames[hookFrames.length - 1];
}

/** Run the effects collected during one render, honoring dependency equality. */
function runEffects(frame) {
  for (const slot of frame.slots) {
    if (slot === null || typeof slot !== 'object' || slot.effect !== true || slot.pending !== true) continue;
    slot.pending = false;
    const changed = slot.mounted !== true
      || slot.deps === undefined
      || slot.nextDeps === undefined
      || slot.deps.length !== slot.nextDeps.length
      || slot.deps.some((value, index) => !Object.is(value, slot.nextDeps[index]));
    if (!changed) continue;
    slot.mounted = true;
    slot.deps = slot.nextDeps;
    const cleanup = slot.callback();
    slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
  }
}

function mount(component) {
  const frame = { slots: [], index: 0 };
  const render = (props) => {
    frame.index = 0;
    hookFrames.push(frame);
    try {
      return component(props);
    } finally {
      hookFrames.pop();
      runEffects(frame);
    }
  };
  return { render };
}

const fakeReact = {
  createElement,
  Fragment: Symbol('Fragment'),
  useState(initial) {
    const frame = currentFrame();
    if (frame === undefined) return [typeof initial === 'function' ? initial() : initial, () => {}];
    const index = frame.index;
    frame.index += 1;
    if (frame.slots.length <= index) frame.slots.push({ value: typeof initial === 'function' ? initial() : initial });
    const slot = frame.slots[index];
    return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
  },
  useEffect(callback, deps) {
    const frame = currentFrame();
    if (frame === undefined) return;
    const index = frame.index;
    frame.index += 1;
    if (frame.slots.length <= index) frame.slots.push({ effect: true, pending: true, callback, nextDeps: deps });
    const slot = frame.slots[index];
    slot.effect = true;
    slot.pending = true;
    slot.callback = callback;
    slot.nextDeps = deps;
  },
  useLayoutEffect() {},
  useMemo(compute) { return compute(); },
  useRef(initial) {
    const frame = currentFrame();
    if (frame === undefined) return { current: initial };
    const index = frame.index;
    frame.index += 1;
    if (frame.slots.length <= index) frame.slots.push({ current: initial });
    return frame.slots[index];
  },
};

let inputHandler;
const fakeUi = {
  Box: 'Box',
  Text: 'Text',
  ScrollBox: 'ScrollBox',
  useInput(handler) { inputHandler = handler; },
};

function textOf(node) {
  if (node === null || node === undefined || node === false || node === true) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (typeof node !== 'object') return '';
  return textOf(node.children);
}

function createEntry(overrides = {}) {
  const entry = {
    agent: { id: 'a' },
    question: { id: 'plan-review' },
    plan: '# Plan\n\nDo the thing.',
    state: 'pending',
    busy: false,
    operation: undefined,
    subscribe() { return () => {}; },
    ...overrides,
  };
  return entry;
}

function createController(entry, options = {}) {
  const calls = [];
  return {
    calls,
    getEntryForAgent(id) { return id === 'a' ? entry : undefined; },
    getActiveEntry() { return entry; },
    readSelection() { return { provider: 'deepseek', model: 'chat' }; },
    async approve() { calls.push('approve'); entry.state = 'settled'; return { ok: true }; },
    async dismiss() { calls.push('dismiss'); entry.state = 'settled'; return { ok: true }; },
    async delegate() { calls.push('delegate'); entry.state = 'settled'; return true; },
    async compact() {
      calls.push('compact');
      return options.compactResult ?? { ok: true, message: 'compacted' };
    },
    cancelCompact() { calls.push('cancelCompact'); },
    buildFreshPreview() {
      calls.push('buildFreshPreview');
      if (options.preview !== undefined) return options.preview;
      return {
        text: 'preview text',
        blocks: [{ id: 'intro', titleKey: 'preview.block.intro', included: true, chars: 10 }],
        instructionCount: 1,
        instructionChars: 10,
        totalChars: 10,
        approxTokens: 3,
        oversized: false,
        title: 'Session · Fresh',
      };
    },
    async executeFresh() {
      calls.push('executeFresh');
      if (options.freshResult !== undefined) {
        entry.state = 'settled';
        return options.freshResult;
      }
      return { ok: true, sessionId: 'b' };
    },
    selectModel() { calls.push('selectModel'); return { ok: true, selection: { provider: 'deepseek', model: 'chat' } }; },
    onSceneUnmount() { calls.push('unmount'); },
  };
}

function createChannel() {
  return {
    agentId: 'a',
    cwd: '/tmp/workspace',
    sessionTitle: 'Session',
    agentPreset: 'standard',
    async listModels() { return []; },
    async listProviders() { return []; },
    async listEfforts() { return { efforts: [], defaultEffort: undefined }; },
    async listPresets() { return []; },
  };
}

function renderScene(controller, entry) {
  const scene = createGreatPlanScene(controller);
  const mounted = mount(scene);
  const props = {
    React: fakeReact,
    ui: fakeUi,
    channel: createChannel(),
    close: () => { controller.calls.push('close'); },
  };
  let tree = mounted.render(props);
  return {
    get tree() { return tree; },
    rerender() { tree = mounted.render(props); return tree; },
    press(input, key) {
      inputHandler(input, key);
      tree = mounted.render(props);
      return tree;
    },
  };
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('the scene renders the plan, session, and root actions', () => {
  const entry = createEntry();
  const controller = createController(entry);
  const view = renderScene(controller, entry);
  const text = textOf(view.tree);
  assert.match(text, /Great Plan \/ 卓越计划/u);
  assert.match(text, /# Plan/u);
  assert.match(text, /Execute plan \/ 执行计划/u);
  assert.match(text, /Compact and execute \/ 压缩后执行/u);
  assert.match(text, /Start fresh and execute \/ 新会话执行/u);
  assert.match(text, /Use native review \/ 使用原生评审/u);
  assert.match(text, /Back to editing \/ 返回编辑/u);
});

test('Enter on Execute plan approves and closes; Esc dismisses and closes', async () => {
  const firstEntry = createEntry();
  const first = createController(firstEntry);
  const firstView = renderScene(first, firstEntry);
  firstView.press('', { return: true });
  await flush();
  assert.deepEqual(first.calls, ['approve', 'close']);

  const secondEntry = createEntry();
  const second = createController(secondEntry);
  const secondView = renderScene(second, secondEntry);
  secondView.press('', { escape: true });
  await flush();
  assert.deepEqual(second.calls, ['dismiss', 'close']);
});

test('the native-review row delegates without calling close', async () => {
  const entry = createEntry();
  const controller = createController(entry);
  const view = renderScene(controller, entry);
  for (let index = 0; index < 6; index += 1) view.press('', { downArrow: true });
  view.press('', { return: true });
  await flush();
  assert.deepEqual(controller.calls, ['delegate']);
});

test('a compaction failure keeps the scene open with retry and execute-anyway rows', async () => {
  const entry = createEntry();
  const controller = createController(entry, { compactResult: { ok: false, message: 'backend unavailable' } });
  const view = renderScene(controller, entry);
  view.press('', { downArrow: true });
  view.press('', { return: true });
  await flush();
  view.rerender();
  const text = textOf(view.tree);
  assert.match(text, /Compaction failed \/ 压缩失败/u);
  assert.match(text, /backend unavailable/u);
  assert.match(text, /Retry compaction \/ 重试压缩/u);
  assert.match(text, /Execute anyway \/ 仍然执行/u);
  assert.equal(controller.calls.includes('approve'), false);
});

test('the fresh view renders the preview rows and the preset warning', () => {
  const entry = createEntry();
  const controller = createController(entry);
  const view = renderScene(controller, entry);
  for (let index = 0; index < 2; index += 1) view.press('', { downArrow: true });
  view.press('', { return: true });
  view.rerender();
  const text = textOf(view.tree);
  assert.match(text, /Start fresh and execute \/ 新会话执行/u);
  assert.match(text, /Confirm fresh execution \/ 确认新会话执行/u);
  assert.match(text, /Agent preset \/ Agent 模式/u);
  assert.match(text, /native \/preset semantics/u);
});

test('the model and effort views render their headings and back navigation', () => {
  const entry = createEntry();
  const controller = createController(entry);
  const view = renderScene(controller, entry);
  for (let index = 0; index < 3; index += 1) view.press('', { downArrow: true });
  view.press('', { return: true });
  view.rerender();
  assert.match(textOf(view.tree), /Model \/ 模型/u);
  view.press('', { escape: true });
  view.press('', { downArrow: true });
  view.press('', { return: true });
  view.rerender();
  assert.match(textOf(view.tree), /Reasoning effort \/ 思考强度/u);
});

test('an incomplete instruction read keeps fresh confirm blocked and offers a retry row', async () => {
  const preview = {
    text: 'preview text',
    blocks: [{ id: 'instructions', titleKey: 'preview.block.instructions', included: true, chars: 10, count: 1 }],
    instructionCount: 1,
    instructionChars: 10,
    totalChars: 10,
    approxTokens: 3,
    oversized: false,
    title: 'Session · Fresh',
    instructionsComplete: false,
    instructionsReason: 'batch-limit',
    instructionRead: { texts: ['partial'], complete: false, reason: 'batch-limit' },
  };
  const entry = createEntry();
  const controller = createController(entry, { preview });
  const view = renderScene(controller, entry);
  for (let index = 0; index < 2; index += 1) view.press('', { downArrow: true });
  view.press('', { return: true });
  view.rerender();
  view.rerender();
  let text = textOf(view.tree);
  assert.match(text, /Could not confirm that all original user instructions/u);
  assert.match(text, /未能确认已完整读取本轮的原始用户指令/u);
  assert.match(text, /page batch limit/u);
  assert.match(text, /Retry reading \/ 重试读取/u);

  // Retry row rebuilds the preview from the controller.
  for (let index = 0; index < 4; index += 1) view.press('', { downArrow: true });
  view.press('', { return: true });
  await flush();
  assert.equal(controller.calls.filter((call) => call === 'buildFreshPreview').length >= 2, true);
  view.rerender();

  // Confirm stays blocked while the read is incomplete.
  view.press('', { downArrow: true });
  view.press('', { return: true });
  await flush();
  view.rerender();
  text = textOf(view.tree);
  assert.equal(controller.calls.includes('executeFresh'), false);
  assert.match(text, /not complete/u);
});

test('a failed fresh execution keeps its error visible after the review settles', async () => {
  const entry = createEntry();
  const controller = createController(entry, {
    freshResult: { ok: false, message: 'submit failed', newSessionId: 'b' },
  });
  const view = renderScene(controller, entry);
  for (let index = 0; index < 2; index += 1) view.press('', { downArrow: true });
  view.press('', { return: true });
  for (let index = 0; index < 4; index += 1) view.press('', { downArrow: true });
  view.press('', { return: true });
  await flush();
  view.rerender();
  const text = textOf(view.tree);
  assert.match(text, /submit failed/u);
  assert.match(text, /New session retained \/ 新会话已保留: b/u);
  view.press('', { escape: true });
  assert.equal(controller.calls.includes('close'), true);
});

test('a missing entry renders the no-review state and closes on Esc', () => {
  const controller = createController(undefined);
  controller.getEntryForAgent = () => undefined;
  controller.getActiveEntry = () => undefined;
  const view = renderScene(controller, undefined);
  assert.match(textOf(view.tree), /No pending plan review/u);
  view.press('', { escape: true });
  assert.deepEqual(controller.calls, ['close']);
});
