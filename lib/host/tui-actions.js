/**
 * Host-side state machine for the optional dsh-TUI plan-review scene.
 *
 * The scene is a presentation layer over the public `user-questions/request`
 * waterfall: Great Plan claims a plan-review request, shows its own screen, and
 * settles the original request with the native answer shape. It never reaches
 * into dsh-TUI's private QuestionStore and never fabricates a tool result.
 */

import {
  composeFreshTitle,
  describeFreshPrompt,
  messageOf,
  normalizePromptSwitches,
  readHostRuntimeFacts,
  readPlanModeInstructionsFromSession,
  readPromptSwitches as readPromptSwitchesFromConfig,
  readTuiIntegrationEnabled,
} from './fresh-prompt.js';

export const TUI_SCENE_ID = 'great-plan-execution';
export const TUI_SETTINGS_NS = 'great-plan';
export const TUI_SCENE_TITLE = 'Great Plan / 卓越计划';
export const FRESH_TITLE_SUFFIX = ' · Fresh / 全新';

/** Refusal text when carrying original instructions without a complete read. */
const INSTRUCTIONS_INCOMPLETE_MESSAGE = 'The plan-mode instructions have not been read completely. Continue reading or retry, or turn off carrying original instructions.';

const DEFAULT_IDLE_TIMEOUT_MS = 15000;

function plainCancelledError() {
  const error = new Error('The user dismissed the plan review to reply in their own words; plan mode remains active.');
  error.name = 'UserQuestionError';
  error.code = 'ASK_CANCELLED';
  return error;
}

async function defaultCreateCancelledError() {
  try {
    const { UserQuestionError } = await import('@deepseek-ai/dsh-user-questions');
    return new UserQuestionError(
      'The user dismissed the plan review to reply in their own words; plan mode remains active.',
      'ASK_CANCELLED',
    );
  } catch {
    return plainCancelledError();
  }
}

function abortError() {
  return new Error('The plan review was aborted.');
}

function normalizeSelection(selection) {
  if (selection === null || typeof selection !== 'object') return undefined;
  const provider = typeof selection.provider === 'string' ? selection.provider.trim() : '';
  const model = typeof selection.model === 'string' ? selection.model.trim() : '';
  if (provider === '' || model === '') return undefined;
  const effort = typeof selection.reasoningEffort === 'string' && selection.reasoningEffort.trim() !== ''
    ? selection.reasoningEffort.trim()
    : undefined;
  return effort === undefined ? { provider, model } : { provider, model, reasoningEffort: effort };
}

function waitForIdle(agent, signal, timeoutMs, setTimeoutFn, clearTimeoutFn) {
  if (typeof agent?.whenIdle !== 'function') return Promise.resolve();
  if (signal?.aborted === true) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    let done = false;
    let timer;
    const finish = (settle, value) => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeoutFn(timer);
      signal?.removeEventListener?.('abort', onAbort);
      settle(value);
    };
    const onAbort = () => finish(reject, abortError());
    timer = setTimeoutFn(
      () => finish(reject, new Error('Timed out waiting for the previous turn to stop.')),
      timeoutMs,
    );
    signal?.addEventListener?.('abort', onAbort, { once: true });
    Promise.resolve(agent.whenIdle()).then(
      () => finish(resolve, undefined),
      (error) => finish(reject, error),
    );
  });
}

/**
 * Create the TUI review controller.
 *
 * All dsh-TUI access is injected so the state machine is deterministic and
 * offline-testable. The integration module supplies the real scene service.
 */
export function createTuiReviewController(options = {}) {
  const {
    config,
    compactCommand,
    getAgents = () => undefined,
    openScene = () => false,
    closeScene = () => {},
    createCancelledError = defaultCreateCancelledError,
    readPromptSwitches = () => readPromptSwitchesFromConfig(config),
    readRuntimeFacts = () => readHostRuntimeFacts(),
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
  } = options;

  const entries = new Map();
  let activeEntry;
  let disposed = false;

  function enabled() {
    return !disposed && readTuiIntegrationEnabled(config);
  }

  function emit(entry) {
    for (const listener of [...entry.listeners]) {
      try {
        listener();
      } catch {
        // A scene listener must never break the review state machine.
      }
    }
  }

  function cleanupEntry(entry) {
    entry.request?.signal?.removeEventListener?.('abort', entry.onAbort);
    entries.delete(String(entry.agent.id));
    if (activeEntry === entry) activeEntry = undefined;
  }

  function settleResolve(entry, value) {
    if (entry.state === 'settled') return false;
    entry.state = 'settled';
    entry.settledKind = 'answer';
    cleanupEntry(entry);
    emit(entry);
    entry.resolve(value);
    return true;
  }

  function settleReject(entry, error) {
    if (entry.state === 'settled') return false;
    entry.state = 'settled';
    entry.settledKind = 'reject';
    cleanupEntry(entry);
    emit(entry);
    entry.reject(error);
    return true;
  }

  function discard(entry) {
    if (entry.state === 'settled') return;
    entry.state = 'settled';
    entry.settledKind = 'discarded';
    cleanupEntry(entry);
    emit(entry);
  }

  function createEntry(request, next) {
    const question = request.questions[0];
    const entry = {
      request,
      next,
      agent: request.agent,
      question,
      plan: question.detail,
      approveLabel: question.intent.approve,
      state: 'pending',
      settledKind: undefined,
      busy: false,
      operation: undefined,
      operationAbort: undefined,
      freshInternalAbort: false,
      error: undefined,
      compactFailure: undefined,
      freshPreview: undefined,
      listeners: new Set(),
      subscribe(listener) {
        if (typeof listener !== 'function') return () => {};
        entry.listeners.add(listener);
        return () => { entry.listeners.delete(listener); };
      },
      emit() {
        emit(entry);
      },
    };
    entry.promise = new Promise((resolve, reject) => {
      entry.resolve = resolve;
      entry.reject = reject;
    });
    entry.onAbort = () => {
      if (entry.state === 'settled') return;
      if (entry.freshInternalAbort) {
        settleReject(entry, abortError());
        return;
      }
      entry.operationAbort?.abort();
      settleReject(entry, abortError());
    };
    request.signal?.addEventListener?.('abort', entry.onAbort, { once: true });
    return entry;
  }

  function isPlanReviewRequest(request) {
    if (request === null || typeof request !== 'object') return false;
    const agent = request.agent;
    if (agent === null || typeof agent !== 'object' || typeof agent.id !== 'string' || agent.id === '') return false;
    if (!Array.isArray(request.questions) || request.questions.length !== 1) return false;
    const question = request.questions[0];
    if (question === null || typeof question !== 'object') return false;
    if (typeof question.id !== 'string' || question.id === '') return false;
    if (typeof question.detail !== 'string' || question.detail.trim() === '') return false;
    if (question.multiSelect === true) return false;
    const intent = question.intent;
    if (intent === null || typeof intent !== 'object' || intent.kind !== 'plan-review') return false;
    if (typeof intent.approve !== 'string' || intent.approve === '') return false;
    if (!Array.isArray(question.options)) return false;
    return question.options.some((option) => option !== null && typeof option === 'object' && option.label === intent.approve);
  }

  function canOperate(entry) {
    return entry !== undefined && entry !== null && entry.state === 'pending' && entry.busy !== true;
  }

  function handleRequest(request, next) {
    if (!enabled()) return next();
    if (typeof next !== 'function') return Promise.reject(new Error('The plan review cannot be delegated.'));
    if (!isPlanReviewRequest(request)) return next();
    if (activeEntry !== undefined) return next();
    if (entries.has(String(request.agent.id))) return next();
    if (request.signal?.aborted === true) return next();

    const entry = createEntry(request, next);
    entries.set(String(entry.agent.id), entry);
    activeEntry = entry;
    let opened = false;
    try {
      opened = openScene() === true;
    } catch {
      opened = false;
    }
    if (!opened) {
      discard(entry);
      return next();
    }
    return entry.promise;
  }

  function getEntryForAgent(agentId) {
    if (agentId === undefined || agentId === null) return undefined;
    const entry = entries.get(String(agentId));
    return entry?.state === 'pending' ? entry : undefined;
  }

  function getActiveEntry() {
    return activeEntry?.state === 'pending' ? activeEntry : undefined;
  }

  async function approve(entry) {
    if (!canOperate(entry)) return { ok: false, message: 'The plan review is no longer available.' };
    entry.busy = true;
    entry.operation = 'approve';
    entry.error = undefined;
    emit(entry);
    try {
      settleResolve(entry, {
        answers: [{ id: entry.question.id, selected: [entry.approveLabel] }],
      });
      return { ok: true };
    } finally {
      entry.busy = false;
      entry.operation = undefined;
      emit(entry);
    }
  }

  async function dismiss(entry) {
    if (!canOperate(entry)) return { ok: false, message: 'The plan review is no longer available.' };
    entry.busy = true;
    entry.operation = 'dismiss';
    entry.error = undefined;
    emit(entry);
    try {
      const error = await createCancelledError();
      settleReject(entry, error ?? plainCancelledError());
      return { ok: true };
    } catch (error) {
      entry.error = messageOf(error);
      return { ok: false, message: entry.error };
    } finally {
      entry.busy = false;
      entry.operation = undefined;
      emit(entry);
    }
  }

  async function delegate(entry) {
    if (entry === undefined || entry === null || entry.state === 'settled') return false;
    entry.state = 'settled';
    entry.settledKind = 'delegate';
    cleanupEntry(entry);
    emit(entry);
    try {
      closeScene();
    } catch {
      // The scene may already be gone; delegation still owns the request.
    }
    try {
      const answer = await entry.next();
      entry.resolve(answer);
    } catch (error) {
      entry.reject(error);
    }
    return true;
  }

  function selectModel(entry, selection) {
    if (!canOperate(entry)) return { ok: false, message: 'The plan review is no longer available.' };
    const normalized = normalizeSelection(selection);
    if (normalized === undefined) return { ok: false, message: 'The model selection is invalid.' };
    try {
      if (typeof entry.agent?.model?.select !== 'function') {
        return { ok: false, message: 'Model selection is unavailable in this session.' };
      }
      entry.agent.model.select(normalized);
      entry.error = undefined;
      emit(entry);
      return { ok: true, selection: normalized };
    } catch (error) {
      entry.error = messageOf(error);
      emit(entry);
      return { ok: false, message: entry.error };
    }
  }

  function readSelection(entry) {
    try {
      const current = entry?.agent?.model?.current?.();
      return normalizeSelection(current);
    } catch {
      return undefined;
    }
  }

  async function compact(entry) {
    if (!canOperate(entry)) return { ok: false, message: 'The plan review is no longer available.' };
    if (typeof compactCommand?.handler !== 'function') {
      return { ok: false, message: 'Compaction is unavailable in this composition.' };
    }
    entry.busy = true;
    entry.operation = 'compact';
    entry.compactFailure = undefined;
    entry.error = undefined;
    const controller = new AbortController();
    entry.operationAbort = controller;
    emit(entry);
    try {
      const result = await compactCommand.handler({
        agent: entry.agent,
        rawInput: '',
        signal: controller.signal,
      });
      if (entry.state === 'settled') return { ok: false, message: 'The plan review has ended.' };
      if (result?.kind === 'success') {
        settleResolve(entry, {
          answers: [{ id: entry.question.id, selected: [entry.approveLabel] }],
        });
        return { ok: true, message: typeof result.text === 'string' ? result.text : '' };
      }
      entry.compactFailure = typeof result?.text === 'string' && result.text !== ''
        ? result.text
        : 'Compaction failed.';
      return { ok: false, message: entry.compactFailure };
    } catch (error) {
      if (entry.state === 'settled') return { ok: false, message: 'The plan review has ended.' };
      entry.compactFailure = messageOf(error);
      return { ok: false, message: entry.compactFailure };
    } finally {
      if (entry.operationAbort === controller) entry.operationAbort = undefined;
      entry.busy = false;
      entry.operation = undefined;
      emit(entry);
    }
  }

  function cancelCompact(entry) {
    if (entry?.operation === 'compact') entry.operationAbort?.abort();
  }

  function buildFreshPreview(entry, options = {}) {
    if (entry === undefined || entry === null) throw new Error('The plan review is no longer available.');
    const switches = normalizePromptSwitches(() => options.switches ?? readPromptSwitches());
    let instructionRead;
    if (Array.isArray(options.instructions)) {
      instructionRead = {
        texts: options.instructions,
        found: options.instructions.length > 0,
        kind: 'boundary-confirmed',
        pagesLoaded: 0,
        complete: true,
        reason: 'boundary-confirmed',
      };
    } else if (switches.includeOriginalInstructions) {
      instructionRead = readPlanModeInstructionsFromSession(entry.agent?.session);
    } else {
      // Not requested this run: nothing to read and nothing to prove.
      instructionRead = {
        texts: [],
        found: false,
        kind: undefined,
        pagesLoaded: 0,
        complete: true,
        reason: 'excluded',
      };
    }
    const instructions = instructionRead.texts;
    const runtimeFacts = options.runtimeFacts ?? readRuntimeFacts();
    const presetId = options.presetId ?? options.channel?.agentPreset;
    const workspaceDirectory = options.workspaceDirectory ?? options.channel?.cwd;
    const preview = describeFreshPrompt({
      plan: entry.plan,
      presetId,
      instructions,
      workspaceDirectory,
      runtimeFacts,
      switches,
    });
    const title = composeFreshTitle(options.channel?.sessionTitle, options.titleSuffix ?? FRESH_TITLE_SUFFIX);
    const result = {
      ...preview,
      instructions,
      instructionRead,
      instructionsComplete: instructionRead.complete === true,
      instructionsReason: instructionRead.reason,
      switches,
      runtimeFacts,
      presetId,
      workspaceDirectory,
      title,
    };
    entry.freshPreview = result;
    return result;
  }

  async function executeFresh(entry, options = {}) {
    if (!canOperate(entry)) return { ok: false, message: 'The plan review is no longer available.' };
    const channel = options.channel;
    if (channel === null || typeof channel !== 'object') {
      return { ok: false, message: 'The TUI session channel is unavailable.' };
    }
    const oldAgent = entry.agent;
    const oldSessionId = String(oldAgent.id);
    if (String(channel.agentId) !== oldSessionId) {
      return { ok: false, message: 'The active TUI session changed; return to the reviewed session and try again.' };
    }
    if (typeof oldAgent.cancel !== 'function') {
      return { ok: false, message: 'The current session cannot be stopped safely.' };
    }
    let preview;
    try {
      preview = options.preview ?? buildFreshPreview(entry, options);
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
    const switchValue = options.switches ?? preview.switches;
    const effectiveSwitches = switchValue === undefined
      ? normalizePromptSwitches(readPromptSwitches)
      : normalizePromptSwitches(() => switchValue);
    if (effectiveSwitches.includeOriginalInstructions) {
      // Re-read at send time: a supplied preview never substitutes for a
      // complete read of the live snapshot, and the sent texts are this read's.
      const sendTimeRead = readPlanModeInstructionsFromSession(entry.agent?.session);
      if (sendTimeRead.complete !== true) {
        return { ok: false, message: INSTRUCTIONS_INCOMPLETE_MESSAGE };
      }
      try {
        preview = buildFreshPreview(entry, { ...options, switches: effectiveSwitches, instructions: sendTimeRead.texts });
      } catch (error) {
        return { ok: false, message: messageOf(error) };
      }
    }

    entry.busy = true;
    entry.operation = 'fresh';
    entry.error = undefined;
    const controller = new AbortController();
    entry.operationAbort = controller;
    const externalSignal = options.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal?.aborted === true) controller.abort();
    else externalSignal?.addEventListener?.('abort', onExternalAbort, { once: true });
    emit(entry);

    let newSessionId;
    try {
      if (controller.signal.aborted) throw abortError();
      entry.freshInternalAbort = true;
      try {
        await oldAgent.cancel({ kind: 'user' });
        await waitForIdle(oldAgent, controller.signal, idleTimeoutMs, setTimeoutFn, clearTimeoutFn);
      } finally {
        entry.freshInternalAbort = false;
      }
      if (controller.signal.aborted) throw abortError();

      const switched = await channel.newSession();
      if (switched !== true) throw new Error('The TUI refused to create a new session.');
      newSessionId = String(channel.agentId);
      if (newSessionId === oldSessionId) throw new Error('The TUI did not switch to the new session.');

      let newAgent = getAgents()?.get?.(newSessionId);
      if (newAgent === undefined || newAgent === null) {
        throw new Error('The new session is not available in the agent registry.');
      }
      if (preview.presetId !== undefined && channel.agentPreset !== preview.presetId) {
        const presetSwitched = await channel.switchPreset(preview.presetId);
        if (presetSwitched !== true) throw new Error(`The agent preset "${preview.presetId}" could not be applied.`);
        // A blank-session preset switch may recompose the agent in place.
        newAgent = getAgents()?.get?.(newSessionId) ?? newAgent;
      }
      if (options.selection !== undefined) {
        const selection = normalizeSelection(options.selection);
        if (selection === undefined) throw new Error('The model selection is invalid.');
        if (typeof newAgent.model?.select !== 'function') throw new Error('Model selection is unavailable in the new session.');
        newAgent.model.select(selection);
      }
      if (preview.title !== undefined && typeof channel.renameSession === 'function') {
        try {
          channel.renameSession(preview.title);
        } catch {
          // Renaming is best-effort, exactly like the Web flow.
        }
      }
      if (controller.signal.aborted) throw abortError();
      await channel.submit(preview.text);
      return { ok: true, sessionId: newSessionId, preview };
    } catch (error) {
      let cleanupError;
      if (newSessionId !== undefined && typeof channel.resumeTo === 'function') {
        try {
          const resumed = await channel.resumeTo(oldSessionId);
          if (resumed?.ok === false) cleanupError = `resume failed: ${resumed.reason ?? 'unknown'}`;
        } catch (resumeError) {
          cleanupError = messageOf(resumeError);
        }
      }
      const result = {
        ok: false,
        message: messageOf(error),
        ...(newSessionId === undefined ? {} : { newSessionId }),
        ...(cleanupError === undefined ? {} : { cleanupError }),
      };
      entry.error = result.message;
      return result;
    } finally {
      externalSignal?.removeEventListener?.('abort', onExternalAbort);
      if (entry.operationAbort === controller) entry.operationAbort = undefined;
      entry.busy = false;
      entry.operation = undefined;
      emit(entry);
    }
  }

  function onSceneUnmount(entry, channelAgentId) {
    if (entry === undefined || entry === null || entry.state === 'settled') return;
    if (entry.busy) {
      entry.operationAbort?.abort();
      if (entry.state === 'pending') settleReject(entry, plainCancelledError());
      return;
    }
    if (channelAgentId !== undefined && String(entry.agent.id) !== String(channelAgentId)) {
      void dismiss(entry);
      return;
    }
    void delegate(entry);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const entry of [...entries.values()]) {
      entry.operationAbort?.abort();
      settleReject(entry, plainCancelledError());
    }
    entries.clear();
    activeEntry = undefined;
    try {
      closeScene();
    } catch {
      // Teardown is best-effort.
    }
  }

  return {
    handleRequest,
    getEntryForAgent,
    getActiveEntry,
    approve,
    dismiss,
    delegate,
    selectModel,
    readSelection,
    compact,
    cancelCompact,
    buildFreshPreview,
    executeFresh,
    onSceneUnmount,
    dispose,
    isEnabled: enabled,
  };
}
