# Agent documentation index

Read-on-demand map for `@onefl666/dsh-great-plan`. Root rules and the short navigation table: [../../AGENTS.md](../../AGENTS.md). These files are ordinary Markdown and are not injected into agent context; keep every relative link resolving (enforced by `test/documentation.test.js`).

| File | Read when |
|---|---|
| [architecture.md](architecture.md) | Behavior, execution flows, prompt section, Config/Settings wiring, slot props, client services, styling/locale. |
| [module-map.md](module-map.md) | Path-by-path module ownership; adding, renaming, or moving a module. |
| [testing.md](testing.md) | Offline suite map, fakes, coverage boundaries, repository-only eval harness. |
| [manual-checklists.md](manual-checklists.md) | Live Web GUI / dsh-TUI verification, what a green gate does not prove. |
| [operations.md](operations.md) | Install/reinstall, release, linked-root resolution check, gate mechanics. |
| [maintenance.md](maintenance.md) | Conventions and sync recipes for new chunks, commands, locale keys, services, manifest/structure changes. |
| [known-debt.md](known-debt.md) | Frozen identifiers, honest known limitations, debt and quirks (record, don't fix). |
| [history.md](history.md) | Verification record, version/repo context, docs-split record. |
| [../performance/optimization-report.md](../performance/optimization-report.md) | Measured in-repo baseline and its unverified limits; measurement record only, do not edit it. |

Repository-only companions outside this folder: [../promo/](../promo/) (promo sources) and [../../eval/interactive-swe/](../../eval/interactive-swe/) (not packaged; see its README/PROTOCOL/VALIDATION).
