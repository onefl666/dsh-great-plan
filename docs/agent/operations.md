# Build, install, release, and gate operations

Install, release, and gate mechanics. Read on demand before a reinstall, a publish,
a linked-root resolution check, or when a gate fails. Manual GUI/TUI verification
(and what a green gate does not prove) is in [manual-checklists.md](manual-checklists.md);
the offline suites and the eval harness are in [testing.md](testing.md).

## Build & Install


There is no build step, bundler, or installed dependency: Host files are plain ESM Node modules; Client files are plain browser-module factories served as-is (see `dsh-client-modules`). A local-checkout install links this directory (workspace edits are live); a registry install is a copy, so a workspace edit is live only after reinstalling from it. The desktop profile held the registry copy 0.6.1 (disabled by its old `@deepseek-ai/dsh-compaction` requirement) until the 0.8.0 local install below replaced it:

```text
(local install only) $DSH_PROFILE_DIR/node_modules/@onefl666/dsh-great-plan -> /Users/flyblue/myProject/dsh-great-plan
```

Bare `@deepseek-ai/*` imports in the Host half resolve to the running installation **only** because `package.json` lists them in `peerDependencies` (`@deepseek-ai/schemastery`, `@deepseek-ai/dsh-compaction`, and lazily `@deepseek-ai/dsh-user-questions`). DSH's runtime resolution routes a bare import from a linked root to the installation's copy only for peer-declared names; a linked package's `dependencies` are not installed, so an undeclared import resolves from the workspace and activation fails with `failed to import: … ERR_MODULE_NOT_FOUND`. Admission is decided by `engines.dsh` when present (`semver.satisfies(runtime, range, { includePrerelease: true })` in `dsh-app-boot`), which is why the manifest declares `"engines": { "dsh": "^0.4.0-rc.1" }`; the two `@deepseek-ai/dsh-*` peer ranges mirror it for linked-root resolution. The Client's associated service keys use the DSH 0.4 colon form in `inject`; property access stays dotted. Older DSH lines are not declared after that migration.

Reinstall (`plugin_manager` `install_bundle`; target is the absolute package directory for a local checkout, or the published package spec after release) only after changing package identity or the manifest; ordinary file edits need no reinstall. A registry install resolves the same way through the profile's `node_modules`.

- **Host half** (`lib/index.js`, `lib/host/*.js`) is loaded by the DSH Host process as a Node module. Node caches modules, so **restart DSH** to load Host changes.
- **Client half** (`lib/client.js` + `lib/client.*.js` chunks) is served on demand by `dsh-client-modules` and registered through `window.__ModuleLoader__`. The HMR transport polls the entry artifact (`lib/client.js`) by mtime/ctime/size and reloads the plugin in open pages (default 500 ms). Editing only a chunk does **not** change the entry revision, so chunk-only edits can keep the old revision: touch `lib/client.js` (bumps the revision), then reload the page; restart DSH if in doubt. A reload loses plugin React state; do not promise live reload without seeing it.
- Check the browser console after each manual run: a crashing slot entry logs `slot entry crashed in '<slot>'`.
- Authoritative DSH docs: the bundled `cordis-plugin-development` skill under the running installation (`.../dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/cordis-plugin-development/`; in Desktop it lives inside `app.asar`, so read it with the file-read tool, not shell), plus each package's `README.md` at its resolved `packageDir`.

### Releasing (publish day only)

The npm package is `@onefl666/dsh-great-plan`; `package.json` `version` is the release version. `private` must stay absent and `publishConfig.access` must stay `public` (`manifest.test.js` asserts both). Use the npm CLI found outside `PATH` and confirm the publisher owns the `@onefl666` scope; 2FA may prompt:

```bash
DSH_HOME=/Users/flyblue/.dsh bash tools/gate.sh
/Users/flyblue/.dsh-tools/bin/npm pack --dry-run --json   # expect entryCount 27
/Users/flyblue/.dsh-tools/bin/npm publish --access public
/Users/flyblue/.dsh-tools/bin/npm view @onefl666/dsh-great-plan version
```

Create the matching `vX.Y.Z` tag only after a successful publish; never move an existing tag. `npm publish --dry-run` exits 0 even with `private: true` and when not logged in, so it is not a publishability or auth check.

## Gate (verification)


```bash
bash tools/gate.sh   # exit 0 = green
```

- **G-SYNTAX** — `node --check` on `lib/index.js`, every `lib/host/*.js`, and every `lib/client*.js` (entry + chunks).
- **G-TEST** — `node --test test/*.test.js test/host/*.test.js test/client/*.test.js`; every case must pass (the gate prints the current total; the 2026-12-28 run on 0.4.0-rc.1 was 397 cases in 18 files). The offline tests never link the real installation; `lib/host/config.js` is imported only by `test/host/host-entry.test.js` through `node:module` resolve hooks that map the two Harness packages to fixtures, and the real resolution path is covered by the peer declarations in `manifest.test.js` plus the linked-root check below.
- The gate script uses `node` from `PATH`, else the DSH runtime node (`$DSH_HOME/dsh-runtimes/*/dependencies/node/bin/node`; on this machine `~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node`, v24.22.3). There is no system `node` on this host.
- Manual equivalent when `node` is on `PATH`: `node --test test/*.test.js test/host/*.test.js test/client/*.test.js` and `node --check ...`.
- **Linked-root resolution check** (no GUI needed, run after touching `package.json` or Host imports): create a scratch DSH home under `/tmp` whose profile links this package and declares `@deepseek-ai/dsh-base`, `@deepseek-ai/dsh-web-app`, and this bundle, then run the installed CLI: `DSH_HOME=/tmp/<scratch> "<app>/Contents/Resources/runtime/cli/bin/dsh" --profile <name> --dump-config-schema`. The `great-plan` row must report `status: schema` with all five Config definitions (`enableTuiIntegration` defaulting to `false`; `injectBrainstormingPrompt`, `injectUnlimitedBudgetPrompt`, `includeOriginalUserInstructions`, `includeMinimalRuntimeContext` defaulting to `true`; all marked volatile), and no `Cannot find package '@deepseek-ai/schemastery'` diagnostic may appear. Stock-bundle rows of the scratch profile may still report unrelated diagnostics; the scratch profile is a fixture — never point it at the real profile or write the profile's files.
