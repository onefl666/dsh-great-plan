# Evaluation protocol for interactive-swe

## Status and objective

This revision defines an equal-depth baseline/candidate comparison for the DSH 0.3.0-rc.1 migration. No migrated live run or paid evaluation was executed. The historical three-arm smoke remains historical context. It cannot support a current efficiency or quality gain claim.

The question is whether the candidate reduces full-tree request and usage cost while retaining evidence quality, decision-complete handoff, clarification behavior, and required delegation depth. Plan-only scores remain proxies. Resolve rate requires a separate official execution evaluation.

## Comparison design

| Dimension | Requirement |
|---|---|
| Primary treatments | Frozen baseline `full` and candidate `full` sources |
| Delegation | Both use at least two parallel exploration subagents with distinct concrete scopes and one separate independent planning subagent |
| Model route | Same provider, model, reasoning effort, and token ceiling for root and corresponding descendants |
| Runtime | Same DSH version, Node/runtime build, tool roster, profile defaults, and SDK behavior |
| Workload | Same task ids, dataset hash, base commits, issue mode, review policy, simulator, and answer cap |
| Intended differences | Recorded source and prompt fingerprints, including dirty contents |
| Pairing | Same instance id, with compatible provenance and complete required artifacts |
| Order | Record actual order and seed, and alternate treatment order across tasks when scheduling permits |
| Review | Plan-only reviews cancelled with the native cancellation payload |

Existing `native` and `evidence` arms remain diagnostic ablations. `native` disables the plugin row. `evidence` disables brainstorming while retaining evidence/handoff and budget text. Their lower delegation depth prevents using them as the headline equal-depth baseline.

All enabled plugin arms restate five volatile fields. TUI integration stays false. The four prompt/fresh switches stay true in `full`, and only brainstorming is false in `evidence`. Both primary treatments use the same native standard subagent tools and shared task board. The overlay sets `agent-team.defaultEnabled: true` for new scratch roots and supplies no configuration to `tool-agent-team`.

## Staged samples and authorization

| Phase | Sample | Purpose | Authorization |
|---|---|---|---|
| Offline verification | Synthetic fixtures and tests | Schema, tree discovery, accounting, profile validation, paired guards | Covered by implementation |
| Pilot | Three paired tasks | Verify live composition, native delegation, tree completeness, quality, and measured cost | Requires explicit live budget authorization and `--confirm-live` |
| Paired evaluation | Twenty task pairs | Estimate efficiency differences with uncertainty and quality checks | Requires later separate budget authorization after pilot review |
| Expanded or execution study | Separately specified sample | Broader inference or official resolve rate | Separate protocol and budget |

Select pilot and later tasks deterministically from the pinned batch-1 ids, stratified by repository and difficulty where practical. Record exact ids and hashes. Retain the same ids in both treatments. Do not treat a three-task pilot as an effect estimate. Do not silently expand to the former 100-task protocol.

## Measurements

### Quality and behavior

- Citation resolution checks file existence and line bounds at the task base commit. A basename resolves only when uniquely matched. Ambiguous and out-of-bounds references remain explicit.
- Handoff coverage includes background, evidence, next steps, tests/acceptance, and assumptions/risks. Keyword scores require qualitative artifact review during the pilot.
- Clarification counts exclude plan-review exchanges. Record asks, questions per batch, answers, cap hits, and over-asking on complete issues.
- Delegation uses standard `subagent` and `subagent_fork` events and tool calls, with legacy records decoded for historical artifacts. Record parallel exploration evidence and a separate planning role. Missing or uncertain role evidence stays explicit.
- Arm marker integrity is required. Actual tool availability and required delegation are checked per task.
- Report plan submission, failures, task latency, and time to final plan. Efficiency improvements require retained quality and required depth.

### Efficiency and accounting

- Discover the root and descendant tree from durable lifecycle/catalog evidence. Shared task-board roster history alone cannot prove the active tree.
- Measure root and descendants separately and aggregate the complete tree. A missing, unreadable, or ambiguous descendant log makes coverage incomplete. Never convert that missing contribution into zero.
- Preserve provider-native usage fields, raw values, and provenance. Unknown token components remain null or explicitly unknown. Document whether cache counts are included within input usage before interpreting totals.
- Record request bytes, characters, messages, and tool-schema measurements separately from provider tokens. Request-size measurements may diagnose repeated context but cannot establish billed cost.
- The current durable trace lacks complete provider request payloads. Its request-size metadata therefore reports unavailable and preserves only submitted-user and root-system text character samples, with no token estimate. Full request and tool-schema measurements remain unverified.
- Retain request/tool latency and failure data where available. Simulator and judge usage are separate from the agent tree.
- Preserve full-task retry history in append-only attempt records. Cumulative accounting includes failed attempts and their measured cost. Current-attempt usage is reported separately. Missing failed-attempt usage or prices remain unknown.
- The task input is identical in every arm: `/plan <issue>` followed by the fixed closing requirement to submit the plan with `exit_plan_mode`. It is recorded as part of the input, never as a treatment.
- Record source, prompt/config, model/effort, runtime, task, and measurement fingerprints. A dirty checkout needs a content fingerprint.

The [contracts](</Users/flyblue/myProject/dsh-great-plan/eval/interactive-swe/CONTRACTS.md>) define implemented versioned fields. Unavailable measurements stay explicitly unavailable.

## Analysis and compatibility guards

Pair only tasks with matching workload and compatible model/effort/runtime/tool configuration and measurement semantics. The baseline/candidate source difference is intentional and recorded. Different source fingerprints alone do not invalidate the treatment comparison. Unknown provenance, incomplete trees, incompatible usage semantics, and unequal delegation depth prevent a headline efficiency claim.

Report included pairs and every exclusion reason. Keep per-arm failures and incomplete coverage visible alongside complete-case comparisons. Never zero-fill missing usage or tasks. Use paired mean differences with seeded percentile bootstrap intervals for continuous metrics and exact McNemar results for binary outcomes. Report sample size and uncertainty. No composite score replaces the component metrics.

At pilot review, inspect actual plans and all three delegated roles in both treatments. For a later study, compare quality and failure rates together with whole-tree usage and latency. A reduction that comes from omitting required exploration or planner work fails the study design.

## Stop rules

Pause a live batch when any required tool or arm marker is missing, the profile/schema differs from the frozen setup, the dataset/task set changes, tree coverage is incomplete, usage/provenance is incompatible, required delegation is absent, infrastructure failures exceed 20%, or the authorized cost ceiling would be exceeded. Preserve artifacts and report the concrete cause. Resume only after the cause is understood and the unchanged study remains authorized.

## Safety and reproducibility

All scratch state lives below `GREAT_PLAN_EVAL_CACHE`, normally `~/.cache/great-plan-eval`. Never write real profiles. Credential copying is explicit and restricted to scratch homes. Model execution requires `run --confirm-live` plus green preflight, a route, simulator, credentials, and separate budget authorization. Offline implementation makes no model or network requests.

The dataset declares no license. Keep raw issues, parquet/JSONL, and worktrees in the local cache and do not redistribute them. Untrusted task text remains data. Web/workflow/plugin-management tools stay disabled. Sandbox approvals fail closed.

Record source fingerprints, dirty contents, model and reasoning effort, runtime version, profile/config/prompt hashes, tool roster, dataset/task hashes, order, seed, simulator, review policy, timestamps, all tree logs, native usage, and measurement coverage. Preserve historical reports unchanged so they remain auditable.

## Non-claims

No current savings or quality gains have been measured. The historical smoke used unequal-depth arms and legacy accounting. Offline green checks do not prove live profile composition, model compliance, GUI behavior, or resolve rate.
