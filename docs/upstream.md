# Upstream foundation

Travel Studio is a modified build based on [WeftCut](https://github.com/WeftCut/WeftCut).

| Fact | Value |
|---|---|
| Release | `v0.9.3` |
| Commit | `cc7882d4ebb5db5cfc8c39a29d6b198031ec8b5c` |
| Git remote | `upstream` (push is disabled) |
| License | MIT. The original `LICENSE` stays in the repository. |
| Trademark | The WeftCut name and logo are not covered by MIT. See `TRADEMARKS.md`. This build uses its own name and icon. |

## What this build changes

- **Identity.** `apps/desktop/src/shared/brand.ts` holds the display name. `apps/desktop/cli/identity.json` and `apps/desktop/electron-builder.yml` hold the package identity. The bundle id differs, so this app does not share settings with an installed WeftCut.
- **Updates.** The upstream updater is off (`BRAND.updates` is `null`), and electron-builder publishes nowhere.
- **Look.** Color tokens, Geist fonts, dashboard, editor layout, header and assistant panel.

## How to take an upstream release

```bash
git fetch upstream --tags
```

```bash
git merge v0.9.4
```

Conflicts are most likely in `app.css`, `StartupScreen.tsx`, `workspaceLayout.ts`, `dockWorkspaceAdapter.ts` and the locale files. After the merge, run the checks in [testing.md](testing.md).

## Names that stay WeftCut

These names are contracts or upstream links, so they did not change: the `weftcut` command, `WEFTCUT_*` variables, `weftcut-media://`, the `.wcpr` and `.wcpk` file types, npm package names, some agent-facing text in the MCP server and command, and the release workflow in `.github/`. The bug report dialog and the Help links still open the upstream GitHub project.

## QCut reference

[QCut](https://github.com/Quriosity-agent/qcut) at `621c53beffce5d405b9ed5e99b5ae5b1acd21e9c` served as a reference for patterns only. No QCut code is in this repository. Its `jianying-*` runtimes appear to come from ByteDance software, so do not copy them.
