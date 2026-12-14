# AGENTS.md — Great Plan / 卓越计划

Operational guide for AI agents in this repo. Verify with `bash tools/gate.sh` before claiming done; treat every rule here as a constraint unless marked advisory. Detailed records live under `docs/agent/` — read them on demand. This root is deliberately small so it fits the workspace instruction budget.

## Hard Rules

- Don't assume. Unclear → ask. Multiple interpretations → present them, don't pick silently. Simpler approach exists → say so.
- Surgical changes: every changed line traces to the request. No drive-by refactors, reformatting, or dependency additions; match the file's existing style. Remove only orphans YOUR change created; pre-existing dead code → mention it, don't delete.
- Behavior change → failing host test first (in `test/`), then implement until green. Behavior-preserving refactor → gate + existing tests.
- Report outcomes honestly: paste failing gate/test output; never gloss over. A green gate proves parsing and the offline tests only — it does not prove the plugin works in the GUI.
- Client changes are "done" only after the live manual checklist in [manual-checklists.md](docs/agent/manual-checklists.md) (or an explicit statement of which items you could not run). Never claim visual or behavioral success from tests, syntax checks, or installation alone.
- Never write the profile's `package.json` or `cordis.patch.yml`, and don't run pnpm inside `$DSH_PROFILE_DIR`. Install/update only through `plugin_manager` `install_bundle` (target: this package directory for a local checkout, or the published package spec after release).
- Restore user state after manual testing: close sessions you opened, revert temporary model/preset changes, don't leave renamed, archived, or extra sessions behind.
- When a DSH Service method, Event, slot prop, or theme token is uncertain, inspect it (`cordis_inspect_query` `Service`/`Event`/`Slots`/`Theme`, or the owning package README) instead of guessing. The installed Harness is the authority.
- No new session event types and no new Agent tools: this plugin is composition only, built on existing `commands`/`sessionProjections`/`compaction`/session/model/settings services. Its five Config fields are the plugin's own volatile switches backing the Web and TUI Settings pages.
- Don't commit or push unless asked. `0.8.0`; no lockfile and no `node_modules` in this repo.
- Keep `README.md` (English) and `README.zh-CN.md` (Chinese) in sync and true whenever user-visible behavior changes.
- Keep this documentation set true in the same change: when behavior, commands, module ownership, frozen names, or gate facts move, update the matching `docs/agent/` file and the index below.

## Task Navigation (read on demand)

These files are ordinary Markdown (not injected). Index: [docs/agent/README.md](docs/agent/README.md).

| When you need | Read |
|---|---|
| Behavior, execution flows, prompt section, Config/Settings wiring, slot props, client services, styling/locale | [architecture.md](docs/agent/architecture.md) |
| Which file owns what; adding/renaming a module | [module-map.md](docs/agent/module-map.md) |
| Offline suites, fakes, coverage, eval harness | [testing.md](docs/agent/testing.md) |
| Live Web GUI / dsh-TUI verification; what green does not prove | [manual-checklists.md](docs/agent/manual-checklists.md) |
| Install, reinstall, release, linked-root resolution, gate mechanics | [operations.md](docs/agent/operations.md) |
| New chunk/command/locale key/service/manifest recipes and conventions | [maintenance.md](docs/agent/maintenance.md) |
| Frozen names, known limitations, debt and quirks | [known-debt.md](docs/agent/known-debt.md) |
| What was verified when; version/repo/docs-split context | [history.md](docs/agent/history.md) |
| Measured baseline (do not edit the report) | [optimization-report.md](docs/performance/optimization-report.md) |

## Project

DSH Web plugin `@onefl666/dsh-great-plan` ("Great Plan" / 卓越计划) with optional dsh-TUI integration. On Web it adds an **Execution options** entry to the native plan-review card; on dsh-TUI (opt-in) it claims the plan-review request through the public `user-questions/request` waterfall and opens a full-screen scene. Both front doors let the user choose model + reasoning effort and offer three ways to execute:

- **Execute plan** — approve the pending review in the current session.
- **Compact and execute** — run `/great-plan-compact` over the history before the pending plan, then approve. If compaction cannot run (no backend, empty history, failed request, cancellation) the plan is **never approved automatically**: the dialog keeps the failure visible and offers **Retry compaction / Execute anyway / Cancel**.
- **Start fresh and execute…** — stop the current turn, create a new session in the same workspace (agent preset selectable), and send the reviewed plan verbatim as its first prompt together with every real user text sent during the current plan-mode episode, in order and verbatim (blank texts skipped, injected contexts excluded), optionally a budget reminder and Minimal-mode runtime context, ending with the canonical handoff `Plan approved — plan mode exited; carry out the plan starting with your next step.` Instructions and the plan body are never truncated. If the instruction-history read cannot prove the episode is complete (one read call is an 8-page batch, no total page cap; only an exhausted history proves completeness) and the original-instructions switch is on, the preview marks the instructions incomplete, keeps confirm disabled, and offers **Continue reading** (batch limit) / **Retry reading** (failure/stall/unreadable source); neither button sends, turning the switch off executes without original instructions, and nothing partial is ever sent. The old session is stopped after the new message is sent but is kept, not archived.

The native `Approve` / `Request changes` / `View full plan` controls and the plan-review lifetime stay untouched; the plugin only adds one entry to `conversation.plan-review.actions`. The dialog also shows the reviewed plan, **Back to editing** (same as native Discuss), the model search/provider-default effort rows, and a Settings page with per-row reset-to-default.

**Model-facing text is English-only.** Everything the plugin adds to the model's context (plan-mode prompt section and fresh-session first message: intro, budget reminder, instructions heading, Minimal labels, handoff) is a fixed English constant independent of UI locale; only dialog/Settings chrome is translated. User texts and the plan body are carried verbatim.

While plan mode is active (or pending-active) the Host adds the global prompt section `great-plan:plan-evidence` (order `PLAN_POLICY + 2` = 502, after native `plan:status` 501 and before `TEAM_POLICY` 600); it never replaces or copies the native `plan:policy` and is advisory. It asks for clarification of material ambiguities one question at a time, then fixed-depth Team Lead collaboration: at least two parallel exploration subagents with distinct concrete scopes, then one separate independent planning subagent; explorer reports are concise and cited; the lead resolves conflicts and merges duplicates without repeating exploration; the planner gets a self-contained brief (request, constraints, cited findings, resolved conflicts, assumptions) and defaults to a fresh subagent, using `subagent_fork` only when conversation context must be inherited and always restating current-turn facts; the lead verifies evidence and draft and stops when claims are evidenced or marked unverified. All-on guidance stays under 2,000 characters. Tools unavailable → state it and continue alone. It also requires background, an evidence chain, real citations, and an executor handoff.

## Configuration (five frozen Config fields)

Web Settings page `great-plan` shows four switches (all volatile, defaults shown): `injectBrainstormingPrompt` (true), `injectUnlimitedBudgetPrompt` (true), `includeOriginalUserInstructions` (true), `includeMinimalRuntimeContext` (true). The optional dsh-TUI SettingsSection adds `enableTuiIntegration` (false) and exposes the four Web fields. The first two drive the prompt section; the last two drive the fresh-session message; the TUI master gates the optional scene. A Settings write takes effect at the next prompt/execution; new Host fields need a Host restart before the form can write them. Prompt-switch meanings: brainstorming = fixed-depth collaboration paragraph; unlimited budget = neutral reminder; original instructions = completeness-gated original user texts; Minimal context = `<fresh-session-context>` only for the `minimal` preset.

## Build, Install, and Gates

No build step, bundler, or installed dependency: Host files are plain ESM Node modules; Client files are plain browser-module factories served as-is. A local-checkout install links this directory; a registry install is a copy. **Peer resolution rule:** bare `@deepseek-ai/*` imports in the Host half resolve to the running installation only because `package.json` lists them in `peerDependencies` (`@deepseek-ai/schemastery`, `@deepseek-ai/dsh-compaction`, lazily `@deepseek-ai/dsh-user-questions`); an undeclared import fails activation with `ERR_MODULE_NOT_FOUND`. Admission is `engines.dsh: ^0.2.2-rc.3 || ^0.3.0-rc.1` (keep as broad as the code supports). Reinstall only after package identity/manifest changes; ordinary file edits need no reinstall. Restart DSH for Host changes; touch `lib/client.js` (the HMR-polled artifact) and reload for Client changes. Details: [operations.md](docs/agent/operations.md).

- `bash tools/gate.sh` — G-SYNTAX (`node --check` every Host/Client JS) and G-TEST (`node --test test/*.test.js test/host/*.test.js test/client/*.test.js`); exit 0 = green, every case must pass (the gate prints the count).
- `bash tools/gate-eval.sh` — repository-only evaluation-harness gate; independent of the plugin gate.
- **What green does NOT prove:** live Host/Client composition, live prompt assembly/model compliance, real slot props/services/RPC ordering, real compaction/new-session behavior, locale/theme/a11y/layout, install/icon, or the live dsh-TUI scene. Those need the manual checklists; browser automation is unavailable here, so state exactly which items remain unverified.
- Linked-root resolution check and release steps: [operations.md](docs/agent/operations.md). Eval-harness limitations: [testing.md](docs/agent/testing.md).

## Frozen Names (full list: known-debt.md)

Package and Client module id `@onefl666/dsh-great-plan` (also the chunk require prefix); Client chunks `lib/client.js` and `lib/client.{ui,settings,model,preset,actions,panel}.js` with load order `ui+actions` → `settings+model+preset` → `panel` (grouping is load-bearing: later chunks synchronously require earlier ones); slot cell `great-plan-execute-options` (`order: -2`) in host-owned `conversation.plan-review.actions`; Host command `great-plan-compact`; prompt section `great-plan:plan-evidence` at `PLAN_POLICY + 2`; TUI scene `great-plan-execution`, TUI Settings namespace/page `great-plan`, dsh-TUI manifest id `com.onefl666.great-plan`; locale namespace `great-plan`; CSS prefix `gp-`; `sessions.using` source `'greatPlan'`; the five Config fields; Settings entry id `great-plan`. Never rename or re-declare host-owned slots or neighbor prompt sections; never override plan-mode's `section` config. zh/en dictionary copy is product copy: don't "improve" it without a request.

## Current State

Version `0.8.0` (npm `@onefl666/dsh-great-plan`), DSH 0.2.2-rc.3/0.3.x compatible (verified on 0.3.0-rc.2). Final gate 2026-12-14 (Node v24.22.3): `bash tools/gate.sh` 397/397 in 18 files and `bash tools/gate-eval.sh` 202/202, both exit 0. Both READMEs are user-facing and kept in sync. Honest known limitations (compaction never auto-approves on failure; fresh-session multi-client race; TUI ordering differences; instruction-completeness and live-GUI gaps; unverified live paths) and debt are recorded in [known-debt.md](docs/agent/known-debt.md) — preserve them; don't fix frozen names or debt unless asked.
