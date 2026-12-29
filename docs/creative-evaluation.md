# Evaluation of the creative parts

## State

**No person has rated a video yet.** The tools for the ratings are ready. The numbers on this page come from the app itself. They find faults, and they do not measure if a video is good.

## Compare versions without their names

```bash
ROUGHCUT_COMPARE=A,C,D,E ROUGHCUT_EVAL=/path/to/clips ROUGHCUT_EVAL_PROFILE=/path/to/profile ROUGHCUT_SHOTS_DIR=/path/to/results npx playwright test --project=parallel --workers=1 roughcut-compare
node e2e/scripts/compare-viewer.mjs /path/to/results
```

Then open `compare.html` in the result folder. The page shows the videos in a random order. It shows the configuration and the measurements only after all ratings. It works without a network, and the ratings stay in the browser until the person saves them as a file.

| Configuration | Directions | Second look | Local story model | Repairs of the edit |
|---|---|---|---|---|
| A. Base | No | No | No | No |
| B. New rules, no models | Yes | No | No | Yes |
| C. Local analysis | Yes | Yes | No | No |
| D. Local planning | Yes | Yes | Yes | No |
| E. All local parts | Yes | Yes | Yes | Yes |
| F. Gemini as the director | Yes | Yes | Gemini, not local | The director changes its own draft. F uses Helium and Neon, F2 uses 3.5 Flash-Lite and Neon, F3 uses Helium for both. They send the footage to Google and cost money. `ROUGHCUT_EVAL_KEYS` is the `cloud_keys.json` of a profile with a key, and each run has a spending limit |
| G. A cut by a person | Not available. Put a folder with `video.mp4` and `run.json` into the results to add one | | | |

Configuration A is the current engine with those four parts off. It is not the engine of an earlier release, so it already has the later corrections.

| Rating | Weight |
|---|---|
| Would you share this video? | 25 |
| Best moments | 20 |
| Story | 15 |
| Pace, opening, sound | 10 each |
| Pictures, ending | 5 each |

Each result folder holds the video, the shots without file names, the options, the story, all candidates, the repairs, the measurements, the memory, and the check of the original files. **`engine.jsonl` and `app.log` can contain descriptions of the footage and file paths. Do not share them.**

## Result of 2026-12-29

50 openly licensed clips, most of them from photos. One run for each configuration, on an Apple M5 with 16 GB. The picture analysis and the descriptions started from nothing. The speech was there already.

| | A | B | C | D | E |
|---|---|---|---|---|---|
| First video | 49 s | 49 s | 50 s | 49 s | 46 s |
| Better version ready | None | None | 216 s | 216 s | 376 s |
| Largest memory of the app | 1.1 GB | 1.2 GB | 1.4 GB | 1.8 GB | 2.0 GB |
| Shots in 55.5 s | 32 | 32 | 22 | 26 | 26 |
| Score of the app | 88 | 88 | 87 | 89 | 89 |
| Faults | A soft picture | A soft picture | None | None | None |
| Loudness | -16.7 LUFS | -16.7 LUFS | -13.3 LUFS | -20.0 LUFS | -19.4 LUFS |
| Original files | Same | Same | Same | Same | Same |

What this shows:

- **A and B made the same video, frame for frame.** Without local models, the new rules changed nothing for this footage.
- The local models find 6 to 7 parts of a story in this footage. Without them, each clip is its own event.
- The scores differ by 2 points or less. That is too small to say that one video is better. A person must decide.
- The memory does not include the model processes outside of the app.
- **The sound of D and E is too quiet.** The app brings the clips to the same average, but a short peak reaches the limit and stops the raise. The renderer has no limiter. Most of these clips are silent, so footage with sound in each clip is a better test. The clip of the owner reached -14 LUFS.

**The runs found a real fault.** A shot at the exact end of a file could be one microsecond too long, and the timeline refused the complete edit. The better version then stopped with no result, and a first video could fail in the same way. The app now corrects that rounding, and `finishing.test.ts` holds the rule.

## Events by picture

The groups of clips from 50 labelled files: precision 0.82 and recall 0.83 at the limit of 0.70. The limit was chosen with the same files, so this is not independent proof.

## Crop

19 wide clips with a subject. The mean part of the subject inside a vertical crop:

| Length of the shot | Fixed center | The app |
|---|---|---|
| 3 s | 0.79 | 1.00 |
| 5.8 s | 0.77 | 0.99 |

The same detector plans the crop and measures it, so a subject that the detector does not see is not in these numbers.

## Targets

| Metric | How it is counted | Now |
|---|---|---|
| Usable first video | Jobs with a video and no error, of all started jobs | All runs on this page. The sample is too small for a rate |
| Original files unchanged | Files with the same hash before and after, of all files | All files in all runs |
| Edits of the user kept | Edited clips with the same source and length after a new cut | All, in `roughcut-enhancement.spec.ts` and the unit tests |
| Repeated footage | Shots that show source time of an earlier shot, of all shots | 0 by rule, in `sequence.test.ts` |
| Exact length | Difference between the asked and the made length | Less than one frame, in `sequence.test.ts` |
| Events shown | Events in the video, of the events that the story needs | All, in runs C, D and E |
| Exchange of one shot | Requests where only the named clip changed. A correct refusal is counted apart | 3 of 3 with the local model |
| Subject in the picture | Mean part of the subject inside the crop | 0.99 to 1.00, with the limit above |
| Export | Exports that decode without an error, of all exports | All in the tests. The sample is too small for a rate |
| A person accepts the video | Videos that need no or small changes, of all rated videos | **Not measured** |
| A person prefers the new version | Comparisons won against A, of all comparisons | **Not measured** |

## Footage

- **Development:** generated clips, and the 50 licensed clips. The limits in the code come from them.
- **Independent:** one night clip of the owner. The app was corrected after it, so it is not independent any more.
- **Held out:** none. New footage of the owner is the next useful test, with their approval.

## Gemini as the director, 2026-12-29

The same 50 clips (314 s), one run for each configuration, with the real service. The owner approved the cost and the upload of these licensed clips.

| | F | F2 | F3 |
|---|---|---|---|
| Watches | Helium | 3.5 Flash-Lite | Helium |
| Directs | Neon | Neon | Helium |
| Cost in the ledger of the app | $0.61 | $0.70 | $0.47 |
| First video | 49 s | 52 s | 51 s |
| Better version ready | 476 s | 638 s | 367 s |
| Score of the app | 87 | 80 | 86 |
| Loudness | -14.0 LUFS | -14.0 LUFS | -14.0 LUFS |
| Clips that failed | 0 | 0 | 0 |
| Original files | Same | Same | Same |

- **The cheap watcher did not make the run cheaper.** The test does not record the cost of each step, so the reason is not known. One run is not enough to say that this is always so.
- The app marks the first shot of all three videos as slow (4.2 to 4.7 s).
- No person has rated these videos yet, so this table does not choose a model.
- The test starts the app without the launcher of Playwright, because that launcher uses a false keychain and the saved key cannot open.
