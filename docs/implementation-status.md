# Implementation status

Last update: 2026-12-28. Phases 0 and 1 are complete, with the limits below. The core of Phases 2 and 3 works. **No real AI model has run in the app yet.** Phases 4 to 6 are not started.

## What works, with proof

| Item | Proof |
|---|---|
| Phone footage (4K HEVC, rotated, variable frame rate) imports, and the originals do not change | `travel-foundation.spec.ts` |
| Manual trim, clip lock, agent edit, checkpoint restore, reopen, 1080×1920 export with a full decode | `travel-foundation.spec.ts` |
| Dashboard, new project form, editor at two sizes | `travel-shots.spec.ts` and a visual check of the images |
| Footage analysis, search, one placed moment, reuse in a second project, and recovery after a forced stop | `travel-library.spec.ts`, with one real photo and generated clips |
| Assistant: setup, consent, plan, reel on the timeline, manual trim kept, protected clip refused, go back, stop, restart, 1080×1920 export with the title | `travel-assistant.spec.ts`, with a local stand-in model |
| Import of 250 generated clips | [benchmarks.md](benchmarks.md) |

## Test results

| Suite | Result |
|---|---|
| Unit | All pass, except the file-watcher tests below |
| End to end, parallel project | 460 tests. Full run: 404 pass, 43 skip, 13 fail. Ten of the failures expected the old track display. These ten pass after a correction of the tests, in a separate run. The other three are below. |
| Build scripts, Go command, type check, lint | Pass |

**Three end-to-end tests still fail, and they also fail on the unchanged upstream source on this Mac:** `motif-library.spec.ts:62`, `shortcuts.spec.ts:147`, `timeline-snap-feedback.spec.ts:229`. A fourth, `motif-params-page.spec.ts:271`, is unstable: it failed 3 of 5 times on upstream source. The unit tests in `motif/watcher.test.ts` fail on some runs, also on upstream source.

**Not run:** the `@serial` end-to-end project, the Rust tests, a packaged or signed build, Windows, Linux.

## Known limits

- **The assistant has no test with a real model.** That needs a key and an approval of the cost. The quality of its plans is not known.
- **The model does not see pictures.** It uses the labels of the footage search.
- **A clip that the user only moved is not protected** from the assistant. A manual trim or a lock protects it.
- **No real footage yet.** Tests use generated clips and one macOS sample photo, so the quality of search on travel footage is not known.
- **Phase 2 remainder:** speech in the footage search, collections, and duplicate detection. [media-intelligence.md](media-intelligence.md) lists the limits of the search.
- **Imports copy the media** into the project folder, so a project needs that much free disk space.
- At a window width of 1000 pixels, the inspector number fields are narrow and can cut a value.
- Checkpoints last for one project opening only.
- The bug report dialog and Help links open the upstream GitHub project. Some agent-facing messages still say WeftCut.
- The upstream release workflow in `.github/` is not adapted to this product name.
