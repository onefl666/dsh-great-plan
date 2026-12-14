import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/*
 * Documentation contract for the agent-facing docs split.
 *
 * The root `AGENTS.md` is injected into every agent's workspace context, so it
 * must stay small enough to fit the injection budget while still carrying the
 * hard rules, a read-on-demand index, and the load-bearing invariants.
 * Detailed records are ordinary Markdown under `docs/agent/` and are read on
 * demand; every relative link in the root and in the agent index must resolve
 * (including the frozen `docs/performance/` measurement record).
 *
 * Offline and deterministic: filesystem reads only, no dependencies.
 */

const root = fileURLToPath(new URL('..', import.meta.url));
const ROOT_DOC = 'AGENTS.md';
const AGENT_INDEX = 'docs/agent/README.md';
const ROOT_MAX_BYTES = 12 * 1024;
const read = (file) => readFileSync(join(root, file), 'utf8');

const MARKDOWN_LINK = /\[[^\]]*\]\(([^)]+)\)/g;

/** Relative Markdown link targets in one document (external URLs and anchors are not local files). */
function relativeLinkTargets(file) {
  const text = read(file);
  const targets = [];
  for (const match of text.matchAll(MARKDOWN_LINK)) {
    const target = match[1].trim();
    if (target.startsWith('http:') || target.startsWith('https:') || target.startsWith('mailto:') || target.startsWith('#')) continue;
    const filePart = target.split('#')[0];
    if (filePart === '') continue;
    targets.push({ file, target: filePart });
  }
  return targets;
}

test('root AGENTS.md stays within the 12 KiB workspace budget', () => {
  const size = statSync(join(root, ROOT_DOC)).size;
  assert.ok(size > 0, 'AGENTS.md must exist and not be empty');
  assert.ok(size <= ROOT_MAX_BYTES, `AGENTS.md is ${size} bytes; the root budget is ${ROOT_MAX_BYTES} bytes (move detail into docs/agent/)`);
});

test('root keeps hard rules and the task-navigation index near the top', () => {
  const lines = read(ROOT_DOC).split('\n');
  const rulesAt = lines.findIndex((line) => line === '## Hard Rules');
  const navigationAt = lines.findIndex((line) => line.startsWith('## Task Navigation'));
  assert.notEqual(rulesAt, -1, 'AGENTS.md must keep a Hard Rules section');
  assert.notEqual(navigationAt, -1, 'AGENTS.md must keep the read-on-demand Task Navigation index');
  assert.ok(rulesAt < navigationAt, 'Hard Rules must come before Task Navigation');
  assert.ok(rulesAt < 10, `Hard Rules must stay near the top (currently line ${rulesAt + 1})`);
  assert.ok(navigationAt < 40, `Task Navigation must stay near the top (currently line ${navigationAt + 1})`);
  assert.ok(lines.slice(rulesAt, navigationAt).filter((line) => line.startsWith('- ')).length >= 10, 'Hard Rules must keep its rule list');
});

test('root and the agent index only link to existing local documentation', () => {
  const links = [...relativeLinkTargets(ROOT_DOC), ...relativeLinkTargets(AGENT_INDEX)];
  assert.ok(links.length >= 10, 'the root and index must carry the read-on-demand navigation');
  for (const { file, target } of links) {
    const resolved = resolve(dirname(join(root, file)), target);
    assert.ok(resolved.startsWith(root), `${file} links outside the repository: ${target}`);
    assert.ok(existsSync(resolved), `${file} links to a missing path: ${target}`);
  }
});

test('the agent index links every docs/agent record and the performance measurement', () => {
  const index = read(AGENT_INDEX);
  const records = readdirSync(join(root, 'docs/agent')).filter((name) => name.endsWith('.md') && name !== 'README.md');
  assert.ok(records.length >= 7, 'the docs split must keep the detailed records under docs/agent/');
  for (const record of records) {
    assert.ok(index.includes(`](${record})`), `${AGENT_INDEX} must link docs/agent/${record}`);
  }
  assert.ok(index.includes('optimization-report.md'), 'the agent index must link the performance measurement record');
  assert.ok(read(ROOT_DOC).includes('docs/performance/optimization-report.md'), 'the root must link the performance measurement record');
  assert.ok(existsSync(join(root, 'docs/performance/optimization-report.md')), 'the measurement report must exist');
});

test('root keeps the load-bearing constraints and frozen names', () => {
  const doc = read(ROOT_DOC);
  const required = [
    '@onefl666/dsh-great-plan',
    'conversation.plan-review.actions',
    'great-plan-execute-options',
    'great-plan-compact',
    'great-plan:plan-evidence',
    'PLAN_POLICY + 2',
    'great-plan-execution',
    'com.onefl666.great-plan',
    '\'greatPlan\'',
    'enableTuiIntegration',
    'injectBrainstormingPrompt',
    'injectUnlimitedBudgetPrompt',
    'includeOriginalUserInstructions',
    'includeMinimalRuntimeContext',
    'peerDependencies',
    'engines.dsh',
    '0.8.0',
    'no lockfile',
    'tools/gate.sh',
    'tools/gate-eval.sh',
    'README.md',
    'README.zh-CN.md',
    'English-only',
    'No new session event types and no new Agent tools',
    'ui+actions',
    'settings+model+preset',
    'never approved automatically',
    'at least two parallel exploration subagents',
    'self-contained brief',
    'subagent_fork',
    'verbatim',
    'Continue reading',
    'Retry reading',
    '8-page batch',
  ];
  for (const needle of required) assert.ok(doc.includes(needle), `AGENTS.md must keep the invariant: ${needle}`);
});
