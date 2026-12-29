# Phase 3: creative quality and production readiness

This page follows the Phase 3 work. It separates four things: what the code does, what a test proves, what a real file proves, and what a person said.

## Baseline, 2026-12-29

| Item | Value |
|---|---|
| Revision | `85d009061`, clean tree |
| Computer | Apple M5, 16 GB, macOS 26.5.2 (25F84) |
| Tools | Node 26.12, Swift 6.3.1, Rust 1.98.1, Electron 44.13, `ffmpeg` 8.1.2 (martin-riedl build, no `vidstab`) |
| Unit tests | 15,028 pass, 10 skip, 0 fail |
| Known end-to-end failures | `motif-library.spec.ts:62` and `shortcuts.spec.ts:147`. They fail on the unchanged upstream source too |
| Speed | 10 files 15.8 s, 50 files 52.6 s, 500 files 493.7 s. See [creation-benchmarks.md](creation-benchmarks.md) |
| Creative result | Five local configurations and three Gemini configurations of the same 50 clips. No rating of a person. See [creative-evaluation.md](creative-evaluation.md) |
| Loudness of the best local configuration | -19.4 LUFS, too quiet |
| True peak of an export | Up to +2.6 dB before AAC, although the sample peak was correct |
| Failed crop test of an earlier review | It came from a machine where Vision could not run. The code read that failure as “no subject” |

## State of each milestone

| Milestone | State | Proof | Open |
|---|---|---|---|
| 1. Vision reliability | Complete in code | A failed detector is now different from an empty picture. `vision.test.ts`, `crop-path.test.ts`, 50 real clips, and 11 frames with labels made by eye, see [real-footage-benchmarks.md](real-footage-benchmarks.md) | A face that something covers. Real footage of fast sport |
| 2. Gemini as the director | Complete in code, tested with a stand-in | Prices and models checked against the pages of Google on 2026-12-29. Tests for orders inside the footage, invented files, bad times, the highest cost, a lost answer, and a restart | A new paid run needs the approval of the owner |
| 3. Choice between versions | Complete | `versionComparison.test.ts`, `engine.test.ts`. The app recommends a second version only with a clear reason, and an equal result says “either” | |
| 4. Comparison tools | Complete | Local runs prove which parts ran, export the full video, and check it. A paid run needs a file that the owner approved | A person must rate |
| 5. Sound level | Complete for level and peak | True-peak limiter in the export, tests in Rust, see [audio.md](audio.md) | Level match between clips, removal of noise, real songs |
| 6. Sound over a cut | Long sounds work. **Early sound was built, tested and taken out**, because the timeline then refuses “delete and close the gap” | [decisions](decisions/README.md) | Early sound needs a change to the ripple rules of the timeline |
| 7. Stabilization | Complete | `stabilize.test.ts` against a known movement, 7 real clips, and 3 corrected shots in a real render | It corrects no turn of the camera |
| 8. Picture finish | HDR footage is analyzed in the normal range | `normalRange.test.ts` | White balance, match between cameras, and slow motion. Slow motion needs a new field in the project format |
| 9. Longer stories | No change in this phase | | Chapters for videos of 2 minutes and more |
| 10. Work in the background | A version that the app made while the user was in the editor is rendered on return. A restart does not pay again for a finished plan | `engine.test.ts` | A render while the user edits. The export reads the live timeline, so it must wait |
| 11. Personal style | No change in this phase | | Dissolves and HDR in a reference |
| 12. Simpler screens | The start page says that Gemini is optional. The result screen says which version is better and why | `roughcut-shots.spec.ts` | |
| 13. Everyday files | No change in this phase | `roughcut-linked-media.spec.ts` | A search for moved files. Real iPhone HEIC with HDR |
| 14. Speed | Faster: 73 to 62 seconds for 50 real clips | [creation-benchmarks.md](creation-benchmarks.md) | Many real 4K files. The target of 60 seconds is close, but not met |
| 15. Release | The package works on an empty profile, without a signature | [production-readiness.md](production-readiness.md) | A signature and a notarization |

## The central question

**Would a person prefer this video and share it without a change? Not known.** No person has rated a video. The tools are ready, and the videos exist.

## The one request to the owner for a paid test

Nothing of this runs without a yes.

| | |
|---|---|
| Purpose | See if the new inputs and checks of Gemini make a better video than the best local one |
| Footage | The same 50 licensed clips, 314 s. No footage of the owner |
| Sent to Google | Small copies with sound, notes about each shot, spoken words, and the draft |
| Models | Helium watches, Neon directs (configuration F) |
| Expected cost | $0.89 |
| Most cost | $2.65, held by the app |
