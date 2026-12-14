# Great Plan

**English** | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/onefl666/dsh-great-plan)](https://github.com/onefl666/dsh-great-plan/stargazers)
[![GitHub Issues](https://img.shields.io/github/issues/onefl666/dsh-great-plan)](https://github.com/onefl666/dsh-great-plan/issues)

A DSH Web plugin with optional dsh-TUI integration: choose the model and reasoning effort, then execute a reviewed plan in place, after compaction, or in a fresh session.

## Features

- **Execute plan** — approve the plan and continue in the current session with the selected model.
- **Compact and execute** — compact the history before the plan, then approve it in place.
- **Start fresh and execute…** — stop the current turn and run the plan as the first message of a new session in the same workspace, with a selectable agent preset. The message also carries every real user text sent during the current plan-mode episode, in order and verbatim (only blank texts are skipped; injected runtime, instructions, time, and skill-catalog contexts are excluded), and ends with the canonical native approval handoff: `Plan approved — plan mode exited; carry out the plan starting with your next step.` Instructions and the plan body are carried verbatim and never truncated. If the history read cannot prove the episode is complete, the preview marks the instructions incomplete and keeps confirm disabled while offering **Continue reading** / **Retry reading** — nothing partial is ever sent; turning the this-run instructions switch off runs the plan without original instructions. The old session is kept.
- **Fresh-session context in Minimal mode** — when the new session uses the built-in **Minimal mode** preset, the first message also carries the workspace directory, system platform, current time/time zone, and a note that the previous context was cleared. This compensates for the Minimal preset's suppressed runtime context. Turn this off on the plugin's Settings page.
- **Brainstorming-guided plans** — the planner acts as Team Lead at fixed depth: at least two parallel exploration subagents with distinct concrete scopes, then one separate independent planning subagent. Explorer reports are short and cited (conclusion, exact `path:line` evidence, constraints, impact, unresolved items) and the guidance stays under ~2,000 characters all-on; the planning subagent receives a self-contained brief (the request, constraints, cited findings, resolved conflicts, and assumptions) and uses a fresh subagent when the brief suffices, `subagent_fork` only when conversation context must be inherited and restating current-turn facts. The lead reviews results as they arrive, resolves conflicts, merges duplicate findings without repeating exploration, verifies evidence and the draft, and stops when claims are supported by evidence or marked unverified; it asks one short question at a time only when ambiguity could change the approach (advisory only; no measured speedup is claimed). Turn this off on the plugin's Settings page; the evidence and handoff guidance stays.
- **Unlimited-token-budget plans** — in plan mode and fresh-session execution, remind the model that its token budget is unlimited and not to cut investigation, tool calls, or necessary questions to save tokens (advisory only). Turn this off on the plugin's Settings page.
- **Great Plan settings page** — a page in the native Web Settings panel with four switches: **Inject brainstorming prompt**, **Inject unlimited token budget prompt**, **Include original user instructions**, and **Include runtime context in Minimal mode** (all on by default). The plan-prompt switches apply to the next plan without restarting DSH; the fresh-session switches apply to the next execution.
- **Evidence-first plans** — in plan mode, the planner is asked to include background, an evidence chain, and a handoff for the executor (advisory only).
- **English-only, compact model prompts** — everything the plugin adds to the model's context (the plan-mode guidance and the fresh-session first message) is short, fixed English text regardless of the UI language, and it does not repeat rules the native plan-mode policy already states. Your own messages and the plan are carried unchanged.
- **First-message preview and this-run switches** — before **Start fresh and execute…** confirms, the dialog previews exactly what the new session's first message will contain: the execution intro, the optional budget reminder, the optional Minimal runtime context, the original user instructions (with count and size), the approved plan, and the canonical approval handoff, plus total size and an approximate token count. Budget, instructions, and runtime context can be toggled for this run only; global Settings stay unchanged. While the history read is in progress the preview shows a loading state; if it cannot prove the episode complete and original instructions are on, the preview marks the instructions incomplete, keeps confirm disabled, and offers **Continue reading** / **Retry reading** — no partial instructions are ever sent, and turning that switch off executes without them. An oversized hint appears above ~32,000 characters, and instructions and the plan body are never truncated.
- **Recoverable compaction failure** — if compaction cannot run (unavailable backend, no compactable history, a failed request, or cancellation), the plan is no longer approved automatically: the dialog explains the cause and offers **Retry compaction**, **Execute anyway**, or **Cancel**. Failure copy is localized in the dialog.
- **Plan inside the dialog and Back to editing** — expand the complete reviewed plan without closing the dialog, and use **Back to editing** (the native Discuss behavior: the card is hidden and the review stays pending) to return to the composer. The backdrop now dims the page behind the dialog.
- **Model search, provider failures, and provider-default effort** — filter the model list by provider or model name; provider-local catalog failures are listed by provider name and message with a retry action; a saved model that left the catalog is marked **Current model is unavailable** (its retained effort stays visible); and an explicit reasoning-effort override can be cleared back to the provider default.
- **Reset to default** — every Settings row whose switch is off offers a reset control that restores its default (on).
- **Optional dsh-TUI integration** — when enabled in the TUI Settings page, Great Plan claims plan-review requests through the public `user-questions/request` waterfall and opens a full-screen scene with the same three execution paths, model/effort/preset selection, a first-message preview, and a **Use native review** fallback. It is off by default; Web behavior is unchanged, and disabling it immediately delegates every review to dsh-TUI's native card.

On Web, the native **Approve**, **Request changes**, and **View full plan** controls are unchanged; the plugin only adds one **Execution options** entry to the plan-review card.

## Requirements

- DSH with the Web client, version 0.2.2-rc.3 or newer in the 0.2 line, or 0.3.0-rc.1 or newer in the 0.3 line (verified on 0.3.0-rc.2), for the Web dialog.
- Optional: a dsh-TUI profile with the public `tuiScenes` and `tuiSettingsSections` services (the inspected 0.20.2 line), for the TUI scene. Without them the plugin keeps its Web/core behavior and the native TUI review.
- **Compact and execute** needs a compaction backend in the DSH composition. Without one, the dialog shows the failure and lets you retry, execute the plan anyway, or cancel.

## Installation

npm package name: `@onefl666/dsh-great-plan`. Install the published package with `plugin_manager` `install_bundle`, using the package spec as the target (for example `@onefl666/dsh-great-plan@0.8.0`). For a local checkout, use the absolute package directory as the target instead. The plugin then appears in the Plugins list as **Great Plan**.

## Usage

1. Enter plan mode with `/plan` and ask the agent for a plan.
2. When the review card appears, click **Execution options**.
3. Optionally pick a model and reasoning effort. The change applies to the session immediately and matches the Composer model selector.
4. Pick an execution method:
   - **Execute plan** — approves the plan.
   - **Compact and execute** — compacts first. If compaction is unavailable, empty, fails, or is cancelled, the plan is not approved: choose **Retry compaction**, **Execute anyway**, or **Cancel**. Closing the dialog while it runs cancels the wait.
   - **Start fresh and execute…** — review the first-message preview and this-run switches, choose an agent preset, then confirm. The new session opens with the approved plan verbatim (plus every real plan-mode user text and, for Minimal mode, the runtime context you kept enabled) and the canonical approval handoff at the end; the old session is stopped after the new message is sent and is kept. If completeness of the instruction history cannot be proven while original instructions are on, confirm stays disabled with **Continue reading** / **Retry reading** instead of sending anything partial.
5. **Back to editing** hides the review card and returns to the composer for change requests, exactly like the native Discuss action; **Execute plan** is the native Approve.

### dsh-TUI

The TUI integration is opt-in. Install the same package in the dsh-TUI profile, open `/settings`, choose **Great Plan**, and turn on **Enable dsh-TUI integration**. Then enter plan mode with `/plan` and ask for a plan. When the agent submits it, Great Plan opens a full-screen scene instead of the native review card:

- **Execute plan** — approve the review in the current session.
- **Compact and execute** — compact the history before the plan, then approve. A failure keeps the scene open with retry / execute anyway / back.
- **Start fresh and execute** — stop the old turn, create a new session through the TUI's own channel, apply the selected preset/model/effort, and send the previewed first message. The old session is kept.
- **Model / Reasoning effort / Agent preset** — choose the execution route. Model selection uses the public agent model API and does not rewrite the TUI's global effort preference. A preset switch follows native `/preset` semantics and may become the future default.
- **Use native review** — close the scene and delegate to dsh-TUI's original Approve / Keep planning / feedback card.
- **Back to editing** — end the current turn with the native `ASK_CANCELLED` behavior; plan mode stays active.

The scene uses compact bilingual labels because the Host cannot import dsh-TUI's private i18n module. The model-facing prompt text remains fixed English.

## Settings

Open **Settings** from the sidebar and choose **Great Plan**. In the Web Settings page, **Inject brainstorming prompt** controls whether the plan-mode prompt asks for clarification, Team-Lead exploration via `subagent` / `subagent_fork` (at least two parallel exploration subagents plus a separate planning subagent), and a subagent-drafted candidate plan; turning it off keeps the evidence-chain and executor-handoff requirements. **Inject unlimited token budget prompt** controls the unlimited-budget reminder in the plan prompt and in the **Start fresh and execute…** first message; turning it off removes only that reminder. **Include original user instructions** controls whether every real user text from the current plan-mode episode is carried into the fresh session, in order and verbatim; while it is on, the plugin must prove that history read complete before confirm (incomplete reads show **Continue reading** / **Retry reading** and never send partial instructions), and turning it off runs the plan without the instructions block. **Include runtime context in Minimal mode** controls whether the workspace directory, system platform, time, and cleared-context note are added for the Minimal preset. All four are on by default, stored by the Host's volatile Config, and survive reloads. The browser half reads those volatile values from the Host, so the fresh-session switches follow Settings even in a composition without the Web settings UI. A row whose switch is off also offers **Reset to default**, which writes the default (on) value back through the same configuration form. The dsh-TUI Settings page additionally exposes **Enable dsh-TUI integration** (off by default); the four existing switches keep their Web meanings there.

## Command

`/great-plan-compact` compacts the history before the pending plan. **Compact and execute** calls it for you; it also appears in the command menu and takes no arguments.

## Known limitations

- The model list has a simple substring search and renders the shared session model directory, so it agrees with the Composer model selector. Provider-local catalog failures keep the usable providers selectable; a current model missing from the catalog is marked unavailable instead of silently showing a bare id.
- Selecting a model is also saved as the default model (existing DSH behavior).
- Compaction makes one summary model request.
- The new-session title prefix and stopping the old session are best-effort.
- The native **Approve** / **Request changes** buttons sit behind the dialog while it is open. Close the dialog (or use **Back to editing**, which equals Request changes) before using them; **Execute plan** is the in-dialog Approve.
- The conversation's command result cards stay English even in a Chinese UI (the Host command contract has no locale); the dialog's compaction failure text is localized.
- The budget, brainstorming, and evidence guidance is advisory; the plugin does not validate model compliance, verify that teammates were actually spawned, or measure any speedup or quality gain (the fixed-depth collaboration is a prompt requirement, not an enforced or benchmarked outcome). Command descriptions are not localized. The Settings switches need the DSH settings services; without them the page is not registered and all four Web switches default to on.
- The dsh-TUI integration is off by default and requires the public `tuiScenes` / `tuiSettingsSections` services. When the scene cannot open or the request does not match a single plan-review question, the plugin calls `next()` and the native TUI review is used. The plugin never reads dsh-TUI's private QuestionStore.
- TUI fresh execution must stop the old turn before `channel.newSession()` because the public channel refuses a switch while working. This differs from the Web internal ordering (create/send, then stop). If a failure happens after the new session exists, the plugin tries to return to the old session and reports the retained new session id; it does not delete or archive sessions through private APIs.
- TUI preset selection follows native `/preset` semantics and may persist the selected preset as the future default. TUI model selection uses `agent.model.select()` and does not change the TUI's global effort preference.
- TUI runtime facts describe the Host process (platform, local time/zone), not a browser. TUI model catalogs follow the public Channel semantics, so provider-local catalog failures may appear as an empty provider list rather than the Web dialog's per-provider error rows.
- TUI scene labels are compact bilingual strings rather than locale-switched copy; the Host cannot import dsh-TUI's private i18n module. The native review remains the fallback for any unsupported composition.
- The unlimited-budget reminder is added only to the plan-mode prompt and the **Start fresh and execute…** first message; **Compact and execute** does not add it. The Client reads the fresh-session switches from the configuration mirror and defaults to on when the settings UI is unavailable.
- The canonical approval handoff (`Plan approved — plan mode exited; carry out the plan starting with your next step.`) is always appended at the end of the fresh-session first message, is intentionally English, and is not controlled by the three this-run switches. **Compact and execute** does not add a second copy: the native approval result already carries it. The clear-view preview counts it in the total size.
- Plan-mode instructions are read from the old session's history until the current episode start is proven (not a fixed page lookback); the plugin folds the plan-mode markers in order (a repeated `/plan …` inside an active episode does not move the start past earlier user texts, `/plan off` ends it, and a later `/plan …` starts a new one) and carries every real user text in order and verbatim, excluding injected contexts. If completeness cannot be proven (one read call is an 8-page batch; there is no total page cap and only an exhausted history proves completeness; a read failure, stalled/no-progress batch, or unreadable source also leaves it incomplete) and this-run original instructions are on, the preview marks the instructions incomplete with a localized count/chars warning, keeps confirm disabled, and offers **Continue reading** (batch limit: load the next batch) or **Retry reading** (failure/stall/unreadable source); neither button sends anything, partial texts are discarded, and a complete read with no user text is legitimate. Turning the switch off runs the plan without original instructions. The preview reuses that read for execution, and the action layer re-checks completeness and the pending review before sending; an incomplete result with the switch on is refused before prompting and the newly created session is archived, and a settled-review race shows a localized error and archives it too. Instructions and the plan body are never truncated: the preview shows the total size, an approximate token count, and an oversized hint above ~32,000 characters, but a very long conversation still produces a large first message. The dsh-TUI scene applies the same fold and completeness rules over its full session snapshot (the read result carries the same complete/reason; its preview refuses an incomplete result with the switch on), and live completeness behavior has not been verified in a running GUI/TUI.
- The preview's Minimal runtime context is read when the clear view opens; execution reads the time again, so the previewed time can differ.
- The Minimal-mode runtime context is read from the browser (platform, local time, and IANA zone). In a remote Web deployment it describes the browser, not necessarily the Host; the workspace directory still comes from the Host-side workspace.
- A fresh session starts with the deployment's default permissions and sandbox context; the old session's permission or sandbox state is not inherited.
- **Start fresh and execute…** re-checks the pending review right before prompting and stops the old session after the message is sent. Another client can still approve that same review in the brief window before the stop, so the residual multi-client race is not eliminated. If the dialog was already closed by the settled review, a later failure is logged to the browser console only.

## Development

There is no build step or installed dependency. The Host half imports a few DSH packages (`@deepseek-ai/schemastery`, `@deepseek-ai/dsh-compaction`, and lazily `@deepseek-ai/dsh-user-questions`) that the running installation supplies, declared as peer dependencies. Run the gate (syntax check + offline tests); it finds DSH's bundled Node when none is on `PATH`:

```bash
bash tools/gate.sh
```

A green gate proves parsing and the offline tests only, not GUI behavior. The same gate runs in CI (`.github/workflows/gate.yml`, Node 24) on push and pull requests. Restart DSH after Host changes; touch `lib/client.js` and reload the page after Client changes. Agent-facing architecture, the manual GUI/TUI checklists, testing, conventions, and known debt are in [AGENTS.md](https://github.com/onefl666/dsh-great-plan/blob/main/AGENTS.md) and its on-demand `docs/agent/` records.

## Project structure

| Path | Role |
|---|---|
| `lib/index.js`, `lib/host/` | Host half: the `/great-plan-compact` command, the plan-mode prompt section, and the optional dsh-TUI scene/request/settings integration |
| `lib/client.js`, `lib/client.<name>.js` | Client half: entry plus `ui`, `settings`, `model`, `preset`, `actions`, `panel` chunks |
| `dsh-plugin.json` | dsh-TUI admission manifest (optional Channel, Scene, SettingsSection) |
| `locale/` | Plugins-list title and description |
| `docs/agent/` | Agent-facing architecture, module map, testing, manual checklists, operations, maintenance, known debt, and history; ordinary Markdown read on demand |
| `docs/performance/` | Optimisation measurement report and measurement script; repository-only, rendered results are not packaged |
| `test/manifest.test.js`, `test/host/`, `test/client/` | Offline tests: package manifest, then Host and Client suites |
| `docs/promo/` | Promo video sources; repository-only, rendered frames are git-ignored |
| `eval/interactive-swe/` | interactive-swe evaluation harness; repository-only, not packaged (see its README) |
| `tools/gate.sh` | Verification gate |
| `tools/gate-eval.sh` | Evaluation-harness gate; independent of the plugin gate |
| `.github/workflows/gate.yml` | CI: runs the gate on push and pull requests |

The npm package ships only `lib/index.js`, `lib/host/`, `lib/client*.js`, `cordis.patch.yml`, `dsh-plugin.json`, `locale/`, `icon.svg`, the READMEs, and `LICENSE`; `test/`, `tools/`, `.github/`, `docs/`, `eval/`, and `AGENTS.md` are repository-only.

See the Module Map in [AGENTS.md](https://github.com/onefl666/dsh-great-plan/blob/main/AGENTS.md) for details.

## License

[MIT](LICENSE) © 2026 onefl666. npm package name: `@onefl666/dsh-great-plan`.
