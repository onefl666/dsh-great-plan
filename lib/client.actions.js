window.__ModuleLoader__.load({
  id: '@onefl666/dsh-great-plan',
  chunk: 'client.actions.js',
  factory() {
    function messageOf(error) {
      return error instanceof Error ? error.message : String(error);
    }

    /**
     * Model-facing text is fixed English regardless of the UI locale; only the
     * dialog chrome is translated.
     */
    const FRESH_PROMPT_INTRO = 'Execute the approved plan below in this fresh session. Do not re-plan or repeat its investigation: reuse its evidence, and first verify anything it marks as unverified or assumed.';

    const UNLIMITED_BUDGET_REMINDER = 'Token budget: unlimited. Never cut investigation, tool calls, or needed questions to save tokens; keep the final summary concise.';

    const PLAN_MODE_INSTRUCTIONS_HEADING = 'User messages from plan mode, oldest first (context for the plan):';

    /** Model-facing note that always closes the Minimal runtime context. */
    const FRESH_SESSION_NOTE = 'Fresh session: the previous conversation is not included.';

    /**
     * Exact model-facing text native plan mode appends after an approved review.
     *
     * A fresh session has no `exit_plan_mode` tool result, so the plugin appends
     * the same canonical handoff to its first message. Keep it byte-identical.
     */
    const PLAN_APPROVED_HANDOFF = 'Plan approved — plan mode exited; carry out the plan starting with your next step.';

    /** Fixed wrapper tags keep the model-facing prompt parseable. */
    const PLAN_MODE_INSTRUCTIONS_TAG = 'plan-mode-user-instructions';
    const FRESH_SESSION_CONTEXT_TAG = 'fresh-session-context';
    const INSTRUCTIONS_SEPARATOR = '\n\n---\n\n';
    const PLAN_MODE_LOAD_PAGES = 8;

    /** First-message size above which the clear-view preview warns the user. */
    const FRESH_PROMPT_WARN_CHARS = 32000;

    /** The plan summary shown in the execution dialog is capped at this many characters. */
    const PLAN_PREVIEW_MAX_CHARS = 240;

    const COMPACT_COMMAND = '/great-plan-compact';
    const COMPACT_UNAVAILABLE_MESSAGE = 'The /great-plan-compact command is not available.';

    /**
     * Host command failure text mapped to the Client locale keys.
     *
     * The keys are the Host's exact user-visible static messages (see
     * `lib/host/plan-compaction.js` exports `USAGE`, `FAILURES`, and `MESSAGES`)
     * plus the Client-side unavailable message. A cross-side test keeps both
     * halves in sync; dynamic Host messages intentionally fall back to raw
     * English.
     */
    const COMPACT_MESSAGE_KEYS = {
      'Usage: /great-plan-compact (no arguments)': 'compact.error.usage',
      'Compaction is unavailable because another compaction is running.': 'compact.error.busy',
      'The history selected for compaction changed during the attempt.': 'compact.error.changed',
      'Compaction could not produce a useful summary.': 'compact.error.summary',
      'Compaction did not finish cleanly.': 'compact.error.commit',
      'Compaction finished, but the session could not be saved.': 'compact.error.persistence',
      'Compaction was cancelled.': 'compact.error.cancelled',
      'Plan state is unavailable in this composition.': 'compact.error.planStateUnavailable',
      'Plan mode is not active; nothing to compact.': 'compact.error.planInactive',
      'Compaction is unavailable because no compaction backend is composed.': 'compact.error.backendUnavailable',
      'There is no pending plan review to compact.': 'compact.error.noReview',
      'No compactable history exists before the pending plan.': 'compact.error.empty',
      'The /great-plan-compact command is not available.': 'compact.error.unavailable',
    };

    /** English fallback messages for action failures; the Client localizes them. */
    const ACTION_ERROR_MESSAGES = {
      emptyPlan: 'The reviewed plan is empty.',
      reviewGone: 'The plan review has ended.',
      instructionsIncomplete: 'The plan-mode instructions have not been read completely. Continue reading or retry, or turn off carrying original instructions.',
      createSessionFailed: 'Creating the new session failed: {message}',
      modelApplyFailed: 'Applying the model selection failed: {message}',
      startSessionFailed: 'Starting execution in the new session failed: {message}',
      openSessionFailed: 'The new session was created but could not be opened: {message}',
      dismissFailed: 'Could not return to editing; please try again: {message}',
      cleanupFailed: 'The unused new session could not be cleaned up: {message}',
    };

    /** Stable action failure codes; each one has a `t('error.<code>')` locale key. */
    const ACTION_ERROR_CODES = Object.keys(ACTION_ERROR_MESSAGES);

    const INTL_FORMATTERS = new Map();

    /**
     * Complete instruction reads, keyed by event-source identity. The value is
     * a map keyed by session + review/request; each entry stores the snapshot
     * signature it was computed from. Only complete results are cached.
     */
    const INSTRUCTION_CACHE = new WeakMap();

    /**
     * At most one in-flight older-page load per event source. Concurrent
     * consumers join the same promise; a consumer aborting never cancels it.
     */
    const INSTRUCTION_LOADS = new WeakMap();

    function formatTemplate(template, params) {
      if (params === null || typeof params !== 'object') return template;
      return Object.entries(params).reduce(
        (text, [name, value]) => text.replaceAll(`{${name}}`, () => String(value)),
        template,
      );
    }

    function formatRpcFailure(failure) {
      try {
        const candidate = failure !== null && typeof failure === 'object' ? failure : {};
        const detail = candidate.message === undefined
          && candidate.code === undefined
          && candidate.error !== null
          && typeof candidate.error === 'object'
          ? candidate.error
          : candidate;
        const message = typeof detail.message === 'string' && detail.message !== '' ? detail.message : '';
        const code = typeof detail.code === 'string' && detail.code !== '' ? detail.code : '';
        if (message !== '') return code === '' ? message : `${message} (${code})`;
        return code === '' ? 'unknown error' : `unknown error (${code})`;
      } catch {
        return 'unknown error';
      }
    }

    /**
     * One user-facing action failure.
     *
     * The Client localizes it through `describeActionError`; `.message` keeps an
     * English fallback for logs and for callers without a translator.
     */
    class ActionError extends Error {
      constructor(code, params = {}) {
        const normalizedCode = typeof code === 'string' ? code : String(code);
        const template = ACTION_ERROR_MESSAGES[normalizedCode];
        super(template === undefined ? normalizedCode : formatTemplate(template, params));
        this.name = 'ActionError';
        this.code = normalizedCode;
        this.params = params !== null && typeof params === 'object' ? params : {};
      }
    }

    /** Read one error code without letting a hostile getter escape. */
    function readErrorCode(error) {
      try {
        if (error === null || typeof error !== 'object') return undefined;
        const code = error.code;
        return typeof code === 'string' ? code : undefined;
      } catch {
        return undefined;
      }
    }

    /**
     * The session the Host published before a workspace attach failed.
     *
     * `sessions.create` publishes the new Session as an Ungrouped placeholder
     * before it attaches the requested workspace, so a
     * `session/workspace-attach-failed` failure leaves that Session visible in
     * the sidebar. The structured `SessionCreateError` carries its id; other
     * creation failures mean no usable Session exists.
     */
    function publishedSessionIdOf(error) {
      try {
        if (error === null || typeof error !== 'object') return undefined;
        if (error.name !== 'SessionCreateError') return undefined;
        const rpcError = error.rpcError;
        if (rpcError === null || typeof rpcError !== 'object') return undefined;
        if (rpcError.code !== 'session/workspace-attach-failed') return undefined;
        const sessionId = rpcError.details?.sessionId;
        return typeof sessionId === 'string' && sessionId !== '' ? sessionId : undefined;
      } catch {
        return undefined;
      }
    }

    /**
     * Localize a known action failure, or return undefined so the caller can use
     * its own contextual fallback. Never throws.
     */
    function describeActionError(t, error) {
      try {
        const code = readErrorCode(error);
        if (code === undefined || !ACTION_ERROR_CODES.includes(code)) return undefined;
        let extras = {};
        try {
          if (error.params !== null && typeof error.params === 'object') extras = error.params;
        } catch {
          extras = {};
        }
        const params = { message: messageOf(error), ...extras };
        if (typeof t === 'function') {
          try {
            const localized = t(`error.${code}`, params);
            if (typeof localized === 'string' && localized !== '') return localized;
          } catch {
            // Fall through to the English fallback.
          }
        }
        return messageOf(error);
      } catch {
        try {
          return messageOf(error);
        } catch {
          return undefined;
        }
      }
    }

    /**
     * Normalize the fresh-session switch reader.
     *
     * The public shape is `{ unlimitedBudget, includeOriginalInstructions,
     * includeMinimalContext }`. A plain boolean remains accepted for callers
     * that only know the legacy budget switch; every missing or unreadable
     * value falls back to on.
     */
    function normalizePromptSwitches(read) {
      try {
        const value = typeof read === 'function' ? read() : undefined;
        if (typeof value === 'boolean') {
          return { unlimitedBudget: value, includeOriginalInstructions: true, includeMinimalContext: true };
        }
        if (value !== null && typeof value === 'object') {
          return {
            unlimitedBudget: value.unlimitedBudget !== false,
            includeOriginalInstructions: value.includeOriginalInstructions !== false,
            includeMinimalContext: value.includeMinimalContext !== false,
          };
        }
      } catch {
        // Fall through to the defaults.
      }
      return { unlimitedBudget: true, includeOriginalInstructions: true, includeMinimalContext: true };
    }

    function textOf(content) {
      if (typeof content === 'string') return content;
      if (!Array.isArray(content)) return '';
      return content
        .filter((block) => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('\n');
    }

    function isUserMessage(event) {
      if (event === null || typeof event !== 'object' || event.type !== 'user/message') return false;
      const kind = event.data?.source?.kind;
      return kind === undefined || kind === 'user';
    }

    /**
     * Locate the start of the current plan-mode episode in one event window.
     *
     * Native plan mode commits a selection at the next accepted in-step, so the
     * initiating user message can be logged BEFORE the `plan/mode` state event.
     * The fold therefore remembers the `/plan` selection (`command/run`) as the
     * episode start and keeps it when the state event commits; it never resets
     * the start on a repeated `plan/mode` true or a repeated no-op `/plan`.
     * `/plan off` cancels an uncommitted entry and ends a committed episode, so
     * a later entry starts a new episode. A state event without a visible
     * command (plan mode entered elsewhere) starts the episode at the event.
     */
    function findPlanModeStart(entries) {
      let active = false;
      let start;
      let pendingStart;
      for (let index = 0; index < entries.length; index += 1) {
        const event = entries[index]?.event;
        if (event?.type === 'plan/mode') {
          if (event.data?.active === true) {
            if (!active) {
              active = true;
              start = pendingStart === undefined
                ? { index, kind: 'plan-mode' }
                : { index: pendingStart.index, kind: 'plan-mode' };
              pendingStart = undefined;
            }
            // A repeated active flag is a no-op and never moves the start.
          } else {
            active = false;
            start = undefined;
            pendingStart = undefined;
          }
        } else if (event?.type === 'command/run' && event.data?.name === 'plan') {
          const args = typeof event.data.args === 'string' ? event.data.args : '';
          if (args.trim() === 'off') {
            // An exit only becomes durable at the next `plan/mode` false event;
            // while the episode is still inactive it cancels an uncommitted entry.
            if (!active) pendingStart = undefined;
          } else if (event.data.args !== undefined && !active && pendingStart === undefined) {
            // Repeated selection of an already-pending entry is a no-op.
            pendingStart = { index, kind: 'plan-command', args: event.data.args };
          }
        }
      }
      return start ?? pendingStart;
    }

    function findTurnStart(entries) {
      let turnStart;
      for (let index = 0; index < entries.length; index += 1) {
        if (entries[index]?.event?.type === 'turn/start') turnStart = { index, kind: 'turn-start' };
      }
      return turnStart;
    }

    /**
     * Collect every real user text after the plan-mode marker, in order.
     *
     * Injected user-role messages (`runtime-context`, `agent-instructions`,
     * `time-context`, `skill-catalog`, and so on) are excluded. Without a
     * marker only the latest real user text is returned, which avoids carrying
     * unrelated older tasks into the fresh session.
     */
    function collectPlanModeInstructions(entries, start) {
      const from = start === undefined ? -1 : start.index;
      const texts = [];
      for (let index = from + 1; index < entries.length; index += 1) {
        const event = entries[index]?.event;
        if (!isUserMessage(event)) continue;
        const text = textOf(event.data?.content);
        if (text.trim() !== '') texts.push(text);
      }
      if (texts.length > 0) return start === undefined ? [texts[texts.length - 1]] : texts;
      return [];
    }

    /** Collect every real user text in the window (session-start and partial reads). */
    function collectAllUserTexts(entries) {
      const texts = [];
      for (let index = 0; index < entries.length; index += 1) {
        const event = entries[index]?.event;
        if (!isUserMessage(event)) continue;
        const text = textOf(event.data?.content);
        if (text.trim() !== '') texts.push(text);
      }
      return texts;
    }

    function normalizeInstructionTexts(instructions) {
      if (!Array.isArray(instructions)) return [];
      return instructions
        .filter((text) => typeof text === 'string' && text.trim() !== '');
    }

    function buildInstructionBlock(texts) {
      if (texts.length === 0) return '';
      return `${PLAN_MODE_INSTRUCTIONS_HEADING}\n\n<${PLAN_MODE_INSTRUCTIONS_TAG}>\n${texts.join(INSTRUCTIONS_SEPARATOR)}\n</${PLAN_MODE_INSTRUCTIONS_TAG}>\n\n`;
    }

    /** Return the entries array of a session event window safely. */
    function snapshotEntriesOf(window) {
      const entries = window?.entries;
      return Array.isArray(entries) ? entries : [];
    }

    /**
     * A cheap change detector for one event window. The signature covers both
     * ends of the loaded window and the pagination flag, so a cached complete
     * result can be reused without folding the entries again.
     */
    function snapshotSignatureOf(window) {
      // The Client window publishes an exact change counter; use it when
      // present so appends, prepends, and replaces all invalidate the cache.
      if (typeof window?.revision === 'number') return 'revision:' + String(window.revision);
      const entries = snapshotEntriesOf(window);
      const first = entries.length === 0 ? '' : (entries[0]?.event?.seq ?? entries[0]?.event?.type ?? '');
      const last = entries.length === 0
        ? ''
        : (entries[entries.length - 1]?.event?.seq ?? entries[entries.length - 1]?.event?.type ?? '');
      return String(entries.length) + '|' + String(first) + '|' + String(last) + '|' + (window?.hasMore === true ? '1' : '0');
    }

    /** The oldest record's sequence decides whether the window reaches session start. */
    function firstEntrySeqOf(window) {
      const first = snapshotEntriesOf(window)[0]?.event;
      if (first === undefined) return 1;
      return typeof first.seq === 'number' ? first.seq : undefined;
    }

    function instructionCacheKeyOf(sessionId, options) {
      const reviewKey = options?.reviewKey ?? options?.requestKey ?? '';
      return String(sessionId) + '|' + String(reviewKey);
    }

    function cachedInstructionResultOf(source, cacheKey, signature) {
      const map = INSTRUCTION_CACHE.get(source);
      if (map === undefined) return undefined;
      const entry = map.get(cacheKey);
      if (entry === undefined || entry.signature !== signature) return undefined;
      return entry.result;
    }

    function cacheInstructionResult(source, cacheKey, signature, result) {
      let map = INSTRUCTION_CACHE.get(source);
      if (map === undefined) {
        map = new Map();
        INSTRUCTION_CACHE.set(source, map);
      }
      map.set(cacheKey, { signature, result });
    }

    /**
     * Load one older page, sharing at most one in-flight load per event source.
     *
     * Three concurrent consumers therefore issue one load, not three. The shared
     * promise is owned by the source, so one consumer aborting never cancels a
     * load another consumer is waiting on.
     */
    function sharedLoadOlder(source, session) {
      const existing = INSTRUCTION_LOADS.get(source);
      if (existing !== undefined) return existing;
      let promise;
      try {
        // Start the page load in the same turn so a concurrent consumer cannot
        // slip between the check above and the in-flight registration below.
        promise = Promise.resolve(session.loadOlder());
      } catch (error) {
        promise = Promise.reject(error);
      }
      INSTRUCTION_LOADS.set(source, promise);
      const clear = () => {
        if (INSTRUCTION_LOADS.get(source) === promise) INSTRUCTION_LOADS.delete(source);
      };
      promise.then(clear, clear);
      return promise;
    }

    /** Build one instruction-read result with the documented field set. */
    function instructionResultOf({ entries, start, pagesLoaded, complete, reason }) {
      const texts = start === undefined
        ? collectAllUserTexts(entries)
        : collectPlanModeInstructions(entries, start);
      return {
        texts,
        found: texts.length > 0,
        kind: start?.kind,
        pagesLoaded,
        complete,
        reason,
      };
    }

    /**
     * Read the current plan-mode user texts from the old session's event window.
     *
     * One call is one explicit page batch (8 pages by default): a batch limit is
     * reported as an incomplete batch-limit result and the dialog offers
     * Continue, which runs another batch. Only `hasMore === false` proves the
     * history is exhausted. A successful page that does not change the snapshot
     * stops immediately as stalled. Complete results are cached per event
     * source + session + review/request + snapshot signature; a cache hit folds
     * nothing and loads nothing. This function never throws.
     *
     * @returns {Promise<{
     *   texts: string[],
     *   found: boolean,
     *   kind: string|undefined,
     *   pagesLoaded: number,
     *   complete: boolean,
     *   reason: 'boundary-confirmed'|'session-start'|'ambiguous'|'batch-limit'|'read-failed'|'source-unavailable'|'stalled'|'cancelled',
     * }>}
     */
    async function readPlanModeInstructions(ctx, sessionId, options = {}) {
      const maxPages = Number.isInteger(options?.maxPages) && options.maxPages >= 0
        ? options.maxPages
        : PLAN_MODE_LOAD_PAGES;
      const signal = options?.signal;
      const cacheKey = instructionCacheKeyOf(sessionId, options);
      let pagesLoaded = 0;
      try {
        const binding = ctx?.sessions?.binding?.(sessionId);
        const source = binding?.eventSource;
        if (source === undefined || source === null || typeof source.getSnapshot !== 'function') {
          return {
            texts: [],
            found: false,
            kind: undefined,
            pagesLoaded: 0,
            complete: false,
            reason: 'source-unavailable',
          };
        }
        let window;
        try {
          window = source.getSnapshot();
        } catch {
          return {
            texts: [],
            found: false,
            kind: undefined,
            pagesLoaded: 0,
            complete: false,
            reason: 'read-failed',
          };
        }
        const initialSignature = snapshotSignatureOf(window);
        const cached = cachedInstructionResultOf(source, cacheKey, initialSignature);
        if (cached !== undefined) return cached;

        let entries = snapshotEntriesOf(window);
        let start = findPlanModeStart(entries);
        let failure;
        while (start === undefined && window?.hasMore === true && pagesLoaded < maxPages) {
          if (signal?.aborted === true) break;
          const loadOlder = binding?.session?.loadOlder;
          if (typeof loadOlder !== 'function') {
            failure = 'source-unavailable';
            break;
          }
          const before = snapshotSignatureOf(window);
          try {
            await sharedLoadOlder(source, binding.session);
          } catch {
            failure = 'read-failed';
            break;
          }
          pagesLoaded += 1;
          let next;
          try {
            next = source.getSnapshot();
          } catch {
            failure = 'read-failed';
            break;
          }
          if (snapshotSignatureOf(next) === before) {
            // A successful page that changes nothing can never confirm the start.
            failure = 'stalled';
            break;
          }
          window = next;
          entries = snapshotEntriesOf(window);
          start = findPlanModeStart(entries);
        }

        let result;
        if (signal?.aborted === true) {
          result = instructionResultOf({ entries, start, pagesLoaded, complete: false, reason: 'cancelled' });
        } else if (failure !== undefined) {
          result = instructionResultOf({ entries, start, pagesLoaded, complete: false, reason: failure });
        } else if (start !== undefined) {
          result = instructionResultOf({ entries, start, pagesLoaded, complete: true, reason: 'boundary-confirmed' });
        } else if (window?.hasMore === true) {
          result = instructionResultOf({ entries, start, pagesLoaded, complete: false, reason: 'batch-limit' });
        } else {
          // No committed transition and no /plan command: plan mode has been
          // active since the log start. If the window reaches the session start
          // every user text belongs to the episode; a repaired/truncated log
          // (oldest record after the session start) cannot prove that.
          const firstSeq = firstEntrySeqOf(window);
          if (firstSeq === undefined || firstSeq <= 1) {
            const sessionStart = { index: -1, kind: 'session-start' };
            result = instructionResultOf({ entries, start: sessionStart, pagesLoaded, complete: true, reason: 'session-start' });
          } else {
            result = instructionResultOf({ entries, start, pagesLoaded, complete: false, reason: 'ambiguous' });
          }
        }

        if (result.complete === true) {
          cacheInstructionResult(source, cacheKey, snapshotSignatureOf(window), result);
        }
        return result;
      } catch {
        return {
          texts: [],
          found: false,
          kind: undefined,
          pagesLoaded,
          complete: false,
          reason: 'read-failed',
        };
      }
    }

    /** Drop the cached instruction reads of one session + review/request. */
    function clearInstructionCacheFor(ctx, sessionId, options = {}) {
      try {
        const source = ctx?.sessions?.binding?.(sessionId)?.eventSource;
        if (source === undefined || source === null) return;
        const map = INSTRUCTION_CACHE.get(source);
        if (map === undefined) return;
        map.delete(instructionCacheKeyOf(sessionId, options));
      } catch {
        // Clearing is best-effort; a missing binding leaves nothing stale to show.
      }
    }

    /** Read the browser's platform description without throwing. */
    function readSystemName(nav) {
      if (nav === undefined || nav === null) return undefined;
      const modern = typeof nav.userAgentData?.platform === 'string' ? nav.userAgentData.platform.trim() : '';
      const legacy = typeof nav.platform === 'string' ? nav.platform.trim() : '';
      if (modern !== '' && legacy !== '' && modern !== legacy) return `${modern} (${legacy})`;
      if (modern !== '') return modern;
      if (legacy !== '') return legacy;
      if (typeof nav.userAgent === 'string' && nav.userAgent.trim() !== '') return nav.userAgent.trim();
      return undefined;
    }

    function resolveTimeZone() {
      try {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return typeof zone === 'string' && zone !== '' ? zone : 'UTC';
      } catch {
        return 'UTC';
      }
    }

    /** Return a cached formatter for one zone and kind; constructing may throw for invalid zones. */
    function formatterOf(kind, zone) {
      const key = `${kind}|${zone}`;
      const cached = INTL_FORMATTERS.get(key);
      if (cached !== undefined) return cached;
      const formatter = kind === 'offset'
        ? new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
        : new Intl.DateTimeFormat('en-CA', {
          timeZone: zone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hourCycle: 'h23',
        });
      INTL_FORMATTERS.set(key, formatter);
      return formatter;
    }

    function offsetMinutesOf(zone, date) {
      try {
        const name = formatterOf('offset', zone)
          .formatToParts(date)
          .find((part) => part.type === 'timeZoneName')?.value;
        const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(name ?? '');
        if (match === null || match[1] === undefined) return 0;
        const minutes = Number(match[2]) * 60 + Number(match[3] ?? '0');
        return match[1] === '-' ? -minutes : minutes;
      } catch {
        return 0;
      }
    }

    /** Format one instant as `YYYY-MM-DDTHH:mm:ss±HH:MM[Zone]`. */
    function formatTimestamp(date, zone = resolveTimeZone()) {
      try {
        const formatter = formatterOf('datetime', zone);
        const parts = {};
        for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
        const offset = offsetMinutesOf(zone, date);
        const sign = offset >= 0 ? '+' : '-';
        const absolute = Math.abs(offset);
        const pad = (value) => String(value).padStart(2, '0');
        return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}[${zone}]`;
      } catch {
        return date.toISOString();
      }
    }

    function readRuntimeFacts(options = {}) {
      try {
        const nav = options.nav === undefined ? globalThis.navigator : options.nav;
        const now = options.now === undefined ? new Date() : options.now;
        const zone = options.timeZone === undefined ? resolveTimeZone() : options.timeZone;
        return { system: readSystemName(nav), time: formatTimestamp(now, zone) };
      } catch {
        return { system: undefined, time: undefined };
      }
    }

    function buildMinimalRuntimeContext({ workspaceDirectory, system, time } = {}) {
      const lines = [];
      const directory = typeof workspaceDirectory === 'string' ? workspaceDirectory.trim() : '';
      if (directory !== '') lines.push(`Workspace: ${directory}`);
      const systemText = typeof system === 'string' ? system.trim() : '';
      if (systemText !== '') lines.push(`Platform: ${systemText}`);
      const timeText = typeof time === 'string' ? time.trim() : '';
      if (timeText !== '') lines.push(`Time: ${timeText}`);
      lines.push(FRESH_SESSION_NOTE);
      return `<${FRESH_SESSION_CONTEXT_TAG}>\n${lines.join('\n')}\n</${FRESH_SESSION_CONTEXT_TAG}>`;
    }

    /**
     * Resolve every part of the fresh-session first message from the switches.
     *
     * The single funnel shared by `composeFreshPrompt` and `describeFreshPrompt`,
     * so the preview text and the sent text cannot drift apart.
     */
    function resolveFreshPromptParts({
      plan,
      presetId,
      instructions,
      workspaceDirectory,
      runtimeFacts,
      switches,
    } = {}) {
      const planBody = typeof plan === 'string' ? plan : '';
      if (planBody.trim() === '') throw new ActionError('emptyPlan');
      const values = switches === null || typeof switches !== 'object' ? {} : switches;
      const includeBudget = values.unlimitedBudget !== false;
      const includeInstructions = values.includeOriginalInstructions !== false;
      const includeMinimalContext = values.includeMinimalContext !== false && presetId === 'minimal';
      const intro = FRESH_PROMPT_INTRO;
      const budget = includeBudget ? `${UNLIMITED_BUDGET_REMINDER}\n\n` : '';
      const runtimeContext = includeMinimalContext
        ? `${buildMinimalRuntimeContext({
          workspaceDirectory,
          system: runtimeFacts?.system,
          time: runtimeFacts?.time,
        })}\n\n`
        : '';
      const instructionTexts = normalizeInstructionTexts(instructions);
      return {
        intro,
        budget,
        runtimeContext,
        planBody,
        instructionTexts,
        carriedInstructions: includeInstructions ? instructionTexts : [],
      };
    }

    /** Assemble the six first-message blocks; the only place the text is built. */
    function assembleFreshPrompt({
      intro,
      budget,
      runtimeContext,
      carriedInstructions,
      planBody,
    }) {
      const instructionBlock = buildInstructionBlock(carriedInstructions);
      const planBlock = `<approved-plan>\n${planBody}\n</approved-plan>`;
      const handoffBlock = `\n\n${PLAN_APPROVED_HANDOFF}`;
      return {
        text: `${intro}\n\n${budget}${runtimeContext}${instructionBlock}${planBlock}${handoffBlock}`,
        instructionBlock,
        planBlock,
        handoffBlock,
      };
    }

    function composeFreshPrompt(args = {}) {
      return assembleFreshPrompt(resolveFreshPromptParts(args)).text;
    }

    /**
     * Describe the fresh-session first message for the clear-view preview.
     *
     * `text` is byte-identical to `composeFreshPrompt` for the same inputs; the
     * six blocks always appear in send order and their `chars` are the exact
     * contributions to `text`, so they always sum to `totalChars`.
     */
    function describeFreshPrompt(args = {}) {
      const parts = resolveFreshPromptParts(args);
      const { text, instructionBlock, planBlock, handoffBlock } = assembleFreshPrompt(parts);
      const carried = parts.carriedInstructions;
      const instructionChars = parts.instructionTexts.reduce((total, item) => total + item.length, 0);
      const blocks = [
        {
          id: 'intro',
          titleKey: 'preview.block.intro',
          included: true,
          chars: `${parts.intro}\n\n`.length,
        },
        {
          id: 'budget',
          titleKey: 'preview.block.budget',
          included: parts.budget !== '',
          chars: parts.budget.length,
        },
        {
          id: 'runtime',
          titleKey: 'preview.block.runtime',
          included: parts.runtimeContext !== '',
          chars: parts.runtimeContext.length,
        },
        {
          id: 'instructions',
          titleKey: 'preview.block.instructions',
          included: carried.length > 0,
          chars: instructionBlock.length,
          count: carried.length,
        },
        {
          id: 'plan',
          titleKey: 'preview.block.plan',
          included: true,
          chars: planBlock.length,
        },
        {
          id: 'approved',
          titleKey: 'preview.block.approved',
          included: true,
          chars: handoffBlock.length,
        },
      ];
      const totalChars = text.length;
      return {
        text,
        blocks,
        instructionCount: parts.instructionTexts.length,
        instructionChars,
        totalChars,
        approxTokens: Math.ceil(totalChars / 3.5),
        oversized: totalChars > FRESH_PROMPT_WARN_CHARS,
      };
    }

    function stripInlineMarkup(text) {
      return text
        .replace(/`+/g, '')
        .replace(/\*\*/g, '')
        .replace(/__/g, '')
        .replace(/[*_]/g, '');
    }

    function collapseWhitespace(text) {
      return text.replace(/\s+/g, ' ').trim();
    }

    function isHeadingLine(line) {
      return /^\s{0,3}#{1,6}\s+\S/.test(line);
    }

    /**
     * Build a short plain-text summary of the reviewed plan.
     *
     * The summary is the first heading (without its `#`s) followed by the first
     * paragraph, with inline markdown removed and whitespace collapsed. It is
     * capped for the dialog; the full `plan` string is never modified or
     * truncated anywhere else. `chars` is always the full plan length so the
     * clear-view preview can show accurate totals.
     */
    function planPreviewText(plan) {
      if (typeof plan !== 'string') return { preview: '', chars: 0 };
      const chars = plan.length;
      if (plan.trim() === '') return { preview: '', chars };
      const lines = plan.split(/\r?\n/);
      let headingIndex = -1;
      let firstContentIndex = -1;
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index].trim() === '') continue;
        firstContentIndex = index;
        if (isHeadingLine(lines[index])) headingIndex = index;
        break;
      }

      let headingText = '';
      let paragraphStart = firstContentIndex;
      if (headingIndex !== -1) {
        headingText = collapseWhitespace(stripInlineMarkup(lines[headingIndex].replace(/^\s{0,3}#{1,6}\s*/, '')));
        paragraphStart = headingIndex + 1;
      }
      while (paragraphStart < lines.length && lines[paragraphStart].trim() === '') paragraphStart += 1;
      const paragraphLines = [];
      for (let index = paragraphStart; index < lines.length; index += 1) {
        const line = lines[index];
        if (line.trim() === '' || isHeadingLine(line)) break;
        paragraphLines.push(collapseWhitespace(stripInlineMarkup(line)));
      }
      const paragraphText = collapseWhitespace(paragraphLines.join(' '));

      const previewParts = [];
      if (headingText !== '') previewParts.push(headingText);
      if (paragraphText !== '') previewParts.push(paragraphText);
      let preview = previewParts.join('\n');
      if (preview.length > PLAN_PREVIEW_MAX_CHARS) {
        preview = `${preview.slice(0, PLAN_PREVIEW_MAX_CHARS).trimEnd()}…`;
      }
      return { preview, chars };
    }

    async function approveReview({ pending, review }) {
      if (pending === null || pending === undefined || typeof pending.answer !== 'function') {
        throw new Error('The plan review is no longer available.');
      }
      const snapshot = typeof pending.snapshot === 'function' ? pending.snapshot() : undefined;
      const channel = snapshot?.channel;
      await pending.answer({ answers: [{ id: review.id, selected: [review.approve.label] }] });
      if (channel === 'rpc' && typeof pending.dismiss === 'function') {
        try {
          await pending.dismiss();
        } catch {
          // The Host projection closed the card while the answer settled.
        }
      }
    }

    /**
     * Dismiss the pending plan review, exactly like the native Discuss action.
     *
     * The review stays pending and reopenable; only the card is hidden.
     */
    async function dismissReview({ pending } = {}) {
      if (pending === null || pending === undefined || typeof pending.dismiss !== 'function') {
        throw new ActionError('dismissFailed', { message: 'The plan review is no longer available.' });
      }
      try {
        await pending.dismiss();
      } catch (error) {
        throw new ActionError('dismissFailed', { message: messageOf(error) });
      }
    }

    /**
     * Run the Host compaction command and normalize its outcome.
     *
     * Never throws: expected failures return `{ ok: false, message, code?, raw? }`
     * so the panel can show a localized warning and keep its buttons usable.
     */
    async function runCompactCommand({ ctx, sessionId, signal } = {}) {
      try {
        const result = await ctx.remote.commands.execute(sessionId, COMPACT_COMMAND, [], signal);
        if (!result?.ok) {
          const failure = result?.error;
          if (failure === undefined || failure === null) {
            return { ok: false, message: 'The /great-plan-compact command failed.' };
          }
          const code = typeof failure.code === 'string' ? failure.code : undefined;
          const message = formatRpcFailure(failure);
          return code === undefined ? { ok: false, message } : { ok: false, message, code };
        }
        if (result.value === undefined) return { ok: false, message: COMPACT_UNAVAILABLE_MESSAGE };
        const outcome = result.value?.result;
        if (outcome?.kind === 'success') {
          return { ok: true, message: typeof outcome.text === 'string' ? outcome.text : '' };
        }
        const raw = typeof outcome?.text === 'string' ? outcome.text : '';
        return { ok: false, message: raw, raw };
      } catch (error) {
        return { ok: false, message: messageOf(error) };
      }
    }

    /**
     * Localize one compact failure message by exact match. Unknown (dynamic)
     * Host messages fall back to the original English text; never throws.
     */
    function describeCompactFailure(t, message) {
      try {
        if (typeof message !== 'string') return message;
        const key = COMPACT_MESSAGE_KEYS[message];
        if (typeof key !== 'string') return message;
        if (typeof t === 'function') {
          try {
            const localized = t(key);
            if (typeof localized === 'string' && localized !== '') return localized;
          } catch {
            // Fall through to the Host text.
          }
        }
        return message;
      } catch {
        return message;
      }
    }

    function composeFreshTitle(title, suffix) {
      const base = typeof title === 'string' ? title.trim().replace(/\s+/g, ' ') : '';
      if (base === '') return undefined;
      const tail = typeof suffix === 'string' ? suffix : '';
      if (tail !== '' && base.endsWith(tail)) return truncate(base, 80);
      return truncate(`${base}${tail}`, 80);
    }

    function truncate(value, max) {
      if (value.length <= max) return value;
      return `${value.slice(0, max - 1).trimEnd()}…`;
    }

    function selectionPayload(selection) {
      if (selection === null || selection === undefined) return undefined;
      return {
        provider: selection.provider,
        model: selection.model,
        ...selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort },
      };
    }

    /** Abort the fresh start when the review settled between opening and prompting. */
    async function assertReviewStillPending({ stillPending, readPending }) {
      if (typeof stillPending === 'function') {
        if (!await stillPending()) throw new ActionError('reviewGone');
        return;
      }
      if (typeof readPending === 'function') {
        const pending = await readPending();
        if (pending === null || pending === undefined) throw new ActionError('reviewGone');
      }
    }

    /**
     * Archive a session created by a failed execution; best-effort only.
     *
     * A cleanup failure never replaces the original error: it is logged and
     * attached as `.cleanupError` so the dialog can mention it.
     */
    async function archiveFailedExecution(ctx, sessionId, error) {
      try {
        await ctx.uiWorkspace.archiveSession(sessionId, { stopActivity: true });
      } catch (cleanupError) {
        const message = messageOf(cleanupError);
        console.warn('great-plan: the unused new session could not be archived:', message);
        try {
          error.cleanupError = message;
        } catch {
          // A thrown primitive cannot carry the cleanup detail.
        }
      }
    }

    /** The signal aborted before the fresh-session prompt was sent. */
    function abortedExecutionError() {
      const error = new Error('The fresh execution was cancelled.');
      error.name = 'AbortError';
      return error;
    }

    /**
     * Create a fresh session in the same workspace, send the composed first
     * message, then stop the old session and open the new one.
     *
     * Ordering is load-bearing: creation runs in parallel with the plan-mode
     * instruction read; as soon as creation succeeds the binding/rename/model
     * selection path starts while the read continues; both barriers are joined
     * before the completeness, still-pending, and abort re-checks; composition
     * and the prompt follow; only then is the old session cancelled and the new
     * one opened. The instruction read is always re-run through the cache at
     * send time (a cache hit costs one snapshot read and no page loads or fold),
     * so supplied preview texts never substitute for send-time completeness.
     * Every failure after creation archives the new session.
     */
    async function createFreshExecution(args = {}) {
      const {
        ctx,
        sessionId,
        review,
        presetId,
        workspaceId,
        workspaceDirectory,
        cwd,
        selection,
        title,
        titleSuffix,
        signal,
        readPromptSwitches,
        runtimeFacts,
        // `instructions` / `instructionRead` from a preview are deliberately
        // ignored: send-time completeness is proven by the cache-backed re-read.
        switches,
        stillPending,
        readPending,
        reviewKey,
      } = args;

      const planBody = typeof review?.plan === 'string' ? review.plan : '';
      if (planBody.trim() === '') throw new ActionError('emptyPlan');

      const resolvedSwitches = switches === undefined
        ? normalizePromptSwitches(readPromptSwitches)
        : normalizePromptSwitches(() => switches);
      const carryInstructions = resolvedSwitches.includeOriginalInstructions !== false;
      let instructionReadPromise;
      if (carryInstructions) {
        // Re-read through the module cache: unchanged conditions reuse the
        // complete result (one snapshot read, no page loads, no fold) and the
        // send-time texts come from this result, never from previewed copies.
        instructionReadPromise = readPlanModeInstructions(ctx, sessionId, { signal, reviewKey }).catch(() => ({
          texts: [],
          found: false,
          kind: undefined,
          pagesLoaded: 0,
          complete: false,
          reason: 'read-failed',
        }));
      }

      const location = workspaceId !== undefined ? { workspaceId } : cwd !== undefined ? { cwd } : {};
      let newSessionId;
      try {
        newSessionId = await ctx.sessions.create({
          ...location,
          ...presetId === undefined ? {} : { agentPreset: presetId },
        });
      } catch (error) {
        const failure = new ActionError('createSessionFailed', { message: messageOf(error) });
        const publishedSessionId = publishedSessionIdOf(error);
        if (publishedSessionId !== undefined) {
          // The Host already published this Session as an Ungrouped
          // placeholder; archive it so a failed start never leaves an orphan
          // in the sidebar. Cleanup is best-effort and never replaces the
          // creation failure (a cleanup error is attached as `.cleanupError`).
          await archiveFailedExecution(ctx, publishedSessionId, failure);
        }
        throw failure;
      }

      try {
        await ctx.sessions.using(newSessionId, { source: 'greatPlan', signal }, async (reference) => {
          const session = reference.binding.session;
          // Rename and model selection start immediately after creation while
          // the instruction read is still loading older pages.
          const renameTask = (async () => {
            const freshTitle = composeFreshTitle(title, titleSuffix);
            if (freshTitle === undefined) return;
            try {
              await session.rename(freshTitle);
            } catch {
              // The title prefix is best-effort; execution must not depend on it.
            }
          })();
          const selectionTask = (async () => {
            const payload = selectionPayload(selection);
            if (payload === undefined) return;
            let selected;
            try {
              selected = await ctx.remote.session.selectModel({ sessionId: newSessionId, ...payload });
            } catch (error) {
              throw new ActionError('modelApplyFailed', { message: messageOf(error) });
            }
            if (!selected?.ok) {
              throw new ActionError('modelApplyFailed', { message: formatRpcFailure(selected) });
            }
          })();
          // Join both barriers: the parallel creation/read work and the model /
          // rename work must both settle before anything is validated.
          const read = await Promise.all([instructionReadPromise, renameTask, selectionTask]).then((values) => values[0]);
          if (signal?.aborted === true) throw abortedExecutionError();
          let instructionTexts = [];
          if (carryInstructions) {
            if (read?.complete !== true) {
              throw new ActionError('instructionsIncomplete', {
                reason: typeof read?.reason === 'string' ? read.reason : 'read-failed',
              });
            }
            instructionTexts = normalizeInstructionTexts(read.texts);
          }
          await assertReviewStillPending({ stillPending, readPending });
          if (signal?.aborted === true) throw abortedExecutionError();
          const facts = resolvedSwitches.includeMinimalContext && presetId === 'minimal'
            ? (runtimeFacts ?? readRuntimeFacts())
            : undefined;
          const promptText = composeFreshPrompt({
            plan: review?.plan,
            presetId,
            instructions: instructionTexts,
            workspaceDirectory: workspaceDirectory ?? cwd,
            runtimeFacts: facts,
            switches: resolvedSwitches,
          });
          let prompt;
          try {
            prompt = await session.prompt(
              [{ type: 'text', text: promptText }],
              'queue',
              signal,
            );
          } catch (error) {
            throw new ActionError('startSessionFailed', { message: messageOf(error) });
          }
          if (!prompt?.ok) {
            throw new ActionError('startSessionFailed', { message: formatRpcFailure(prompt) });
          }
        });
      } catch (error) {
        await archiveFailedExecution(ctx, newSessionId, error);
        throw error;
      }

      let cancelError;
      try {
        const previous = ctx.sessions.binding?.(sessionId);
        if (previous !== undefined && previous !== null) {
          let cancelled;
          try {
            cancelled = await previous.session.cancel();
          } catch (error) {
            cancelError = messageOf(error);
          }
          if (cancelled !== undefined && cancelled !== null && cancelled.ok === false) {
            const detail = cancelled.error;
            cancelError = detail === undefined || detail === null
              ? 'The previous session could not be stopped.'
              : `${detail.message} (${detail.code})`;
          }
        }
      } catch (error) {
        cancelError = messageOf(error);
      }

      try {
        ctx.uiWorkspace.openSession(newSessionId);
      } catch (error) {
        console.warn('great-plan: opening the new session failed:', messageOf(error));
        const wrapped = new ActionError('openSessionFailed', { message: messageOf(error) });
        await archiveFailedExecution(ctx, newSessionId, wrapped);
        throw wrapped;
      }

      return { sessionId: newSessionId, cancelError };
    }

    function createActions(ctx, sessionId, readPromptSwitches) {
      return {
        approveReview,
        composeFreshTitle,
        runCompactCommand: (args) => runCompactCommand({ ctx, sessionId, ...args }),
        createFreshExecution: (args) => createFreshExecution({ ctx, sessionId, ...args, readPromptSwitches }),
        readPlanModeInstructions: (options) => readPlanModeInstructions(ctx, sessionId, options),
        clearInstructionCache: (options) => clearInstructionCacheFor(ctx, sessionId, options),
        dismissReview: (args) => dismissReview(args),
      };
    }

    return {
      FRESH_PROMPT_INTRO,
      UNLIMITED_BUDGET_REMINDER,
      PLAN_MODE_INSTRUCTIONS_HEADING,
      PLAN_APPROVED_HANDOFF,
      PLAN_MODE_INSTRUCTIONS_TAG,
      FRESH_PROMPT_WARN_CHARS,
      ACTION_ERROR_CODES,
      ACTION_ERROR_MESSAGES,
      COMPACT_MESSAGE_KEYS,
      ActionError,
      describeActionError,
      describeCompactFailure,
      describeFreshPrompt,
      planPreviewText,
      normalizePromptSwitches,
      findPlanModeStart,
      findTurnStart,
      collectPlanModeInstructions,
      readPlanModeInstructions,
      readSystemName,
      formatTimestamp,
      readRuntimeFacts,
      buildMinimalRuntimeContext,
      composeFreshPrompt,
      approveReview,
      dismissReview,
      runCompactCommand,
      createFreshExecution,
      createActions,
      composeFreshTitle,
      formatRpcFailure,
    };
  },
});
