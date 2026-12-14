# Evaluation harness contracts (internal, versioned)

This file is the coordination contract for the interactive-swe harness. It is
repository-only and not part of the published package. Read it before touching
any file under `eval/interactive-swe/`.

## Ground rules

- Plain modern ESM JavaScript (`node:` imports only). No new npm dependencies.
- Files are `.mjs`; tests are `eval/test/*.test.mjs` and run with the built-in
  `node:test` runner. Tests are offline: temp dirs, fake transports, fake fetch.
- Never write `~/.dsh` or `~/.dsh/profiles/*`. All runtime state lives under
  `GREAT_PLAN_EVAL_CACHE` (default `~/.cache/great-plan-eval`).
- No model calls and no network in tests. The live run is gated by
  `--confirm-live` in `cli.mjs`.
- Style: 2-space indent, semicolons, single quotes, JSDoc on exported helpers,
  small pure functions where possible.
- Node binary for checks/tests on this host:
  `~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node`.
- Run `node --check <file>` and `node --test eval/test/<your>.test.mjs` before
  reporting done.

## Write scopes

The active Team task board records current write ownership. Keep concurrent
changes disjoint and coordinate additive contracts before integrating dependent
work. Historical ownership assignments in old preparation notes do not override
the current delegated task.

## Shared utilities (`util/`)

- `jsonl.mjs`: `readJsonl(file)` (sync, returns array), `writeJsonl(file, rows)`,
  `appendJsonl(file, row)`.
- `hash.mjs`: `sha256Hex(data)` (string|Buffer), `hashJson(value)` (stable
  key-sorted JSON sha256).
- `fsutil.mjs`: `ensureDir(dir)`, `atomicWriteFile(file, content)` (tmp+rename),
  `readJsonIfExists(file)`, `listDir(dir)`.
- `proc.mjs`: `runCommand({ command, args, cwd, env, timeoutMs, input })`
  resolves `{ code, signal, stdout, stderr, durationMs }`; never throws for a
  non-zero exit, throws only when the process cannot start.
- `time.mjs`: `nowIso()`, `sleep(ms)`.
- `ids.mjs`: `newSessionId()`, `assertSafeId(value)`.

## Data contracts

### Version and comparison policy

Existing manifest/meta `schemaVersion: 1` fields remain readable for historical
reports. Full-tree measurement is additive and versioned separately. Legacy
four-counter `usage` fields are compatibility data and cannot establish
complete-tree usage, known native semantics, or valid paired efficiency.

The primary comparison is baseline `full` versus candidate `full` with distinct
source/prompt fingerprints. Both must perform at least two parallel explorers
and one separate independent planner under equal model, effort, runtime, tool
roster, workload, and simulator. `native` and `evidence` remain diagnostic
ablations. The historical unequal-depth smoke is ineligible as this baseline.
A three-task paired pilot precedes any later twenty-pair run, which requires
separate budget authorization. No live spend is authorized by this contract.

### `tasks/schema.mjs`

```
REQUIRED_TASK_FIELDS = [
  'instance_id','repo','base_commit','version','environment_setup_commit',
  'problem_statement','original_issue','patch','test_patch',
  'FAIL_TO_PASS','PASS_TO_PASS','files','difficulty','hints_text','created_at',
]
normalizeTaskRow(row) -> task
  task = {
    instance_id, repo, base_commit, version, environment_setup_commit,
    problem_statement, original_issue, patch, test_patch,
    failToPass, passToPass, failToPassRaw, passToPassRaw,
    files, difficulty, hintsText, createdAt,
  }
normalizeTasks(rows) -> { tasks, errors }
selectIssue(task, issueMode) -> string   // 'hidden' | 'full'
selectTasks(tasks, options) -> task[]    // { ids, limit, offset, idsFile, seed, sample }
parseIdList(text) -> string[]            // ignores blank lines and # comments
hashTasks(tasks) -> string               // hashJson of normalized rows
validateTaskSet(tasks) -> { ok, errors }
```

`failToPass`/`passToPass` are arrays when the raw string parses as JSON,
otherwise `[]`; the raw string is always preserved. `selectTasks` must be
deterministic: when `seed` is present, shuffle in a documented stable way; when
`sample` is a positive number, take a deterministic stratified sample by
`repo` then `difficulty` order.

### Run directory (`runDir`)

```
runDir/
  manifest.json
  predictions.jsonl        # execute mode only, one line per completed task
  tasks/<instance_id>/
    meta.json
    plan.md
    plan-review.json
    citations.json
    wire.ndjson
    questions.ndjson
    events.jsonl
    session-tree.json       # versioned root and descendant logs and headers
    attempts.jsonl          # append-only full-task attempt history
    diff.patch             # execute mode only
```

`manifest.json`:

```
{
  schemaVersion: 1,
  measurementVersion: 1,
  comparison: {
    schemaVersion: 1, variant,
    compatibility: { model, runtime, toolRoster, config, delegationPolicy },
    source: { pluginHead, promptSha256 },
  },
  runId, arm, issueMode, runMode,
  model: { provider, model, reasoningEffort|null, maxTokens|null },
  workspace: { root, pluginHead, pluginDirty },
  env: { node, dshCli, dshHome, appVersion, platform, cpus },
  patches: [{ path, sha256 }],
  sample: { tasksFile, sha256, ids: string[], count },
  policy: { review: 'cancel'|'approve', answersCap, taskTimeoutMs, idleSettleMs, approvals },
  simulator: { kind: 'fixture'|'http'|'none', model: string|null },
  seed, startedAt, finishedAt|null,
  counts: { total, ok, failed, byStatus: Record<string, number> },
  usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
  stopReason: string|null,
}
```

`meta.json` per task:

```
{
  schemaVersion: 1, instanceId, arm, issueMode, runMode,
  status: 'ok'|'timeout'|'plan_missing'|'simulator_error'|'init_error'
        |'provider_error'|'protocol_error'|'spawn_error'|'internal',
  failureKind: string|null,
  sessionId, baseCommit, worktree: string|null,
  startedAt, finishedAt, durationMs,
  turns, toolCalls,
  usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
  reviewAction: 'cancel'|'approve'|'none',
  askCount, capHits,
  simulator: { kind, usage? },
  gitDiffSha256: string|null,
  taskFingerprint: string,
  measurement: {
    schemaVersion: 1, rootSessionId, status, sessions, issues,
    usage, stats, attempts, retries, provenance,
    simulator: { kind, calls, attempts, usage, status },
    costs: { agent, simulator, total, attempts, currency },
    requestSizes: {
      status: 'unavailable', reason: 'provider-request-payload-not-recorded',
      submittedUserChars, systemPrompts: [{ seq, chars }],
      unit: 'utf16-code-units', tokenEstimate: null,
    },
    wallTimeMs,
  },
  accounting: {
    schemaVersion: 1, attemptCount, failedAttempts,
    status: 'recorded'|'incomplete', totalCost, usage, wallTimeMs,
    historyFile: 'attempts.jsonl',
  },
}
```

`measurement.sessions` contains session summaries without their raw `events`.
The full raw measured tree is persisted separately in `session-tree.json`.
The task fingerprint hashes the instance id, base commit, selected issue text,
issue mode, and run mode. Existing outer manifest/meta schema versions stay 1.

Simulator attempts preserve `index`, `startedAt`, `finishedAt`, `status`,
`rawUsage`, and normalized nullable `usage`. Simulator accounting is separate
from the agent tree, including usage returned with a rejected simulator parse.
Costs remain unknown without complete applicable usage and explicit prices.
Every child route requires its own prices and a shared known currency. An
unknown child route never falls back to the parent route's prices.
`wallTimeMs` is task wall time, distinct from summed model/tool timings.
`measurement` describes the current task attempt. `accounting` totals include
all full-task attempts, including failed attempts before a resumed rerun.
`attempts.jsonl` appends records with `schemaVersion: 1`, `attemptNumber`,
`status`, `sessionId`, `startedAt`, `finishedAt`, and `measurement`. Its totals
use six nullable usage counters. Missing attempt history or unknown prices keep
accounting incomplete or costs unknown. Never replace failed costs with zero.

Comparison compatibility fields require explicitly known, equal model/effort,
runtime, tool roster, config, and delegation policy. Unknown defaults cannot
prove compatibility. Source and prompt fingerprints represent the intended
treatment difference and are excluded from compatibility equality. A source
record must also identify dirty source contents for a controlled live study.
Declarations are cross-checked against observed manifest model and runtime
(`appVersion`, `node`, `platform`) and checked task tool-roster evidence.
Paired runs must also share actual manifest policy, simulator settings, and
profile-patch SHA arrays. A comparison file cannot override observed changes.
With only a PTC root-tool roster and no native catalog evidence, roster
compatibility remains unverified and controlled pairs are blocked. SDK text
does not establish tool availability. Declared fixed-depth policy still does
not prove actual exploration roles or parallel overlap.
Request-size availability and full-task retry history are separate measurements
and cannot be inferred from token usage or model retry counts.
`requestSizes` records submitted user-text length and root system-prompt
character samples only. Durable traces do not contain the complete provider
request payload, so provider request size remains unavailable. Counts use
UTF-16 code units and are not token estimates. This field does not claim to
measure the full request, tool-schema bytes, or repeated context for children.

`wire.ndjson` rows: `{ ts, dir: 'in'|'out', kind: 'request'|'response'|'notification', id?, method?, payload }`.
`questions.ndjson` rows: `{ ts, requestId, questions, decision, answers, capHit, error? }` where
`decision` is `'cancel'|'answer'|'approve'|'reject'`.
`events.jsonl` contains root-session durable events. `session-tree.json` retains
tagged root and descendant events and headers for reproducible full-tree scoring.
`plan-review.json`: `{ requestId, question, options, detail, action, answeredAt }`.
`citations.json`: `{ refs: [...], stats: {...} }`.
`predictions.jsonl` row: `{ instance_id, model_name_or_path, model_patch }`.

## Session modules (`session/`)

### Native measurement primitives

`measurement.mjs` exports `measureSession(events, { sessionId })`,
`sumUsage(values)`, `unknownUsage()`, and `priceUsage(usage, prices)`.
Its separately versioned measurement includes `schemaVersion: 1`, `sessionId`,
`usage`, `attempts`, `retries`, `stats`, `timingSamples`, `usageSemantics`,
and `status`. Usage semantics are `native-uncached-input-cache-separate`.

Usage fields are `inputTokens`, `outputTokens`, `cacheReadTokens`,
`cacheWriteTokens`, `reasoningTokens`, and `totalTokens`. Values are nonnegative
safe integers or null. Native input excludes cache reads and writes. Unknown,
invalid, missing, or overflowing counters remain null. Explicit zero remains
zero. A later sample replaces an earlier sample within the same attempt, while
retry attempts are counted separately. Raw usage samples and source paths stay
attached to attempts. Optional reasoning/total fields are never synthesized.

Stats include `turns`, `steps`, `llmMs`, `toolMs`, `ttftMs`, `ttftSteps`,
`decodeMs`, and `decodeTokens`. Missing timing evidence remains null. Model
and tool time are cumulative and may overlap across children, so their sums
are distinct from wall-clock task duration. Pricing requires explicit
per-million-token prices and known counts for every applicable native bucket.
Missing counts or prices produce an unknown cost.

`tree.mjs` exports `readHomeSessionLogs(home)`,
`ownedSessionEvents(events, header)`, and `collectSessionTree(options)`.
The collector merges stream and durable evidence by session id and sequence,
then follows native child catalog and header ancestry. For seeded forks, only
events at or after the last tagged `session/end-seed` marker contribute to
that child. The marker itself is child-owned. `inheritedEventCount` equals its
sequence number, and `inheritedThroughSeq` is one less, or null for zero
inherited events. Unseeded sessions use count zero. A seeded session without a
known cut has a null inherited count. Missing
cuts, conflicts, gaps, unresolved activations, log warnings, and missing logs
remain explicit issues. Incomplete coverage makes tree totals unknown.
Native sequence completeness requires contiguous events starting at sequence
zero. The decoder preserves events sharing the initial header frame.

The tree result includes `schemaVersion: 1`, `rootSessionId`, `status`,
`usage`, `stats`, `sessions`, `issues`, `attempts`, `retries`, and `provenance`.
Each session preserves its header, raw events, sources, event counts, inherited
cut, native usage, and attempts. Persist these raw tree facts so later scoring
does not depend on the presence of an original scratch home.

- `zstd-log.mjs`:
  - `ZSTD_MAGIC` (Buffer `28 B5 2F FD`).
  - `splitZstdFrames(buffer) -> Buffer[]`
  - `decodeSessionLog(buffer) -> { header, events, frameCount, warnings }`
  - `readSessionLog(file) -> same`
  - `SessionLogError` with `code` (`'no-frames'|'bad-header'|'bad-frame'`).
- `events.mjs`:
  - `PLAN_MODE_TOOL='exit_plan_mode'`, `ASK_TOOL='ask_user_question'`.
    Standard delegation uses `subagent` and `subagent_fork`. Legacy
    `spawn_teammate` records remain decodable for historical artifacts.
  - `parseToolArguments(call) -> object|null` (arguments is a JSON string).
  - `extractSession(events) -> sessionFacts` (see shape below).
  - `usageTotals(sessionFacts) -> usage`.
  - `systemPromptText(sessionFacts) -> string` (join all `system/message` text).
- `locate.mjs`:
  - `findSessionLog(dshHome, sessionId) -> string|null` (bounded recursive scan,
    never throws on a missing home).
  - `sessionLogRelativePath(cwd, sessionId) -> string` (deterministic fallback).

`sessionFacts`:

```
{
  events, eventCount,
  planModes: [{ seq, active }],
  toolCalls: [{ seq, turn, step, callId, name, args, argsRaw }],
  toolResults: [{ seq, turn, step, callId, name, isError, errorCode, text }],
  assistantMessages: [{ seq, turn, step, text, usage }],
  systemMessages: [{ seq, turn, step, text }],
  userMessages: [{ seq, turn, step, sourceKind, text }],
  teamTasks: [...], teamMembers: [...],
  commands: [{ seq, kind, name, text, commandId }],
  usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
  planModeActive: boolean,
}
```

## Profile modules (`profile/`)

- `provision.mjs`:
  - `CACHE_ENV='GREAT_PLAN_EVAL_CACHE'`, `defaultCacheRoot(env)`,
    `assertSafeHome(home)` (rejects `$HOME/.dsh` and paths inside it).
  - `provision({ workspace, cacheRoot, workers = 1, copyCredentials = false, force = false })`
    -> `{ cacheRoot, workspace, homes: [{ name, home, profileDir }], pluginLink, copiedCredentials: boolean }`
    This helper is synchronous.
  - `profileFileContents({ workspace })` -> `{ 'package.json': string, 'cordis.yml': string,
    'cordis.patch.yml': string, 'pnpm-workspace.yaml': string }` for tests.
  - `BASE_PATCH_TEXT`, `armPatchText(arm)`.
  - Provision writes, per worker home: `profiles/eval/` with the four files above,
    `node_modules/@onefl666/dsh-great-plan` -> `workspace` symlink, and optionally
    `.credentials.yaml` (mode 0o600) copied from `~/.dsh/.credentials.yaml`.
- `preflight.mjs`:
  - `EXPECTED_CONFIG_FIELDS = ['enableTuiIntegration','injectBrainstormingPrompt','injectUnlimitedBudgetPrompt',
    'includeOriginalUserInstructions','includeMinimalRuntimeContext']`.
  - `EXPECTED_CONFIG_DEFAULTS` maps `enableTuiIntegration` to false and the
    four existing fields to true. Every field must be volatile.
  - `parseSchemaRows(stdout) -> rows[]` (tolerant recursive walk).
  - `schemaFindings(stdout) -> { row, fields, diagnostics }`.
  - `parseDumpText(text, id) -> { found, disabled, config }` (line-based, tolerant).
  - `preflight({ workspace, cacheRoot, env, exec, compose = false, checkProfile = false })`
    -> `{ ok, blockers: string[], warnings: string[], facts: object }`.
    `exec` is injected `runCommand`-compatible for tests; default `runCommand`.
  - `handshake` is NOT implemented here; `cli.mjs` may call the driver later.

Arm names remain `native`, `evidence`, `full`. `native` disables `great-plan`.
Both enabled arms restate all five fields with `enableTuiIntegration: false`.
The other four fields are true in `full`. `evidence` changes only
`injectBrainstormingPrompt` to false. Cordis replaces the whole config.

The installed DSH 0.3.0-rc.1 base bundle already mounts native Team rows. The
overlay modifies existing ids and inserts none (`BASE_INSERTED_ROWS=[]`).
`BASE_ENABLED_ROWS` lists `agent-team`, `tool-agent-team`,
`tool-subagent-control`, `tool-subagent`, and `tool-subagent-fork`. The Team
service accepts `maxTasks: 256` and `defaultEnabled: true`. The Team tool row
has no config. Standard subagent creation and controls stay enabled.
Preflight rejects disabled required rows, Team mode defaults off, unsupported
Team config keys, and missing/mismatched plugin fields. Real scratch profile
composition is opt-in and remains distinct from offline fixture verification.

## Simulator (`simulator/`)

- `prompt.mjs`: `SIMULATOR_SYSTEM_PROMPT`, `buildSimulatorMessages(input)`,
  `parseSimulatorAnswer(text, questionIds) -> answers[]` (throws on malformed).
- `user-sim.mjs`: `createSimulator({ kind, model, fetchImpl, fixture, cap = 3 })`
  -> `{ kind, cap, answer({ task, questions, history }), reset() }`.
  `answer` resolves `{ answers, usage, capHit }`; every question id exactly once;
  `kind:'none'` resolves `{ cancelled: true }`; `kind:'fixture'` reads
  `fixture[instance_id]` (array of answers or map by question text).
- `http-sim.mjs`: `callOpenAiCompatible({ baseUrl, apiKey, model, messages, fetchImpl })`
  -> `{ text, usage }` using global `fetch` by default.

## Runner (`runner/`)

- `sdk-driver.mjs`:
  - `runSdkSession({ command, args, cwd, env, model, sessionId, inputText,
    questionPolicy, timeoutMs, idleSettleMs, spawnImpl, onFrame })`
    -> `{ frames, questions, response, completion, exitCode, stderrTail,
         startedAt, endedAt, timedOut, errors }`.
  - `questionPolicy(request) -> Promise<wireAnswer>`; wireAnswer is
    `{ answers:[{id, selected, custom?}] }` or `{ cancelled:true }`.
  - Handles `approval/request` by replying `{ outcome: 'rejected' }`.
  - No model/network; spawn only. Tests inject a fake child (`spawnImpl`) with
    `stdin`, `stdout`, `stderr`, `on`, `kill`, `pid`.
- `prompts.mjs`: `buildPlanInput(issueText)` -> `/plan <trimmed issue>`;
  `assertSingleTextBlock(text)`.
- `worktree.mjs`: `ensureMirror({ repo, cacheRoot, exec })`,
  `addWorktree({ repo, cacheRoot, baseCommit, dir, exec })`,
  `copyExport({ repo, cacheRoot, baseCommit, dir, exec })` (fallback when
  worktree is unavailable), `captureDiff({ dir, exec })`,
  `removeWorktree({ repo, cacheRoot, dir, exec })`.
- `transcript.mjs`: `createRecorder(taskDir)` with `wire(kind, frame)`,
  `question(row)`, `event(event)`, `flush()`; writes JSONL files.
- `runner.mjs`: `runTask(options)` and `runBatch(options)`.
  - `runTask` receives `{ task, arm, issueMode, runMode, runDir, home, patches,
    model, simulator, driver, worktree, policy, dryRun }` and writes the task
    artifacts. `driver`/`worktree` are injectable for tests; default real ones.
  - `runBatch({ tasks, runId, runDir, arm, issueMode, runMode, homes, patches,
    model, simulator, policy, seed, limit, offset, concurrency, resume, deps })`
    writes `manifest.json`, iterates deterministically, and returns the manifest.
  - `dryRun` uses a fake driver from `fixtures/fake-driver.mjs` (owned by the
    runner owner) so `cli selftest` can exercise the full path offline.
- `fixtures/fake-driver.mjs`: `createFakeDriver({ tasks, answers })` returning a
  driver-compatible function that emits synthetic wire frames/events: a few
  `read`/`grep` tool calls, native delegation, an `ask_user_question` (for
  hidden mode), but the runner must also be able to skip the ask. It must
  produce a plan-review request whose `detail` contains a plan with at least one
  valid path ref for `citations.json`. Deterministic output only.

## Score (`score/`) and judge (`judge/`)

- `score/plan.mjs`: `extractPlan({ wire, session }) -> { text, source, submitted,
  review }`; `armMarkers(text) -> { budget, brainstorming, teamLead, handoff }`;
  `expectedMarkers(arm) -> same shape`; `checkArmIntegrity(arm, text)`.
- `score/paths.mjs`: `extractPathRefs(text) -> refs[]`;
  `resolvePathRefs({ refs, root, toolCalls }) -> { refs, stats }` (safe path
  resolution, line bounds, corroboration by tool-call argument substring).
- `score/clarify.mjs`: `clarificationStats({ session, questions })`.
- `score/delegation.mjs`: `delegationStats({ session })` (parallel groups by
  `(turn,step)`, planning teammate heuristic).
- `score/quality.mjs`: `handoffStats(text)` and `assumptionStats(text)`
  (headings/keywords only; no LLM).
- `score/aggregate.mjs`: `scoreTask(taskDir) -> metrics` (reads artifacts),
  `scoreRun(runDir) -> { manifest, tasks: metrics[] }`.
- `score/mcnemar.mjs`: `mcnemar(b, c) -> { b, c, p }` (exact two-sided binomial).
- `score/bootstrap.mjs`: `bootstrapMeanCI(values, { seed, iterations })`.
- `score/report.mjs`: `buildReport(scoredRuns, { seed }) -> report` and
  `renderMarkdown(report)`, `renderCsv(report)`.
  The report adds `measurementVersion: 1`,
  `perArm[variant].measurement` summaries, and
  `paired[].performance = { schemaVersion: 1, status, n, rejected, metrics,
  confidence, treatment }`. Each metric contains `difference` and `ratio`
  distributions with `n`, `missing`, `mean`, `median`, `p95`, and `ci95`, plus
  `missingPairs` and `zeroBaselinePairs`. Undefined ratios stay excluded.
  Unknown legacy comparison provenance blocks paired performance deltas while
  preserving descriptive report readability. Rejected pairs stay visible.
  The compatibility policy requires `delegationPolicy.parallelExplorers >= 2`
  and `delegationPolicy.planners >= 1`. This metadata guard does not replace
  inspection of the actual delegation roles and overlap in both treatments.
  Per-arm summaries retain complete/incomplete/legacy coverage counts, failed
  tasks, qualified successes, total cost, and cost per qualified success. A
  qualified success requires status ok, a nonempty plan, valid arm markers, and
  complete measurements. All recorded failed attempts remain in the cost total.
- `judge/judge.mjs`: `judgeRun({ runDir, fetchImpl, model, promptVersion })`
  optional; off by default; sha256 cache under the run dir; returns
  `{ enabled, scores, usage, errors }`. `judge/prompts.mjs` exports the prompt
  and JSON schema.

## `cli.mjs`

Thin dispatcher; owns all user-facing messages and exit codes. Commands:
`provision`, `fetch-dataset`, `normalize`, `preflight`, `selftest`, `dry-run`,
`run`, `score`, `report`, `judge`, `clean`. `run` exits 2 without
`--confirm-live`, without a green preflight, without model provider/model, or
without a live simulator for `--issue-mode hidden`. It never asks for approval
interactively.

### Optional local run inputs

`runner/input-files.mjs` exports `validateComparison(value)`,
`validatePriceFile(value)`, and `readRunInputFiles(options)`. The CLI accepts
`--comparison-file <file>` and `--prices-file <file>` only on `run` and
validates them before checking `--confirm-live`. They read local UTF-8 JSON
and produce no network/model/profile side effects. Validation errors include
the option and supplied file path. Valid input never bypasses live gating.

Comparison keys are closed at each level except `compatibility.config`.
`schemaVersion` is required and equals 1. All other keys are optional.

| Object | Accepted fields and types |
|---|---|
| Root | `schemaVersion`, nonempty `variant`, `compatibility` object, `source` object |
| Compatibility | `model`, `runtime`, `toolRoster`, `config`, `delegationPolicy` |
| Model | Null or object with nonempty string `provider`/`model`, nonempty string or null `reasoningEffort`, positive safe integer `maxTokens` |
| Runtime | Null or object with nonempty string or null `appVersion`/`node`/`platform` |
| Tool roster | Null or array of unique nonempty tool-name strings |
| Config | Null or arbitrary JSON object with open keys |
| Delegation policy | Null or object with nonnegative safe integer `parallelExplorers`/`planners` |
| Source | Object with nonempty string or null `pluginHead`/`promptSha256` |

Omitted fields remain omitted. Empty objects and an empty tool roster validate
as incomplete provenance, and the comparison guard blocks their use. Guarded
runtime comparison requires nonempty `appVersion`, `node`, and `platform`.
The guard also requires known route/effort, compatible workload, tool/config
facts, and the declared minimum two explorers plus one planner. The validator
does not verify that a source hash or runtime declaration is truthful.

Pricing root keys are closed to `schemaVersion`, `currency`, `prices`, and
`simulatorPrices`. `schemaVersion: 1` is required. `currency`, when present,
is a nonempty string. `prices` is an object keyed by nonempty `provider/model`
routes without whitespace. `simulatorPrices` uses the same bucket shape as
each route. Bucket keys are closed to `inputTokens`, `outputTokens`,
`cacheReadTokens`, `cacheWriteTokens`, and `currency`. Numeric fields are
optional, nonnegative finite numbers or null. Bucket currency is an optional
nonempty string. All rates use per-million-token units. Missing rates and
currency remain unknown to accounting. Do not invent default prices.

## Tests

- Each owner writes tests for their scope under `eval/test/`.
- Fixtures live under `eval/test/fixtures/` unless a module needs a committed
  fixture (e.g. `dataset/fixtures/tasks.sample.jsonl`).
- Keep evaluation checks offline. The separate plugin gate exercises `test/`
  and `lib/` and prints its current test count. Its coverage does not validate
  live SDK, Web, or TUI composition.
