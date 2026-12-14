# Maintenance recipes and conventions

Change recipes and conventions. Read on demand before adding a chunk, command, locale key,
Host service import, manifest change, or structural change, and before changing behavior
whose tests/docs must move with it. Frozen names first: [known-debt.md](known-debt.md).

## Conventions (new code only; never mass-rename legacy)


- Plain modern JavaScript, 2-space indentation, semicolons, single quotes; match the surrounding file. Host files are ESM; Client chunks are ModuleLoader factories and must not use `import`/`export` — use `require`/`require.async` and package-qualified ids.
- Naming: components `PascalCase`; functions/variables `camelCase`; module constants `UPPER_SNAKE` (`NS`, `CSS`, `STYLE_ID`); CSS classes `.gp-*`; locale keys dot-namespaced (`panel.*`, `clear.*`, `preset.*`, `error.*`).
- Chunk files are flat inside `lib/`, siblings of the client entry `lib/client.js`, and named `client.<name>.js` (test-enforced). New runtime files must be listed in `package.json` `files` (`lib/index.js`, `lib/host/*.js`, `lib/client.js`, `lib/client.*.js`; `exports` for new public resources). A new chunk also needs its `require.async` load (and sibling `require` edges) in `lib/client.js`, the fake registries in the Client tests (`client-wiring`/`client-render`/`client-e2e`), the chunk-graph invariant in `test/integrity.test.js`, and the README project-structure tables.
- Every visible string goes through `t(...)`; add both `zh` and `en` keys in the same edit; keep placeholder names (`{message}`) identical. Command descriptions are not localizable (known limitation).
- Model-facing prompt text never goes through `t(...)`: keep it as fixed English constants (`lib/host/plan-evidence.js`, `lib/client.actions.js`), terse and free of restated native policy; `client-locale.test.js` asserts the former prompt keys stay out of the dictionaries.
- Host user-visible failures that the Client surfaces: export each static message constant from its Host module, mirror the exact string in `COMPACT_MESSAGE_KEYS` with a `compact.error.*` key in both dictionaries, and keep the cross-side test green; dynamic messages fall back to English by design.
- Command failures that keep the dialog open are UI state (e.g. `compactFailure`) rendered as a persistent `WarningBox` with explicit user choices — never auto-approve after a failure or swallow the reason.
- `lib/client.js` returns a test-only `testSurface` next to `inject`/`apply`; the Loader ignores unknown factory-return keys, so keep it test-only (never read it from `apply` or a chunk).
- New views/states must move focus to the dialog title, keep radiogroup/checkbox/switch semantics and `aria-busy`, keep ≥24px touch targets, and abort their in-flight work on close.
- Styles live in `lib/client.ui.js` and only reference host tokens; keep `prefers-reduced-motion` and `:focus-visible` handling; don't add literal colors to chrome (artwork excepted). A dimmed layer must use `color-mix` over host tokens, not a literal color.
- Host failure handling returns `{ kind: 'error', text }` with actionable text, maps stable error codes, and forwards `signal`; never throw for expected failures.
- Client failure handling catches at the UI boundary, shows `ErrorText`/`WarningText`, keeps the dialog usable, and logs best-effort cleanup failures as `console.warn('great-plan: ...')`.
- No new session event types and no new Agent tools. The only configuration is the plugin's own volatile Config switches for its Settings page; never edit another plugin's Config, and never write the profile yourself. Keep unload clean: effects dispose the stylesheet and dictionary, and the plugin writes nothing to the profile.
- Tests: cover every new pure function or wiring change in `test/`; no new dependencies; deterministic and offline.

## Sync Checklists


**New Client chunk** (order matters):
1. Add `lib/client.<name>.js` (a sibling of `lib/client.js`) with `window.__ModuleLoader__.load({ id: '@onefl666/dsh-great-plan', chunk: 'client.<name>.js', factory })`.
2. Add it to `CHUNK_WAVES` in `lib/client.js` (a wave may hold it only if everything it requires synchronously materializes in an earlier wave or the same wave); siblings require it as `require('@onefl666/dsh-great-plan/client.<name>.js')`.
3. Update the fake module registries in `client-wiring.test.js`/`client-render.test.js`/`client-e2e.test.js` (and `client-actions.test.js` if materialized there); `test/integrity.test.js` derives the chunk/wave/sync-require graph. Keep the chunk-naming manifest test and the three-wave wiring assertions green.
4. Update "Project structure" in both READMEs (`README.md`, `README.zh-CN.md` 项目结构) and the [Module Map](module-map.md).

**New dialog view or step**:
1. Extend the `view` union and `titles` map in `lib/client.panel.js`; define the back target and blocked/busy behavior; a failure that keeps the dialog open is a state with a persistent `WarningBox` and explicit buttons, not a toast or an auto-continue.
2. Reset its state on unmount; abort in-flight work (its own AbortController); gate state on `aliveRef`; move focus to the dialog title on entry.
3. Add zh/en keys; keep dictionary key sets identical.
4. Extend `client-render.test.js` and `client-e2e.test.js` (real actions over a fake transport) and run the manual GUI checklist.

**New locale key**:
1. Add the same key to both dictionaries in `lib/client.js`.
2. Format placeholders through `t(key, { ... })`; never concatenate translated fragments.
3. Only listing metadata (`meta.title`/`meta.description`) belongs in `locale/*.json`.
4. Add the key to `RELEASE_KEYS` in `client-locale.test.js` when it is part of a release's inventory.

**New Host command** (only when `/great-plan-compact` cannot be reused):
1. Factory in `lib/host/<name>.js`; register it from `lib/index.js` inside `ctx.inject(['commands'], ...)` with a lowercase kebab-case name.
2. Validate `rawInput` (treat a non-string as no arguments); return `{ kind, text }`; map stable error codes; test in `test/` with fake session/projection/compaction.
3. Export every static user-visible message as a constant; if the Client surfaces it in a dialog, add the exact-string → locale-key mapping (see `COMPACT_MESSAGE_KEYS`) and a cross-side test.
4. Never answer the review or append session events; keep approval in the Client.
5. Document it in both READMEs ("Command" section) — commands are user-visible.

**Service or dependency change**:
1. Add the service to the plugin-level `inject` array in `lib/client.js` (or `ctx.inject` in the Host). Keep optional services optional with graceful degradation — a UI-only capability that the plan-review entry must not depend on belongs in `ctx.inject(['<service>'], scope => ...)`, never the plugin-level array.
2. Update the fake `ctx` in `client-wiring.test.js` and assert the new wiring, including late arrival for optional services.
3. Read the owning package README / inspect the Service and Event definitions before relying on a method; never add `@deepseek-ai/*` to `dependencies` — declare every bare Host import in `peerDependencies` so DSH's runtime resolution supplies the installation copy (see **Build & Install**), and keep `@deepseek-ai/dsh-*` ranges compatible with the running runtime.
4. For a new Host package import, import lazily, catch failure, and surface actionable text (see the compaction precedent), and add the package to `peerDependencies` plus the `manifest.test.js` assertion.

**Manifest or display metadata change**:
1. Update `package.json` `exports`/`files`/`dsh.*` and keep `manifest.test.js` green.
2. Update `locale/{en,zh}.json` meta and `icon.svg` (SVG/PNG/JPEG/WebP, inside the package, ≤ 256 KiB).
3. Reinstall only if package identity or manifest changed; restart DSH to observe Host/package changes; verify the Plugins list title, description, and icon in zh and en.
4. Update install/usage in both READMEs if user-facing behavior changed.

**Structure change** (new module/directory or renamed file): "Project structure" in both READMEs + [Module Map](module-map.md) + `package.json` `files` + affected tests; if a frozen name would change, read [Frozen Names & Known Debt](known-debt.md) first.

## Maintaining these docs

The root `AGENTS.md` is kept <=12 KiB (test-enforced): it holds hard rules, the read-on-demand index, current state, and pointers only. Every behavior, command, module-ownership, frozen-name, or gate-fact change must update the matching `docs/agent/` file and the index in the same change. `README.md` and `README.zh-CN.md` stay user-facing, in sync, and true; update them for every user-visible change. When you run the gate on a new DSH/Node version, update [history.md](history.md); never edit [../performance/optimization-report.md](../performance/optimization-report.md) (frozen measurement record). Keep every relative link in this folder and in the root resolving.
