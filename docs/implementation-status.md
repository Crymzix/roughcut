# Implementation status

Last update: 2026-12-31. The app makes a finished video from dropped files, with no prompt and no key. [autonomous-creation.md](autonomous-creation.md) describes it, [creative-intelligence.md](creative-intelligence.md) follows each part, and [roadmap.md](roadmap.md) has the state of each milestone and the next steps. [phase-5-status.md](phase-5-status.md) has the current work, [phase-4-status.md](phase-4-status.md) and [phase-3-status.md](phase-3-status.md) the work before it. Gemini directed three test videos from licensed clips. The owner rated two later videos and would share neither. See [creative-evaluation.md](creative-evaluation.md#the-first-rating-2026-12-30).

## What works, with proof

| Item | Proof |
|---|---|
| Phone footage (4K HEVC, rotated, variable frame rate) imports, and the originals do not change | `roughcut-foundation.spec.ts` |
| Manual trim, clip lock, agent edit, checkpoint restore, reopen, 1080×1920 export with a full decode | `roughcut-foundation.spec.ts` |
| Stabilize, reframe, better voice and equal loudness for one clip, measured in the exported file | `roughcut-clip-tools.spec.ts`, with generated clips |
| Captions word by word in three ways, at the times of the transcript, measured in the exported file | `roughcut-caption-words.spec.ts`, with a made transcript |
| Dashboard, new project form, editor at two sizes | `roughcut-shots.spec.ts` and a visual check of the images |
| Footage analysis, search, one placed moment, reuse in a second project, and recovery after a forced stop | `roughcut-library.spec.ts`, with one real photo and generated clips |
| Assistant: setup, consent, plan, reel on the timeline, manual trim kept, protected clip refused, go back, stop, restart, 1080×1920 export with the title | `roughcut-assistant.spec.ts`, with a local stand-in model |
| Pictures for the assistant: a separate permission, small pictures without photo metadata, an upright phone photo, and no pictures after the permission ends | `roughcut-assistant.spec.ts`, with a local stand-in model, and `assistant.test.ts` |
| Watch with Gemini: a separate permission, the cost before the start, small copies with sound and without position or file name, notes in the search, a report on the finished video, and nothing sent after the permission ends | `roughcut-video.spec.ts`, with a local stand-in for Google, and `watcher.test.ts` |
| Gemini as the director of the automatic video: its own permission, the cost before the start, the exact cut of the director, a look at the draft, and the reason when it fails | `roughcut-director.spec.ts`, with a local stand-in for Google, `plan.test.ts`, `engine.test.ts` and `watcher.test.ts` |
| Automatic video: drop files, get a checked video, change it, replace one shot, copy and restore versions, export with a full decode, and the originals do not change | `roughcut-autocreate.spec.ts`, with generated clips |
| A video job continues after a forced stop, with one project and one version | `roughcut-creation-recovery.spec.ts`, and `engine.test.ts` for each stage |
| Automatic video from 50 real, openly licensed files, with captions, and one shot changed by a real local model | `roughcut-real-footage.spec.ts`, on request. See [creation-evaluation.md](creation-evaluation.md) |
| The packaged app, with no signature, on an empty profile: drop 6 files, get a video in 9 seconds, export it, decode it in full, and the originals do not change | A check by hand with a script, 2026-12-29 |
| Speed with 10 to 500 files | [creation-benchmarks.md](creation-benchmarks.md) |
| Story cards, a plan with music, cuts on the beat in the exported file, and the video check without a service | `roughcut-assistant.spec.ts`, with a stand-in model and generated music |
| Search by meaning, speech and pictures, with real local models: 20 of 22 labelled questions had a correct first result | `roughcut-eval.spec.ts`, on request. See [model-benchmarks.md](model-benchmarks.md) |
| Models: download, check, test, select and remove in Settings, and profiles with **Local only** as the default | `roughcut-eval.spec.ts` and unit tests |
| HEIC photos: upright, with the color profile and the date, one copy for one photo, and the original does not change | `heicPhoto.test.ts`, with HEIC files that `sips` makes from a drawing |
| Linked originals: no copy, missing when the drive is away, relink by content, no removal and no export over the original | `linkedOriginals.test.ts` and `mediaImport.model.test.ts`. `roughcut-linked-media.spec.ts` |
| Looks, a title, and a change that touches nothing else | `roughcut-autocreate.spec.ts`, `finishing.test.ts` |
| The crop follows a subject in the rendered file | `roughcut-reframe.spec.ts`, `crop-path.test.ts` |
| Reference style and learned preferences | `roughcut-reference-style.spec.ts`, `reference.test.ts`, `preferences.test.ts` |
| Second look with local models, with an edit of the user during the work | `roughcut-enhancement.spec.ts`, on request |
| Blind comparison of versions, with proof of the parts that ran and a check of the full export | `roughcut-compare.spec.ts` and `compare-viewer.mjs`. The owner rated one pair. See [creative-evaluation.md](creative-evaluation.md) |
| Loudness at -14 LUFS at most, with a true peak of -1.5 dBTP at most before the AAC encoder. The encoder can add about 1.2 dB, and one real export had -0.3 dBFS | Rust tests of the export, and two full exports of real clips |
| A video from files with and without sound has no silence of one second or more, also in the exported file | `roughcut-audio-continuity.spec.ts`, with generated clips |
| The hybrid cut: the director gives the story, the app corrects the exact cut and names each change | `narrativeOptimizer.test.ts`, `hybridDirector.test.ts`, `roughcut-director.spec.ts` with a stand-in, and one run with the old answer of Gemini and real clips |
| A sound that starts before its picture stays with it when the user deletes a clip and closes the gap | `plan.test.ts`, `finishing.test.ts` |
| One search in a folder connects all moved originals again, by content | `findMoved.test.ts`, `roughcut-linked-media.spec.ts` |
| Voiceover: choose a service from the dialog, listen first, and clone a voice from the microphone with a confirmation | `roughcut-voice.spec.ts`, with a stand-in service, and Rust tests of each request. No real voice request has run |
| Moved photos are not movement, and the app says it | `sourceContent.test.ts`, `ownMovement.test.ts`, `roughcut-source-content.spec.ts`, and 75 real clips. See [source-understanding.md](source-understanding.md) |
| A weak video says that it needs work, shows no score, and the user can still export it | `shareReadiness.test.ts`, `roughcut-share-readiness.spec.ts` |
| The user writes the story, one sentence for each step. The app finds the shots, keeps the order, and lays the recorded or made voice over them with the other sound lower | `told.test.ts`, `engine.test.ts`, `StoryPart.test.tsx`, `roughcut-story.spec.ts` with a recording from the test microphone. No real voice request has run |
| No unknown voice under another shot, and the music of a place goes on over cuts | `audioRegions.test.ts`, `placeMusic.test.ts` |
| A song gets the length of the video and keeps its own ending | `soundtrack.test.ts`, with made music |
| Similar shots | `roughcut-library.spec.ts` |
| Import of 250 generated clips | [benchmarks.md](benchmarks.md) |

## Test results

| Suite | Result |
|---|---|
| Unit | 15,370 pass, 10 skip, 0 fail |
| End to end, parallel project | Last full run, before the Gemini connection: 465 tests, 416 pass, 46 skip, 3 fail. All three are below |
| End to end, after the Gemini connection | Not a full run. 21 tests of the assistant, the library, the screens, Gemini and the export pass |
| End to end, after the change of name to Roughcut | Not a full run. 12 tests pass and 1 Windows-only test skips: the assistant, the library, the screens, Gemini, the agent connection and the diagnostic report |
| End to end, after the automatic video | Not a full run. 9 tests pass: the automatic video, recovery, the assistant, the library, the screens, Gemini and the foundation |
| Build scripts, type check, lint | Pass |
| End to end, after the second look and the finish | Not a full run. 14 tests pass: the automatic video, recovery, linked files, reference style, crop, second look, the assistant, the library, the screens, Gemini and the foundation |
| End to end, after Gemini as the director | Not a full run. 10 tests pass: Gemini as the director, the automatic video, recovery, the second look with real local models, the assistant, the library, the screens and Gemini |
| End to end, after the key on the start screen | Not a full run. 5 tests pass: Gemini as the director, the automatic video, recovery, the screens and Gemini |
| End to end, after the new voices | Not a full run. 10 tests pass: the voices, the model settings, the assistant, Gemini as the director, the foundation and the screens |
| End to end, after the hybrid cut and the search for moved files | Not a full run. 9 tests pass: sound without gaps, the automatic video, recovery, Gemini as the director, the screens, linked files and the crop |
| End to end, after the real day and the share readiness | Not a full run. 16 tests pass: the automatic video, recovery, sound without gaps, source content, share readiness, the second look with real local models, Gemini as the director with a stand-in service, the library, linked files, reference style, crop, the foundation and the screens |
| Go command | Pass |
| Rust, main library | 932 pass, 9 ignored, 0 fail |
| Scripts | 424 pass, 1 skip, 0 fail |

**Two end-to-end tests still fail, and they also fail on the unchanged upstream source on this Mac:** `motif-library.spec.ts:62` and `shortcuts.spec.ts:147`. A third, `timeline-snap-feedback.spec.ts:229`, failed there too, but it passed in the last run. A fourth file, `motif-params-page.spec.ts`, is unstable. Its test at line 271 failed 1 of 5 times on the source before this change and 4 of 5 times after it, and 3 of 5 times on upstream source in an earlier check. The tests at lines 170 and 223 failed one time each here, and pass when they run again. The cause is not known.

**On request only, with real local models:** `roughcut-eval.spec.ts` passes. `roughcut-reel.spec.ts` passes too, before the change to looks and titles. It has not run again after that change. See [model-benchmarks.md](model-benchmarks.md).

**Not run:** the `@serial` end-to-end project, a signed build, Windows, Linux.

## Known limits

- **Stabilize refuses most clips from a walking camera.** It improved 1 of 26 real clips. See [features.md](features.md#improve-this-clip).
- **The app package has no real signature.** `electron-builder --mac dir` makes `Roughcut.app`, and it opens on this Mac with macOS 14 as the minimum. The seal is local only, so another Mac can refuse the app.
- **No real request has tested the new voices or the cloned voices.** The requests follow the documents of Google, Alibaba and ElevenLabs. The address of Qwen-Audio is the most uncertain part. See [frontier-models.md](frontier-models.md#voices-for-voiceover).
- **The cost of a voiceover is not in the month limit** of the assistant. The dialog shows an estimate.
- **The automatic video speaks only the sentences of the user.** The app does not write a story by itself. A test of the local model gave weak and invented steps.
- **The assistant on this computer is experimental.** It makes plans, and it replaces one named shot through the creation engine.
- **No real model has looked at the pictures yet.** The app sends them correctly to a stand-in, but the effect on the quality of a reel is not known. The assistant on this computer gets no pictures.
- **Gemini directed four real videos from licensed clips.** They cost $0.47 to $0.71 each and took 6 to 11 minutes. No person has rated them, so the quality is not known. See [creative-evaluation.md](creative-evaluation.md).
- **The notes of Gemini about the clips have no check for errors.** The real service accepts the clips and the drafts. No person has compared the notes with the clips.
- **The check of the finished video uses the normal export**, so the progress window locks the editor for that time. It covers at most 120 seconds for each use.
- **The notes of Gemini match by word only**, not by meaning.
- **A move that changes only a gap does not protect a clip** from the assistant or from a new automatic cut. A new place in the order, a trim or a lock protects it. The app saves the timeline as a version first, so the user can go back.
- **The automatic video has no** speed changes and no white balance. For its other limits, see [autonomous-creation.md](autonomous-creation.md).
- **Only one real clip of the owner and no real song yet.** Other tests use generated clips and openly licensed clips of Thailand, and most of those are photos with a slow move. The owner would share neither of the two videos from them.
- **Phase 2 remainder:** collections, editable transcripts and search by place. [semantic-search.md](semantic-search.md) lists the faults of the search.
- **Imports copy the media** into the project folder, unless the user turns on **Link imported files, do not copy them** in Settings. A linked file does not go into a pack or a Save As copy; the portability check lists it. After a move, **Find in a folder…** in the media panel connects the files again. Files that an agent imports are always copies.
- **HEIC photos need a Mac.** The app makes a JPEG copy in the project folder, with 8 bits for each color and without the HDR data or the Live Photo video.
- At a window width of 1000 pixels, the inspector number fields are narrow and can cut a value.
- Checkpoints last for one project opening only.
- **The Roughcut repository has no releases yet**, so the "View Releases" button opens an empty page. "Full Release Notes" opens the notes file in the repository.
- The upstream release workflow in `.github/` is not adapted to this product name.
