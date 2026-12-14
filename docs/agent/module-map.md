# Module Map

Path-by-path ownership map. Read on demand when you add, rename, or move a module,
or when you need to know which file owns a behavior. Semantics live in
[architecture.md](architecture.md); packaging rules in [operations.md](operations.md).

| Path | Purpose |
|---|---|
| `lib/index.js` | Host entry: re-exports `Config` and `apply`; the DSH Loader reads both exports here. |
| `lib/host/apply.js` | `apply(ctx, config)`: registers `/great-plan-compact` with `commands`, the evidence prompt section with `systemPrompt`, `settings.configure({ auto: false })`, and the optional dsh-TUI scene/listener/settings integration. |
| `lib/host/config.js` | Schemastery `Config` with five volatile switches: `enableTuiIntegration` (default off), `injectBrainstormingPrompt`, `injectUnlimitedBudgetPrompt`, `includeOriginalUserInstructions`, `includeMinimalRuntimeContext` (all default on); the first two prompt switches feed the Host section, the last two the Client fresh prompt, and the TUI master gates the optional scene. |
| `lib/host/plan-compaction.js` | Command factory, validation, `Object.hasOwn`-guarded failure mapping, per-agent `resolveCompactionService` (preset → agent context → host plane), exported static messages (`USAGE`/`FAILURES`/`MESSAGES`); re-exports `EXIT_PLAN_MODE_TOOL`. |
| `lib/host/plan-range.js` | Pure plan-compaction range selection (`selectPlanCompactionRange`), canonical `EXIT_PLAN_MODE_TOOL`, `exit_plan_mode` precondition, and the PTC nested-dispatch detection (`run_code` + unsettled `tool/ptc-dispatch-start`). |
| `lib/host/plan-evidence.js` | Global `great-plan:plan-evidence` prompt section: order resolution (`PLAN_POLICY + 2`, fallback 502), `readPlanModeActive` plan-state resolution (agent-scoped `planMode` → host `planMode` → `readPlanProjection` → inactive), budget + brainstorming + evidence/handoff composition (all-on constant fast path), config-driven switch reading. |
| `lib/host/plan-state.js` | Shared plan-state reader: `supportsPlanProjection` and `readPlanProjection`, preferring the `getProjections` read since 0.3.0 (re-checked on 0.3.0-rc.2) and falling back to the 0.2.2 `snapshot`; a throwing read propagates to its caller. |
| `lib/host/fresh-prompt.js` | Host twin of the Web fresh-prompt assembler: fixed English constants, plan-mode instruction folding from the full session snapshot, Host runtime facts, Minimal context, preview blocks, title, Config readers. |
| `lib/host/tui-actions.js` | TUI review controller: request validation/claim, one-shot deferred, approve/dismiss/delegate/abort, compact, model selection, fresh execution ordering/cleanup, scene-unmount fallback, dispose. |
| `lib/host/tui-scene.js` | Full-screen scene component over injected React/ui/channel: plan scroll, root actions, model/effort/preset views, fresh preview and this-run switches, compact failure recovery, bilingual labels. |
| `lib/host/tui-integration.js` | Optional TUI registration: scene + prepended request listener + SettingsSection, duplicate/missing-service containment, effect cleanup. |
| `lib/client.js` | Client entry: ModuleLoader factory, zh/en dictionaries, locale/style effects, preset store, fresh-prompt/preview switch reader, slot registration, three-wave chunk loader, test-only `testSurface`. |
| `lib/client.ui.js` | CSS (tokens, `.gp-*`, dimmed backdrop), store helpers, icons, primitives (`Button`, `SelectRow`, `StaticRow`, `Checkbox`, radio-aware `ListRow`), `Dialog` (portal, anchoring, focus trap, blocked-Escape consumption, `busy`/`aria-busy`). |
| `lib/client.model.js` | Model-directory state reading (including provider failures, `routable`, and `retainedEffort`), labels, model search (`filterModelGroups`), model/effort list views with always-present provider-default effort and radiogroup semantics. |
| `lib/client.preset.js` | Agent-preset store (`idle/loading/ready/unavailable/error`, inflight dedupe) and preset list view (radiogroup); the panel subscribes through `ui.useStore`. |
| `lib/client.actions.js` | Shared fresh-prompt assembler (`composeFreshPrompt`/`describeFreshPrompt`) with the canonical approval-handoff suffix, `formatRpcFailure` for safe RPC failure text, plan preview, instruction reader (metadata + abort + `complete`/`reason` batch pagination), approve/compact/dismiss/fresh-session operations, `ActionError` + error codes, compact failure mapping/`COMPACT_MESSAGE_KEYS`, runtime facts + cached `Intl` formatters, hardened fresh-session ordering/cleanup. |
| `lib/client.panel.js` | `ExecutionTrigger` + `ExecutionDialog` state machine, view routing, plan section + Back to editing, compact-failure retry/proceed/cancel, clear-view preview + this-run switches + abortable instruction read, focus-on-view-change, busy/abort handling. |
| `lib/client.settings.js` | `settings.section` page body: hook-free wrapper + `GreatPlanForm`, four Web switches plus per-row reset-to-default over the shared configuration form, with loading/unavailable/read-only/error states and `aria-describedby`; `readSyncedSwitch`/`readFreshPromptSwitches` read the synced volatile Config first and the mirror second. |
| `locale/en.json`, `locale/zh.json` | Plugin listing `meta.title`/`meta.description` only — not runtime copy. |
| `icon.svg` | Plugin icon (SVG, inside the package, < 256 KiB). |
| `cordis.patch.yml` | Host bundle patch inserting row `great-plan`. |
| `dsh-plugin.json` | dsh-TUI admission manifest: optional `Channel`, `Scene` and `SettingsSection` contributions, version aligned with `package.json`. |
| `package.json` | Manifest: `main` (`lib/index.js`), `exports` (`.` → `lib/index.js`, `./client` → `lib/client.js`), `files` (runtime entries `lib/index.js`, `lib/host/*.js`, `lib/client.js`, `lib/client.*.js`, plus `dsh-plugin.json`), `engines.dsh` (`^0.2.2-rc.3 || ^0.3.0-rc.1`, the admission range), `peerDependencies` (Host imports supplied by the installation, mirroring that range for the two DSH packages), `dsh.bundle.patch`, `dsh.client`, npm metadata (`publishConfig`, `author`, `keywords`); version `0.8.0`. |
| `test/manifest.test.js`, `test/host/*.test.js`, `test/client/*.test.js` | Offline Node tests grouped by package half (see **Host Tests**). |
| `tools/gate.sh` | Verification gate (see **Gate**). |
| `eval/interactive-swe/` | interactive-swe evaluation harness (repository-only, not packaged): dataset fetch/normalize, SDK runner, simulated user, session-log scoring, report; see its README/PROTOCOL/VALIDATION. |
| `tools/gate-eval.sh` | Evaluation-harness gate: `node --check` plus `node --test eval/test/*.test.mjs`; independent of the plugin gate. |
| `docs/promo/` | Promo video sources; repository-only, not packaged; `docs/promo/out/` is git-ignored. |
| `.github/workflows/gate.yml` | CI: runs the gate on push and pull requests with Node 24. |
