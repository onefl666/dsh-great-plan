# interactive-swe evaluation harness

This repository-only harness drives the installed DSH SDK stdio profile against the Ask or Assume? / `cmu-lti/interactive-swe` benchmark. It exercises planning, clarification, delegation, and artifact scoring without a browser. It is excluded from the published plugin package.

The DSH 0.3.0-rc.1 compatibility migration is offline-tested. The historical 20-task three-arm smoke used a different runtime and unequal delegation depth. It provides historical plumbing evidence only. No current efficiency, quality, or resolve-rate gain is established.

## Offline checks

Use Node 24 for zstd session-log support. On this host the bundled runtime is available at `$HOME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node`.

```bash
bash tools/gate-eval.sh
node eval/interactive-swe/cli.mjs selftest
node eval/interactive-swe/cli.mjs preflight --json
```

The selftest uses synthetic tasks and a fake SDK transport. Default preflight inspects the workspace and scratch cache, with no DSH profile boot or model request. Missing dataset, scratch homes, route, or credentials remain explicit blockers or warnings. A green offline gate does not verify live composition or model behavior.

## Scratch profile compatibility

Every worker uses a separate home below `GREAT_PLAN_EVAL_CACHE`, which defaults to `~/.cache/great-plan-eval`. Provisioning rejects the real DSH home and its descendants. The runtime base bundle supplies the native `agent-team`, `tool-agent-team`, `tool-subagent-control`, `tool-subagent`, and `tool-subagent-fork` rows. The overlay enables them and sets `agent-team.config` to `maxTasks: 256` and `defaultEnabled: true`. The Team tool row has no configuration. Standard `subagent` and `subagent_fork` create teammates, while Team supplies the shared board. New scratch roots save Team mode before their first model step. Existing saved selections still take precedence.

All enabled plugin arms restate five volatile Config fields because Cordis replaces the entire row config. `enableTuiIntegration` is false. `injectBrainstormingPrompt`, `injectUnlimitedBudgetPrompt`, `includeOriginalUserInstructions`, and `includeMinimalRuntimeContext` are true in `full`. The `evidence` diagnostic arm changes only `injectBrainstormingPrompt` to false. `native` disables the plugin row.

Preflight checks enabled native rows, Team mode defaults, unsupported Team keys, disabled network-facing surfaces, and all five plugin defaults. `--compose` additionally invokes the installed CLI against scratch homes for configuration/schema dumps. It makes no model request. Live composition on the migrated runtime remains unverified until that separate check is run.

```bash
# Preparation that writes scratch files only
node eval/interactive-swe/cli.mjs provision --skip-peers
# Separately authorized preparation may install the missing peer or copy credentials
# Provision without --skip-peers can reach the package registry
node eval/interactive-swe/cli.mjs preflight --compose --strict
```

No dependency installation, credential copy, live profile activation, network request, or model request was performed for this migration.

## Evaluation design

The primary comparison uses **baseline full versus candidate full**, with separately recorded source fingerprints. Both must perform at least two parallel exploration subagents with distinct scopes and one separate independent planning subagent. Keep provider, model, reasoning effort, runtime, tool roster, task ids, issue mode, review policy, and simulator fixed. Record prompt and source changes as the intended treatment.

The retained `native` and `evidence` arms are diagnostic ablations. A comparison against either arm cannot establish an efficiency improvement at equal delegation depth. Reusing the historical smoke as the baseline is invalid.

1. Run a three-task paired pilot to verify artifacts, native tools, tree completeness, delegation depth, budget accounting, and quality.
2. Review pilot quality and measured cost. A later 20-pair run requires separate explicit budget authorization.
3. Expand beyond that sample only under a separately authorized protocol and budget.

The pilot and later paired runs are documented in the [protocol](</Users/flyblue/myProject/dsh-great-plan/eval/interactive-swe/PROTOCOL.md>). This migration does not authorize spending. No live run was started.

## Dataset and modes

The dataset has 500 tasks with an underspecified `problem_statement` and a fully specified `original_issue`. The pinned batch-1 selection contains 100 ids. Dataset and task worktrees stay outside the repository because no dataset license is declared. Fetching and normalization require separately authorized network access and optional `uv`/PyArrow setup. Synthetic fixtures work offline without those dependencies.

Every plan-mode task input is `/plan <issue>` plus one fixed closing requirement (`When the investigation is enough, submit your implementation plan with the exit_plan_mode tool. Do not end the turn before the plan is submitted.`). It is part of the task input in every arm, because a delegating model can otherwise spend its whole turn and never ask for the plan review. The driver also waits a longer quiet window once a `subagent` activation is seen, so a parent that goes idle while its children work is not treated as finished. The manifest records the installed DSH version from `<cli> --version` for runtime comparison.

`--issue-mode hidden` uses the underspecified issue and requires a simulator for live questions. `--issue-mode full` uses the complete issue for over-asking calibration. `--run-mode plan` cancels the native plan review and never executes the proposed patch. `--run-mode execute` approves it and captures a prediction, with official resolve-rate scoring gated on Docker and the pinned SWE-bench harness plus the Kipok/SWE-bench#3 fix.

## Live execution remains gated

`run` refuses to start without `--confirm-live`, a green preflight, provider/model selection, hidden-mode simulator configuration, and explicitly available scratch credentials. Approvals fail closed. Credential copying requires `provision --copy-credentials` and uses mode 0600. The real profile is never modified.

The following command is an example for a separately authorized pilot task after scratch preparation and budget approval. Repeat with the frozen baseline and candidate sources and identical task selection.

```bash
node eval/interactive-swe/cli.mjs run \
  --arm full --issue-mode hidden --run-mode plan --limit 3 --confirm-live
```

Freeze and record the actual baseline/candidate source contents, including dirty worktree changes, before each run. A shared git HEAD with different dirty files cannot identify two treatments. Retain original manifests, prompt/config hashes, runtime facts, all session logs, and task artifacts.

### Optional local comparison and pricing inputs

`run` accepts `--comparison-file <file>` and `--prices-file <file>`. Both read local JSON only and validate before the live-confirmation gate. Invalid JSON, unknown closed-schema keys, invalid nested types, or unreadable files fail with the flag and file identified. These options are unavailable on other commands. They never authorize a live run or change a profile.

Comparison JSON requires `schemaVersion: 1`. Optional fields are `variant`, `compatibility`, and `source`. Compatibility accepts `model`, `runtime`, `toolRoster`, `config`, and `delegationPolicy`. Source accepts `pluginHead` and `promptSha256`. The [internal contracts](</Users/flyblue/myProject/dsh-great-plan/eval/interactive-swe/CONTRACTS.md>) list exact nested types. Use different variant labels for baseline and candidate while preserving equal verified compatibility facts. Missing, null, or empty provenance remains unknown and may block paired results. Successful JSON validation alone does not establish a compatible study.

Pricing JSON requires `schemaVersion: 1` and accepts optional `currency`, `prices`, and `simulatorPrices`. `prices` maps explicit `provider/model` routes to per-million-token `inputTokens`, `outputTokens`, `cacheReadTokens`, and `cacheWriteTokens` prices, plus an optional bucket currency. Values may be nonnegative finite numbers or null. Omitted or null prices remain unknown. Supply each child route explicitly and use a shared known currency. No price is inferred from the parent route.

For example, after separately authorized preparation, add both local inputs to the pilot command. The paths below are placeholders for user-supplied files.

```bash
node eval/interactive-swe/cli.mjs run \
  --arm full --issue-mode hidden --run-mode plan --limit 3 \
  --comparison-file /path/to/candidate-comparison.json \
  --prices-file /path/to/prices.json --confirm-live
```

## Metrics and artifacts

Each run records a manifest and per-task metadata, SDK wire frames, questions, session events, plan review, plan text, and citations. Execute runs also capture a patch and official prediction rows. Score and report generation are offline.

```bash
node eval/interactive-swe/cli.mjs score --run <runDir>
node eval/interactive-swe/cli.mjs report --runs <runDir>[,<runDir>...] --out <dir>
```

Report evidence resolution, handoff and assumption coverage, clarification, actual native delegation, failures, and latency alongside usage. Efficiency accounting must cover the root and descendant tree. Retain native usage and its provenance, make unknowns explicit, and keep simulator/judge usage separate. Request bytes and characters are separate measurements. Their counts do not imply billable token counts.

Current `requestSizes` metadata reports full provider requests as unavailable. It retains only submitted user-text length and root system-prompt character samples in UTF-16 code units, with no token estimate. Full provider request payloads and tool-schema bytes are absent from the durable trace.

Use the [internal contracts](</Users/flyblue/myProject/dsh-great-plan/eval/interactive-swe/CONTRACTS.md>) for current schema details and the [validation record](</Users/flyblue/myProject/dsh-great-plan/eval/interactive-swe/VALIDATION.md>) for executed checks and remaining limitations.

## Limits

- Offline tests validate synthetic paths. The migrated scratch profile has not been mounted in this work.
- SDK planning does not exercise Web/TUI dialogs, fresh/compact flows, Settings, or visual behavior.
- Web tools, workflow tools, plugin management, Office, and workspace installation stay disabled in the eval overlay. All comparison arms must share this roster.
- Plan-only quality metrics cannot establish execution success or resolve rate.
- Historical root-only usage and unequal-depth arms cannot establish current whole-tree efficiency gains.
- The simulated user and provider sampling affect results, so keep the simulator fixed and report uncertainty.
