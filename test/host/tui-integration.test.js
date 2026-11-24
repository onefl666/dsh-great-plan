import assert from 'node:assert/strict';
import test from 'node:test';

import { createTuiSettingsSection, registerTuiIntegration } from '../../lib/host/tui-integration.js';

function volatile(value) {
  return { get: () => value };
}

function planRequest(signal) {
  return {
    agent: { id: 'session-a' },
    signal,
    questions: [{
      id: 'plan-review',
      question: 'Approve?',
      detail: '# Plan\n\nBody',
      options: [{ label: 'Approve' }, { label: 'Keep planning' }],
      intent: { kind: 'plan-review', approve: 'Approve' },
    }],
  };
}

function createHarness(options = {}) {
  const record = {
    injections: [],
    listeners: [],
    effects: [],
    warnings: [],
    scenes: [],
    settings: [],
    opened: 0,
    closed: 0,
    disposed: 0,
  };
  const scenes = {
    active: undefined,
    register(descriptor) {
      if (options.sceneRegisterThrows === true) throw new Error('duplicate scene');
      record.scenes.push(descriptor);
      return () => { record.disposed += 1; };
    },
    open(id) {
      record.opened += 1;
      scenes.active = { id };
      return options.openScene ?? true;
    },
    close() {
      record.closed += 1;
      scenes.active = undefined;
    },
  };
  const settings = {
    register(section) {
      if (options.settingsRegisterThrows === true) throw new Error('duplicate settings');
      record.settings.push(section);
      return () => { record.disposed += 1; };
    },
  };
  const services = {
    tuiScenes: options.noScenes === true ? undefined : scenes,
    tuiSettingsSections: options.noSettings === true ? undefined : settings,
    ...options.services,
  };
  const ctx = {
    get(name) { return services[name]; },
    inject(dependencies, callback) {
      record.injections.push([...dependencies]);
      if (dependencies.includes('tuiScenes') && services.tuiScenes !== undefined) {
        callback(createScope(services, record));
      }
      if (dependencies.includes('tuiSettingsSections') && services.tuiSettingsSections !== undefined) {
        callback(createScope(services, record));
      }
    },
  };
  return { ctx, record, scenes, settings };
}

function createScope(services, record) {
  return {
    tuiScenes: services.tuiScenes,
    tuiSettingsSections: services.tuiSettingsSections,
    on(name, listener, options) {
      record.listeners.push({ name, listener, options });
      return () => { record.listeners = record.listeners.filter((entry) => entry.listener !== listener); };
    },
    effect(run, label) {
      const cleanup = run();
      record.effects.push({ label, cleanup });
      return cleanup;
    },
    logger: {
      warn(...args) { record.warnings.push(args); },
    },
  };
}

test('the TUI settings section declares all five Config fields in both languages', () => {
  const section = createTuiSettingsSection();
  assert.equal(section.ns, 'great-plan');
  assert.equal(section.page.id, 'great-plan');
  assert.equal(section.page.descriptions.zh, '卓越计划');
  assert.deepEqual(
    section.fields.map((field) => field.path.join('.')),
    [
      'enableTuiIntegration',
      'injectBrainstormingPrompt',
      'injectUnlimitedBudgetPrompt',
      'includeOriginalUserInstructions',
      'includeMinimalRuntimeContext',
    ],
  );
  for (const field of section.fields) {
    assert.equal(field.kind, 'boolean');
    assert.equal(typeof field.label, 'string');
    assert.equal(typeof field.descriptions.zh, 'string');
    assert.equal(typeof field.hint, 'string');
    assert.equal(typeof field.hintDescriptions.zh, 'string');
  }
});

test('registerTuiIntegration registers the scene, prepended listener, and settings section', () => {
  const { ctx, record } = createHarness();
  registerTuiIntegration({
    ctx,
    config: { enableTuiIntegration: volatile(true) },
    compactCommand: { handler: async () => ({ kind: 'success', text: 'ok' }) },
  });

  assert.deepEqual(record.injections, [['tuiScenes'], ['tuiSettingsSections']]);
  assert.equal(record.scenes.length, 1);
  assert.equal(record.scenes[0].id, 'great-plan-execution');
  assert.equal(record.scenes[0].title, 'Great Plan / 卓越计划');
  assert.equal(typeof record.scenes[0].component, 'function');
  assert.equal(record.listeners.length, 1);
  assert.equal(record.listeners[0].name, 'user-questions/request');
  assert.deepEqual(record.listeners[0].options, { prepend: true });
  assert.equal(record.settings.length, 1);
  assert.equal(record.settings[0].ns, 'great-plan');
  assert.equal(record.effects.length, 2);

  for (const effect of record.effects) effect.cleanup();
  assert.equal(record.disposed, 2);
  assert.equal(record.listeners.length, 0);
});

test('missing TUI services leave the core plugin untouched', () => {
  const { ctx, record } = createHarness({ noScenes: true, noSettings: true });
  assert.doesNotThrow(() => registerTuiIntegration({
    ctx,
    config: { enableTuiIntegration: volatile(true) },
    compactCommand: { handler: async () => ({ kind: 'success', text: 'ok' }) },
  }));
  assert.deepEqual(record.injections, [['tuiScenes'], ['tuiSettingsSections']]);
  assert.equal(record.scenes.length, 0);
  assert.equal(record.listeners.length, 0);
  assert.equal(record.settings.length, 0);
});

test('a duplicate scene registration degrades to the native review instead of failing activation', () => {
  const { ctx, record } = createHarness({ sceneRegisterThrows: true });
  assert.doesNotThrow(() => registerTuiIntegration({
    ctx,
    config: { enableTuiIntegration: volatile(true) },
    compactCommand: { handler: async () => ({ kind: 'success', text: 'ok' }) },
  }));
  assert.equal(record.listeners.length, 0);
  assert.equal(record.warnings.length, 1);
  assert.equal(record.settings.length, 1);
});

test('a duplicate settings registration is contained', () => {
  const { ctx, record } = createHarness({ settingsRegisterThrows: true });
  assert.doesNotThrow(() => registerTuiIntegration({
    ctx,
    config: { enableTuiIntegration: volatile(true) },
    compactCommand: { handler: async () => ({ kind: 'success', text: 'ok' }) },
  }));
  assert.equal(record.scenes.length, 1);
  assert.equal(record.settings.length, 0);
  assert.equal(record.warnings.length, 1);
});

test('the registered listener delegates while disabled and claims while enabled', async () => {
  const disabled = createHarness();
  registerTuiIntegration({
    ctx: disabled.ctx,
    config: { enableTuiIntegration: volatile(false) },
    compactCommand: { handler: async () => ({ kind: 'success', text: 'ok' }) },
  });
  let nextCalls = 0;
  const answer = await disabled.record.listeners[0].listener(planRequest(), async () => {
    nextCalls += 1;
    return { answers: [] };
  });
  assert.deepEqual(answer, { answers: [] });
  assert.equal(nextCalls, 1);
  assert.equal(disabled.record.opened, 0);

  const enabled = createHarness();
  registerTuiIntegration({
    ctx: enabled.ctx,
    config: { enableTuiIntegration: volatile(true) },
    compactCommand: { handler: async () => ({ kind: 'success', text: 'ok' }) },
  });
  const abort = new AbortController();
  const promise = enabled.record.listeners[0].listener(planRequest(abort.signal), async () => {
    throw new Error('native answerer must not be called');
  });
  assert.equal(enabled.record.opened, 1);
  abort.abort();
  await assert.rejects(promise, /aborted/u);
});
