# Implementation status

Last update: 2026-12-28. Phases 0 and 1 are complete, with the limits below. The core of Phases 2, 3 and 4 works. Real models run on this computer for search, speech, descriptions and, as an experiment, the assistant. **No online model has run in the app yet.** From Phase 5, only cuts on the beat exist. Phase 6 is not started.

## What works, with proof

| Item | Proof |
|---|---|
| Phone footage (4K HEVC, rotated, variable frame rate) imports, and the originals do not change | `roughcut-foundation.spec.ts` |
| Manual trim, clip lock, agent edit, checkpoint restore, reopen, 1080×1920 export with a full decode | `roughcut-foundation.spec.ts` |
| Dashboard, new project form, editor at two sizes | `roughcut-shots.spec.ts` and a visual check of the images |
| Footage analysis, search, one placed moment, reuse in a second project, and recovery after a forced stop | `roughcut-library.spec.ts`, with one real photo and generated clips |
| Assistant: setup, consent, plan, reel on the timeline, manual trim kept, protected clip refused, go back, stop, restart, 1080×1920 export with the title | `roughcut-assistant.spec.ts`, with a local stand-in model |
| Pictures for the assistant: a separate permission, small pictures without photo metadata, an upright phone photo, and no pictures after the permission ends | `roughcut-assistant.spec.ts`, with a local stand-in model, and `assistant.test.ts` |
| Watch with Gemini: a separate permission, the cost before the start, small copies with sound and without position or file name, notes in the search, a report on the finished video, and nothing sent after the permission ends | `roughcut-video.spec.ts`, with a local stand-in for Google, and `watcher.test.ts` |
| Story cards, a plan with music, cuts on the beat in the exported file, and the video check without a service | `roughcut-assistant.spec.ts`, with a stand-in model and generated music |
| Search by meaning, speech and pictures, with real local models: 20 of 22 labelled questions had a correct first result | `roughcut-eval.spec.ts`, on request. See [model-benchmarks.md](model-benchmarks.md) |
| Models: download, check, test, select and remove in Settings, and profiles with **Local only** as the default | `roughcut-eval.spec.ts` and unit tests |
| Similar shots | `roughcut-library.spec.ts` |
| Import of 250 generated clips | [benchmarks.md](benchmarks.md) |

## Test results

| Suite | Result |
|---|---|
| Unit | 14,788 pass, 9 skip, 1 fail: an unstable menu test, see below |
| End to end, parallel project | Last full run, before the Gemini connection: 465 tests, 416 pass, 46 skip, 3 fail. All three are below |
| End to end, after the Gemini connection | Not a full run. 21 tests of the assistant, the library, the screens, Gemini and the export pass |
| End to end, after the change of name to Roughcut | Not a full run. 12 tests pass and 1 Windows-only test skips: the assistant, the library, the screens, Gemini, the agent connection and the diagnostic report |
| Build scripts, Go command, type check, lint | Pass |
| Rust | Not a full run. 176 tests of the media jobs and the project packs pass |

**Two end-to-end tests still fail, and they also fail on the unchanged upstream source on this Mac:** `motif-library.spec.ts:62` and `shortcuts.spec.ts:147`. A third, `timeline-snap-feedback.spec.ts:229`, failed there too, but it passed in the last run. A fourth file, `motif-params-page.spec.ts`, is unstable. Its test at line 271 failed 1 of 5 times on the source before this change and 4 of 5 times after it, and 3 of 5 times on upstream source in an earlier check. The tests at lines 170 and 223 failed one time each here, and pass when they run again. The cause is not known. The unit tests in `motif/watcher.test.ts` fail on some runs, also on upstream source. The unit test "keeps the card menu open on a stationary scroll" in `MotifPicker.test.tsx` failed 1 to 2 of 8 times. This project did not change that test or the menu.

**On request only, with real local models:** `roughcut-eval.spec.ts` passes. `roughcut-reel.spec.ts` fails, because the local model does not replace one shot correctly. See [model-benchmarks.md](model-benchmarks.md).

**Not run:** the `@serial` end-to-end project, the full Rust tests, a signed build, Windows, Linux.

## Known limits

- **The app package has no real signature.** `electron-builder --mac dir` makes `Roughcut.app`, and it opens on this Mac with macOS 14 as the minimum. The seal is local only, so another Mac can refuse the app.
- **The assistant on this computer is experimental.** It makes plans, but it failed 3 of 3 times to replace one shot with a better one.
- **No test with an online model.** That needs a key and an approval of the cost. [frontier-models.md](frontier-models.md) has the comparison and the recommendation.
- **No real model has looked at the pictures yet.** The app sends them correctly to a stand-in, but the effect on the quality of a reel is not known. The assistant on this computer gets no pictures.
- **No real Gemini model has watched a video yet.** The request follows the published format of Google, and a stand-in accepts it. The real service can still refuse it, and the quality of its notes is not known.
- **The check of the finished video uses the normal export**, so the progress window locks the editor for that time. It covers at most 120 seconds for each use.
- **The notes of Gemini match by word only**, not by meaning.
- **A move that changes only a gap does not protect a clip** from the assistant. A new place in the order, a trim or a lock protects it.
- **No real footage and no real song yet.** Tests use generated clips, some from openly licensed photos and videos of Thailand. The quality on the footage of the owner is not known.
- **Phase 2 remainder:** collections, editable transcripts and search by place. [semantic-search.md](semantic-search.md) lists the faults of the search.
- **Imports copy the media** into the project folder, so a project needs that much free disk space.
- At a window width of 1000 pixels, the inspector number fields are narrow and can cut a value.
- Checkpoints last for one project opening only.
- The bug report dialog and Help links open the upstream GitHub project. Some agent-facing messages still say WeftCut.
- The upstream release workflow in `.github/` is not adapted to this product name.
