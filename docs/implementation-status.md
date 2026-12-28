# Implementation status

Last update: 2026-12-28. Phases 0 and 1 are complete, with the limits below. Phases 2 to 6 are not started.

## What works, with proof

| Item | Proof |
|---|---|
| Phone footage (4K HEVC, rotated, variable frame rate) imports, and the originals do not change | `travel-foundation.spec.ts` |
| Manual trim, clip lock, agent edit, checkpoint restore, reopen, 1080×1920 export with a full decode | `travel-foundation.spec.ts` |
| Dashboard, new project form, editor at two sizes | `travel-shots.spec.ts` and a visual check of the images |
| Import of 250 generated clips | [benchmarks.md](benchmarks.md) |

## Test results

| Suite | Result |
|---|---|
| Unit | All pass, except the file-watcher tests below |
| End to end, parallel project | 458 tests: 395 pass, 43 skip, 20 fail in the full run. After the layout updates, 17 of the 20 pass in a rerun. |
| Build scripts, Go command, type check, lint | Pass |

**Three end-to-end tests still fail, and they also fail on the unchanged upstream source on this Mac:** `motif-library.spec.ts:62`, `shortcuts.spec.ts:147`, `timeline-snap-feedback.spec.ts:229`. The unit tests in `motif/watcher.test.ts` fail on some runs, also on upstream source.

**Not run:** the `@serial` end-to-end project, the Rust tests, a packaged or signed build, Windows, Linux.

## Known limits

- **No built-in AI.** The AI Assistant panel shows the work of an external MCP agent. It has no chat and calls no model.
- **No real footage yet.** All tests use generated clips.
- **Imports copy the media** into the project folder, so a project needs that much free disk space.
- At a window width of 1000 pixels, the inspector number fields are narrow and can cut a value.
- Checkpoints last for one project opening only.
- The bug report dialog and Help links open the upstream GitHub project. Some agent-facing messages still say WeftCut.
- The upstream release workflow in `.github/` is not adapted to this product name.
