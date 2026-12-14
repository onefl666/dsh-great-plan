# Verification history and version context

Moved out of the root `AGENTS.md` so the root fits the workspace instruction budget. Read on demand when a fact needs dating or when checking what was actually verified.

## Last verified (DSH 0.3.0-rc.2, 2026-12-14)

2026-12-14, DSH 0.3.0-rc.2 runtime, Node v24.22.3, plugin gate 397/397 in 18 files and eval gate 202/202, both exit 0. No runtime or manifest change was needed for rc2; only the compatibility and verification docs changed.

- **Runtime:** `cordis_inspect` `Runtime.getVersion` = `0.3.0-rc.2`; Host `Config` `include:great-plan` = `status: schema` with five volatile fields (`enableTuiIntegration` default `false`; the four Web switches default `true`); `conversation.plan-review.actions` has `great-plan-execute-options` (`order: -2`) active beside the untouched native entry, and `settings.section` has `great-plan` (`order: 25`) active.
- **Isolated linked-root check:** a new `/tmp` scratch DSH home whose profile links this checkout and declares `@deepseek-ai/dsh-base`, `@deepseek-ai/dsh-web-app` and this bundle was run with the rc2 CLI `--dump-config-schema`. Its `great-plan` row was `status: schema` with all five fields and no Schemastery or `ERR_MODULE_NOT_FOUND` diagnostic; the scratch was deleted. The CLI still exited 1 because stock scratch rows (`cua-runtime` and the five `agent-preset` rows) reported unrelated "unrecognized Loader tree carrier" diagnostics.
- **Real Web smoke (desktop app):** Settings → Great Plan rendered; toggling `includeMinimalRuntimeContext` off persisted, revealed Reset to default, and reset to the default value. The plan-review card showed **Execution options** beside the untouched native actions; the dialog opened and closed, the model and effort views loaded and returned, and **Start fresh** rendered its first-message preview and this-run switches (instructions off: 699 → 484 characters; on: 699). **Back to editing** used the native `pending.dismiss()` path: rc2 returned exit_plan_mode `{approved:false}` with the host text "The user dismissed the plan review to reply in their own words; plan mode remains active.", ended the turn, and kept plan mode active — this is a cancellation, not an approval and not a still-pending question. A resubmitted review then settled through **Execute plan**: exit_plan_mode returned "Plan approved — plan mode exited; carry out the plan starting with your next step.", `plan/mode` became false, and the agent replied `DONE`. The one-off session was archived (the rc2 Web UI exposes archive, not permanent delete) and the Settings test left the default persisted as an explicit `includeMinimalRuntimeContext: true` override.
- **Not run:** real **Compact and execute** success/failure, real **Start fresh** execution/failure/cleanup, live prompt assembly beyond the preview, locale/theme/a11y/layout checks, Host restart/HMR paths, and the live dsh-TUI checklist (dsh-TUI is not installed here). The 0.2.2-rc.3 path remains offline-tested only.

## Previous verified (DSH 0.3.0-rc.1, 2026-12-13, baseline before the docs split)

2026-12-13, DSH 0.3.0-rc.1 runtime, gate Node v24.21.0, 355/355 offline tests at the baseline, `npm pack --dry-run` 27 entries. The 0.8.0 local install is enabled and its Host Config schema plus both Client slot occupants were verified through `cordis_inspect`; the 0.2.2-rc.3 compatibility path is offline-tested only; the Web GUI checklist has not been run on 0.3.0-rc.1; the dsh-TUI live checklist has not run. The `docs/performance/optimization-report.md` baseline commit is `d399ba7`.

## Version and repository context

- Current version `0.8.0`; the manifest's `engines.dsh` admits `^0.2.2-rc.3 || ^0.3.0-rc.1` (verified on 0.3.0-rc.2).
- 0.5.0 renamed the package from `@local/dsh-great-plan` to `@onefl666/dsh-great-plan`; names frozen after publication are listed in [known-debt.md](known-debt.md).
- The 0.8.0 install is a local-checkout link, replacing the earlier registry copy; ordinary workspace edits are live after a Host restart. A reinstall is only needed for package identity or manifest changes.
- This workspace became a git repository on 2026-10-24 (`origin` = `https://github.com/onefl666/dsh-great-plan`, branch `main`); history before that has no rollback. Don't commit or push unless asked.
- 2026-12-13 docs split: detailed architecture, module map, testing, manual checklists, maintenance, known debt, and history moved from the 88,993-byte / 357-line root `AGENTS.md` into `docs/agent/**`; the root is now kept <=12 KiB and is test-enforced (`test/documentation.test.js`). The baseline injection was truncated from 88,993 to 65,143 bytes of the 65,536-byte workspace budget.
- Never claim a measured speedup or live verification that was not run; the measurement baseline and its unverified limits live in [../performance/optimization-report.md](../performance/optimization-report.md).
- Mid-integration snapshots of the 0.8.0 optimisation change: plugin gate 360/360 (355 baseline cases plus 5 `test/documentation.test.js` cases after the docs split), eval-harness gate 182/182. These are not final counts — the root integration reruns both gates after every agent lands.
