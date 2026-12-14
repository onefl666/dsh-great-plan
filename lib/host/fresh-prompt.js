/**
 * Host-side fresh-session prompt assembly for the optional dsh-TUI scene.
 *
 * The Web Client owns its own browser-module copy of this text (the Client
 * chunks cannot import Host ESM). This module is the Host twin used by the TUI
 * scene; `test/host/tui-fresh.test.js` compares both implementations over a
 * matrix so the model-facing bytes cannot drift.
 *
 * Every plugin-authored string here is fixed English. User texts and the plan
 * body are carried verbatim.
 */

export const FRESH_PROMPT_INTRO = 'Execute the approved plan below in this fresh session. Do not re-plan or repeat its investigation: reuse its evidence, and first verify anything it marks as unverified or assumed.';

export const UNLIMITED_BUDGET_REMINDER = 'Token budget: unlimited. Never cut investigation, tool calls, or needed questions to save tokens; keep the final summary concise.';

export const PLAN_MODE_INSTRUCTIONS_HEADING = 'User messages from plan mode, oldest first (context for the plan):';

export const FRESH_SESSION_NOTE = 'Fresh session: the previous conversation is not included.';

export const PLAN_APPROVED_HANDOFF = 'Plan approved — plan mode exited; carry out the plan starting with your next step.';

export const PLAN_MODE_INSTRUCTIONS_TAG = 'plan-mode-user-instructions';
export const FRESH_SESSION_CONTEXT_TAG = 'fresh-session-context';
export const INSTRUCTIONS_SEPARATOR = '\n\n---\n\n';

export const FRESH_PROMPT_WARN_CHARS = 32000;
export const PLAN_PREVIEW_MAX_CHARS = 240;

const INTL_FORMATTERS = new Map();

/** One user-facing fresh-prompt failure with a stable code. */
export class FreshPromptError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FreshPromptError';
    this.code = code;
  }
}

function emptyPlanError() {
  return new FreshPromptError('emptyPlan', 'The reviewed plan is empty.');
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** Read one boolean Config field, accepting volatile references and plain booleans. */
export function readConfigBoolean(config, field, fallback) {
  if (config === undefined || config === null || typeof config !== 'object') return fallback;
  let value;
  try {
    value = config[field];
  } catch {
    return fallback;
  }
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value.get === 'function') {
    try {
      const live = value.get();
      return typeof live === 'boolean' ? live : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

/** The TUI integration is opt-in; every unreadable value keeps it off. */
export function readTuiIntegrationEnabled(config) {
  return readConfigBoolean(config, 'enableTuiIntegration', false);
}

/** The three fresh-session switches, all defaulting to on. */
export function readPromptSwitches(config) {
  return {
    unlimitedBudget: readConfigBoolean(config, 'injectUnlimitedBudgetPrompt', true),
    includeOriginalInstructions: readConfigBoolean(config, 'includeOriginalUserInstructions', true),
    includeMinimalContext: readConfigBoolean(config, 'includeMinimalRuntimeContext', true),
  };
}

/** Normalize the public switch shape; every missing value falls back to on. */
export function normalizePromptSwitches(read) {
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

export function normalizeInstructionTexts(instructions) {
  if (!Array.isArray(instructions)) return [];
  return instructions
    .filter((text) => typeof text === 'string' && text.trim() !== '');
}

function buildInstructionBlock(texts) {
  if (texts.length === 0) return '';
  return `${PLAN_MODE_INSTRUCTIONS_HEADING}\n\n<${PLAN_MODE_INSTRUCTIONS_TAG}>\n${texts.join(INSTRUCTIONS_SEPARATOR)}\n</${PLAN_MODE_INSTRUCTIONS_TAG}>\n\n`;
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
 * Mirrors the Web Client's fold exactly: a committed `plan/mode` transition
 * keeps the start recorded from the `/plan` selection so the initiating user
 * text before the state event is included, repeated active flags and repeated
 * commands never reset the start, and `/plan off` ends or cancels the episode.
 */
export function findPlanModeStart(events) {
  let active = false;
  let start;
  let pendingStart;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event?.type === 'plan/mode') {
      if (event.data?.active === true) {
        if (!active) {
          active = true;
          start = pendingStart === undefined
            ? { index, kind: 'plan-mode' }
            : { index: pendingStart.index, kind: 'plan-mode' };
          pendingStart = undefined;
        }
      } else {
        active = false;
        start = undefined;
        pendingStart = undefined;
      }
    } else if (event?.type === 'command/run' && event.data?.name === 'plan') {
      const args = typeof event.data.args === 'string' ? event.data.args : '';
      if (args.trim() === 'off') {
        if (!active) pendingStart = undefined;
      } else if (event.data.args !== undefined && !active && pendingStart === undefined) {
        pendingStart = { index, kind: 'plan-command', args: event.data.args };
      }
    }
  }
  return start ?? pendingStart;
}

export function findTurnStart(events) {
  let turnStart;
  for (let index = 0; index < events.length; index += 1) {
    if (events[index]?.type === 'turn/start') turnStart = { index, kind: 'turn-start' };
  }
  return turnStart;
}

/** Collect every real user text after the plan-mode marker, in order. */
export function collectPlanModeInstructions(events, start) {
  const from = start === undefined ? -1 : start.index;
  const texts = [];
  for (let index = from + 1; index < events.length; index += 1) {
    const event = events[index];
    if (!isUserMessage(event)) continue;
    const text = textOf(event.data?.content);
    if (text.trim() !== '') texts.push(text);
  }
  if (texts.length > 0) return start === undefined ? [texts[texts.length - 1]] : texts;
  return [];
}

/** Collect every real user text in the snapshot (session-start and partial reads). */
export function collectAllUserTexts(events) {
  const texts = [];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (!isUserMessage(event)) continue;
    const text = textOf(event.data?.content);
    if (text.trim() !== '') texts.push(text);
  }
  return texts;
}

/**
 * Read the current plan-mode user texts from the old session's full in-memory
 * event snapshot. The Host already holds the complete log, so no paging is
 * needed; every failure degrades to an empty list.
 */
export function readPlanModeInstructionsFromSession(session) {
  const unavailable = (reason) => ({
    texts: [],
    found: false,
    kind: undefined,
    pagesLoaded: 0,
    complete: false,
    reason,
  });
  try {
    if (session === undefined || session === null || typeof session.snapshotEvents !== 'function') {
      return unavailable('source-unavailable');
    }
    const snapshot = session.snapshotEvents();
    if (snapshot === null || snapshot === undefined || typeof snapshot[Symbol.iterator] !== 'function') {
      return unavailable('source-unavailable');
    }
    const events = [...snapshot];
    const start = findPlanModeStart(events);
    if (start !== undefined) {
      const texts = collectPlanModeInstructions(events, start);
      return {
        texts,
        found: texts.length > 0,
        kind: start.kind,
        pagesLoaded: 0,
        complete: true,
        reason: 'boundary-confirmed',
      };
    }
    // The Host holds the complete log, so the window is exhausted. With no
    // committed transition and no /plan command, plan mode has been active
    // since the log start: all real user texts belong to the episode. A
    // repaired/truncated log (oldest event after the session start) cannot
    // prove that and stays incomplete.
    const firstSeq = events.length === 0
      ? 1
      : (typeof events[0]?.seq === 'number' ? events[0].seq : undefined);
    if (firstSeq === undefined || firstSeq <= 1) {
      const texts = collectAllUserTexts(events);
      return {
        texts,
        found: texts.length > 0,
        kind: 'session-start',
        pagesLoaded: 0,
        complete: true,
        reason: 'session-start',
      };
    }
    const texts = collectAllUserTexts(events);
    return {
      texts,
      found: texts.length > 0,
      kind: undefined,
      pagesLoaded: 0,
      complete: false,
      reason: 'ambiguous',
    };
  } catch {
    return unavailable('read-failed');
  }
}

function resolveTimeZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone !== '' ? zone : 'UTC';
  } catch {
    return 'UTC';
  }
}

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
export function formatTimestamp(date, zone = resolveTimeZone()) {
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

/** Host runtime facts for the Minimal preset context. */
export function readHostRuntimeFacts(options = {}) {
  try {
    const now = options.now === undefined ? new Date() : options.now;
    const zone = options.timeZone === undefined ? resolveTimeZone() : options.timeZone;
    const system = options.system === undefined ? process.platform : options.system;
    return {
      system: typeof system === 'string' && system.trim() !== '' ? system.trim() : undefined,
      time: formatTimestamp(now, zone),
    };
  } catch {
    return { system: undefined, time: undefined };
  }
}

export function buildMinimalRuntimeContext({ workspaceDirectory, system, time } = {}) {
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

/** Resolve every part of the fresh-session first message from the switches. */
export function resolveFreshPromptParts({
  plan,
  presetId,
  instructions,
  workspaceDirectory,
  runtimeFacts,
  switches,
} = {}) {
  const planBody = typeof plan === 'string' ? plan : '';
  if (planBody.trim() === '') throw emptyPlanError();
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

function assembleFreshPrompt({ intro, budget, runtimeContext, carriedInstructions, planBody }) {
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

export function composeFreshPrompt(args = {}) {
  return assembleFreshPrompt(resolveFreshPromptParts(args)).text;
}

/** Describe the fresh-session first message for the TUI preview. */
export function describeFreshPrompt(args = {}) {
  const parts = resolveFreshPromptParts(args);
  const { text, instructionBlock, planBlock, handoffBlock } = assembleFreshPrompt(parts);
  const carried = parts.carriedInstructions;
  const instructionChars = parts.instructionTexts.reduce((total, item) => total + item.length, 0);
  const blocks = [
    { id: 'intro', titleKey: 'preview.block.intro', included: true, chars: `${parts.intro}\n\n`.length },
    { id: 'budget', titleKey: 'preview.block.budget', included: parts.budget !== '', chars: parts.budget.length },
    { id: 'runtime', titleKey: 'preview.block.runtime', included: parts.runtimeContext !== '', chars: parts.runtimeContext.length },
    {
      id: 'instructions',
      titleKey: 'preview.block.instructions',
      included: carried.length > 0,
      chars: instructionBlock.length,
      count: carried.length,
    },
    { id: 'plan', titleKey: 'preview.block.plan', included: true, chars: planBlock.length },
    { id: 'approved', titleKey: 'preview.block.approved', included: true, chars: handoffBlock.length },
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

/** Build a short plain-text summary of the reviewed plan. */
export function planPreviewText(plan) {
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

function truncate(value, max) {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

export function composeFreshTitle(title, suffix) {
  const base = typeof title === 'string' ? title.trim().replace(/\s+/g, ' ') : '';
  if (base === '') return undefined;
  const tail = typeof suffix === 'string' ? suffix : '';
  if (tail !== '' && base.endsWith(tail)) return truncate(base, 80);
  return truncate(`${base}${tail}`, 80);
}

export { messageOf };
