# Phase 4: hybrid creative intelligence and cinematic finish

This page follows the Phase 4 work. It separates what the code does, what a test proves, what a real file proves, and what a person said.

**The answer to the central question is no for now:** the owner would share neither video of this phase. The test clips are mostly photos, so the test does not show how the app works with real video. See [the first rating](creative-evaluation.md#the-first-rating-2026-12-30).

## Labels

- **Verified:** implemented and verified with automatic tests.
- **Verified, real footage:** also run with real clips. The clips are 50 openly licensed files, and 40 of them are slow moves over photos.
- **Awaits a person:** it works, but only a person can say that it is better.
- **Partial**, **Not started**, **Blocked:** as the words say.

## State of each milestone

| Milestone | State | What changed | Proof | Open |
|---|---|---|---|---|
| 0. Baseline | Verified | The state before the work: 15,111 unit tests, 417 script tests and 931 Rust tests pass | [implementation-status.md](implementation-status.md) | |
| 1. Continuous sound | Verified, real footage. Awaits a person | The app measures each silent part and its cause. A silent shot gets the real sound of the same scene. The user can choose a music folder | `audioContinuity.test.ts`, `soundBeds.test.ts`, `roughcut-audio-continuity.spec.ts`. See [audio-quality.md](audio-quality.md) | Licensed music. Musical phrases and endings with a real song |
| 2. Hybrid direction | Verified, real footage. Awaits a person | The director gives the story, and the app makes the exact cut. Each change has a named reason | `narrativeOptimizer.test.ts`, `creativeConstraints.test.ts`, `hybridDirector.test.ts`, `roughcut-director.spec.ts`, and runs with a stored answer of Gemini. See [hybrid-creation.md](hybrid-creation.md) | A new live run needs an approval |
| 3. Choice between versions | Verified | Coverage counts events that all versions share, and the story of each version apart | `versionComparison.test.ts`, `coverage.test.ts` | |
| 4. Rhythm and variety | Verified, real footage. Awaits a person | The length of a shot follows its action, its words and its place. One scene cannot fill the video. Rare moments win, and nearly equal views cost more | `sequence.test.ts`, `hybridDirector.test.ts` | Special openings and endings for each type of video |
| 5. Comparison with real footage | Partial | Local and hybrid runs, full exports, a private viewer | [creative-evaluation.md](creative-evaluation.md) | Representative footage. See “What blocks a better answer” |
| 6. Early and late sound | Verified. Awaits a person | The sound of a shot can start 0.5 s before its picture. The timeline keeps that sound with its picture in each edit | `plan.test.ts`, `finishing.test.ts` | Reaction shots over words |
| 7. Framing and stabilization | Partial | The app corrects the turn of a shaking camera, and it measures dark footage | `stabilize.test.ts` with known movements | The subject stays 92% in the crop, and the target is 98%. The footage with a real walk is missing |
| 8. Color and speed | Partial | Neighbour shots of one scene get a similar light | `shotMatch.test.ts`, `engine.test.ts` | White balance and slow motion are not started |
| 9. Long videos | Partial | Videos up to 5 minutes, in chapters that keep their own events | `hybridDirector.test.ts` | No review of a real long video. No repair of only one chapter |
| 10. Work in the background | Not started in this phase | | | An export reads the open timeline, so a render of a stored version must wait |
| 11. Everyday use | Partial | One search in a folder connects all moved originals by content. “Another shot” also offers an unused part of a clip | `findMoved.test.ts`, `roughcut-linked-media.spec.ts`, `roughcut-autocreate.spec.ts` | Named creation modes, HEIC files of a real phone with HDR, more in a reference style |
| Speed of the search | Verified | 86 shots from 100 clips: 1.3 s before, 0.15 s now, with the same result | [creation-benchmarks.md](creation-benchmarks.md) | |
| Release | Blocked by an external dependency | | [production-readiness.md](production-readiness.md) | The certificate and the Apple account of the owner, and a second Mac |

## What blocks a better answer

| Missing | Effect |
|---|---|
| Ratings with real video | The only rating is for clips that are mostly photos |
| Licensed music, or a music folder of the owner | More than half of each test video is silent, because these scenes have no recorded sound |
| Real phone footage: people, talk, food, a concert, a walk, fast movement | Most test clips are moves over photos, so they say little about action, words and stabilization |
| An approval for a new paid run | The hybrid result uses one stored answer of Gemini |

## Errors that real runs or tests showed

- **The app put a stranger between two shots of one scene.** The hybrid video showed a coral reef between two temples. The rule looked only at the added shot. It now also counts what the added shot breaks. The scores had not shown the fault; the pictures did.
- **“Another shot” did nothing for a small set of clips.** The better cut uses all clips, so no free shot was left. The app now offers a part that the video does not show.
- **An early sound broke “delete and close the gap”.** The ripple planner now follows the picture.
- **The search looked at the same pair again and again.** It now keeps each answer.
