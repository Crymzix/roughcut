# Evaluation of the creative parts

## State

**The owner rated the two videos of Phase 4 on 2026-12-30: both are bad, and the owner would share neither.** Of the two, the owner prefers the hybrid cut (H4) to the local cut (L). The app gave 88 of 100 points to both, so **its score does not measure if a video is good.** See [the first rating](#the-first-rating-2026-12-30).

## Compare versions without their names

Run these commands from `apps/desktop`, after `npm run build:e2e`. The checks need `ffmpeg` and `ffprobe` on the `PATH`.

```bash
ROUGHCUT_COMPARE=A,C,D,E ROUGHCUT_EVAL=/path/to/clips ROUGHCUT_EVAL_PROFILE=/path/to/profile ROUGHCUT_SHOTS_DIR=/path/to/results npx playwright test --project=parallel --workers=1 roughcut-compare
node e2e/scripts/compare-viewer.mjs /path/to/results
node e2e/scripts/compare-viewer.mjs report /path/to/results
```

The second command makes `compare.html`. The page shows the videos in a random order, without names. A person gives scores of 1 to 10, chooses the better video of each pair, and saves the ratings as a file. Put that file into the results folder. The third command then shows the names and the numbers. **Do not open `key.json` before the vote.** The report refuses ratings with the old scale of 1 to 5.

| Variable | Use |
|---|---|
| `ROUGHCUT_COMPARE` | The configurations, for example `A,E` |
| `ROUGHCUT_EVAL` | The folder with the footage |
| `ROUGHCUT_EVAL_PROFILE` | A profile with local models. The test copies only the models, the analysis, and the settings that change a result |
| `ROUGHCUT_SHOTS_DIR` | The results folder |
| `ROUGHCUT_COMPARE_LENGTH`, `ROUGHCUT_COMPARE_SHAPE` | The asked length in seconds, and the shape, for example `9:16` |
| `ROUGHCUT_COMPARE_STORY` | A text file with a sentence on each line. After the first video, the app makes a video that follows these sentences |
| `ROUGHCUT_COMPARE_MODE` | `cold` starts without analysis. `warm` keeps all analysis. `planning` makes the pictures, the descriptions and their meaning again, and is the default |
| `ROUGHCUT_COMPARE_LEARNED=1` | Copies the learned preferences too |
| `ROUGHCUT_COMPARE_EXPORT=1` | Makes a full export, and checks it against the preview |
| `ROUGHCUT_COMPARE_PROPOSE` | A new file for a proposal to the owner. No run starts |
| `ROUGHCUT_COMPARE_AUTHORIZATION` | The proposal that the owner approved. Only F, F2 and F3 need it |
| `ROUGHCUT_EVAL_KEYS` | The `cloud_keys.json` with a Gemini key. Only F, F2 and F3 need it |

**Creative or technical footage.** `run.json` has a `dataset`. It is `technical` when more than half of the known files are moved photos. Do not judge the creative quality from such a run. See [source-understanding.md](source-understanding.md).

**Runs that cost money.** First make a proposal with `ROUGHCUT_COMPARE_PROPOSE`. It names the content of the files, the models, the results folder, the budget and the expiry date. The owner reads it and sets `approved` to `true`. No code does this. The test refuses to start for another file, another model, another results folder, a late date, or a cost above the budget. `cloud-ledger.jsonl` in the results folder keeps the cost. A run that stopped counts at its full limit.

**Proof.** `run.json` says which parts were off, which models worked, and which video the timeline shows. This comes from the engine log and the databases of the app. The verdict is `valid`, `fallback` or `not_run`. Only valid runs come into the page. The report names the others after the vote. Runs with another footage, mode, length or shape get their own comparison. Older results open too, but the report says that they have no proof.

| Configuration | Directions | Second look | Local story model | Repairs of the edit |
|---|---|---|---|---|
| A. Base | No | No | No | No |
| B. New rules, no models | Yes | No | No | Yes |
| C. Local analysis | Yes | Yes | No | No |
| D. Local planning | Yes | Yes | Yes | No |
| E. All local parts | Yes | Yes | Yes | Yes |
| F. Gemini as the director | Yes | Yes | Gemini, not local | The director changes its own draft. F uses Helium and Neon, F2 uses 3.5 Flash-Lite and Neon, F3 uses Helium for both. They send the footage to Google and cost money. Each run has a spending limit |
| P5-L, P5-HR, P5-H, P5-F | Yes | Yes | As L, H4, H and F | Phase 5. The engine has the same parts as before, and its rules changed. P5-H and P5-F cost money and need the approval of the owner |
| G. A cut by a person | Not available. Put a folder with `video.mp4` and `run.json` into the results to add one. Copy `footage`, `mode` and `asked` from another run, and set `config` to `G` | | | |

Configuration A is the current engine with those four parts off. It is not the engine of an earlier release, so it already has the later corrections.

| Rating | Weight |
|---|---|
| Would you share this video? | 25 |
| Best moments | 20 |
| Story | 15 |
| Pace, opening, sound | 10 each |
| Pictures, ending | 5 each |

The report gives a mean, a median and a spread for each configuration, and the votes for each pair. It warns when there are too few people, or when chance can explain the result.

Each result folder holds the video, the shots without file names, the options, the story, all candidates, the repairs, the measurements, the memory, and the check of the original files. With an export, it also holds `export.mp4` and `manifest.json` with the source ranges. **`run.json`, `engine.jsonl` and `app.log` can contain descriptions of the footage and file paths. Do not share them.**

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
- **The sound of D and E was too quiet.** A short peak reached the limit and stopped the raise. Phase 3 corrected it, see below. Most of these clips are silent, so footage with sound in each clip is a better test. The clip of the owner reached -14 LUFS.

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
| A person accepts the video | Videos that need no or small changes, of all rated videos | **0 of 2** |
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

## After the first part of Phase 3, 2026-12-29

The same 50 clips and the same computer. One run for each, with the first tools that prove which parts ran. Both runs are valid. The app exported the full video through the same command as the Export button and checked it.

| | A before | A now | E before | E now |
|---|---|---|---|---|
| First video | 49 s | 53 s | 46 s | 55 s |
| Better version ready | None | None | 376 s | 233 s |
| Loudness | -16.7 LUFS | **-14.0** | -19.4 LUFS | **-14.2** |
| True peak | Not measured | -1.5 dBTP | Not measured | -1.5 dBTP |
| Faults of the app | A soft picture | A soft picture | None | None |
| Score of the app | 88 | 88 | 89 | 89 |
| Largest memory of the app | 1.1 GB | 1.1 GB | 2.0 GB | 1.5 GB |
| Faults of the full export | Not checked | None | Not checked | None |
| Original files | Same | Same | Same | Same |

- **The sound is now at the target.** That was the clearest fault of the local versions.
- The first video took 4 to 9 seconds more. One run is not enough to say why. This build of E did not have the correction of the camera shake.
- The scores did not move, and they do not measure taste.
- **Still no rating of a person.**

## Gemini and the best local version with the final build, 2026-12-29

The same 50 clips. The owner approved one paid run of F for at most $2.65. E ran again, so both videos have the correction of the camera shake and the same export. One run for each.

| | E, local | F, Helium and Neon |
|---|---|---|
| First video | 46 s | 48 s |
| Better version ready | 218 s | 463 s |
| Cost in the ledger of the app | $0 | $0.71 (about $0.89 expected) |
| Shots | 26 | 16 |
| Length | 55.5 s | 54.3 s |
| Loudness and true peak | -14.1 LUFS, -1.5 dBTP | -14.0 LUFS, -2.0 dBTP |
| Score of the app | 89 | 88 |
| Remarks of the app | None | Slow opening (4.5 s), two pairs of shots from the same scene |
| The app recommends it over its first video | Yes, stronger ending | No choice: stronger opening, but rougher cuts and a subject outside the crop |
| Faults of the full export | None | None |
| Clips that failed at Gemini | | 0 |
| Original files | Same | Same |

- Gemini changed its draft one time and then accepted it.
- **No rating of a person yet.** This table does not say which video is better.

## Cost and speed of all configurations

One run for each. “None” means that the configuration does not have it, and “not measured” means that nobody has the number.

| | First video | Better version | Cost | Loudness | Rating of a person |
|---|---|---|---|---|---|
| A. Base | 53 s | None | $0 | -14.0 LUFS | Not measured |
| B. New rules | 49 s | None | $0 | -16.7 LUFS, old limiter | Not measured |
| C. Local analysis | 50 s | 216 s | $0 | -13.3 LUFS, old limiter | Not measured |
| D. Local planning | 49 s | 216 s | $0 | -20.0 LUFS, old limiter | Not measured |
| E. All local parts | 46 s | 218 s | $0 | -14.1 LUFS | Not measured |
| F. Helium and Neon | 48 s | 463 s | $0.71 | -14.0 LUFS | Not measured |
| F2. Flash-Lite and Neon | 52 s | 638 s | $0.70 | -14.0 LUFS | Not measured |
| F3. Helium and Helium | 51 s | 367 s | $0.47 | -14.0 LUFS | Not measured |

## Phase 4: local and hybrid, 2026-12-29

The same 50 clips, no new cost. E and F are the videos of Phase 3 and did not change. `H4` uses the stored plan of F, so Gemini did not see its new draft. One run for each.

| | Length | Shots | Silent time | Longest silence | First video | Better version | Cost | Rating of a person |
|---|---|---|---|---|---|---|---|---|
| E. Local, Phase 3 | 55.5 s | 26 | 50.4 s | Not recorded | 46 s | 218 s | $0 | Not measured |
| L. Local now | 55.5 s | 26 | 36.4 s | 10.8 s | 49 s | 225 s | $0 | Would not share |
| F. Gemini, Phase 3 | 54.3 s | 16 | 37.7 s | Not recorded | 48 s | 463 s | $0.71 | Not measured |
| R0. Plan of F, exact cut | 54.3 s | 16 | 38.1 s | 18.3 s | 50 s | 223 s | $0, the plan is stored | Not measured |
| H4. Hybrid now | 53.8 s | 16 | 28.9 s | 11.0 s | 51 s | 220 s | $0, the plan is stored | Would not share. Better than L |

- All exports have 1080 × 1920 pixels, 30 fps, no technical fault, and the original files did not change. The loudness is -13.7 to -14.0 LUFS and the true peak is -1.5 dBTP at most for L and H4.
- A new live hybrid run would take about as long as F and cost about the same.
- L has one remark: a cut near words. H4 has one remark: a slow opening of 4.5 s.
- For R0 the app also names two pairs of the same scene. H4 has none.

### What the pictures show

The model that wrote this code looked at one still picture of each shot. **It did not watch or hear the videos**, so this says nothing about movement, rhythm or sound.

| | L | H4 |
|---|---|---|
| Opening | A strong, colored night picture | A quiet wide view with a reflection. It stays for 4.5 s |
| Story | Weak. Street, water, a painting and a temple follow each other without a reason | Clear. Day, traffic, sunset, market, then lights at night |
| Choice of moments | More people, 26 different views | Fewer people, stronger places |
| Weakest part | The first third, with many jumps between unrelated scenes | Two shots without a connection (hands, a reef), which the app added so that no large event is missing. Three sunsets follow each other |
| Crop | One face is cut at the top. A close shot of an arm says little | The same close shot of the hands |
| Ending | A person walks in front of a sunset | A tower with lights at night |

The first hybrid run put the two added shots inside other scenes. The pictures showed that fault, and the scores did not. The app now puts them between scenes.

## The first rating, 2026-12-30

The owner saw both videos without their names. The owner did not give reasons, so the causes below come from the files and not from the owner.

| | L | H4 |
|---|---|---|
| Time filled by photos with a slow move | 49.6 s of 55.5 s | 50.8 s of 53.8 s |
| Shots from real video | 4 of 26 | 1 of 16 |
| Music | None | None |

- **The test clips cannot give a good video.** 40 of the 50 clips are photos with a slow move, by many authors and without a common event. The result is a slide show.
- **The voices in the test clips are synthetic.** Eight clips have a sentence from the speech program of macOS, in three languages. The app treats them as real speech, and it also puts parts of them under other shots.
- **The score of the app did not see this.** It checks faults and rules. It has no part for “this is a slide show”.
- One rating of one person with this footage does not say how the app works with real video. **Do not use these 50 clips again to judge quality.** They stay useful for speed, recovery and technical checks.

## Default strategy

Show the fast first video, then offer the version of E when local models are installed. When the user turned Gemini on, use the hybrid cut and not the exact cut of Gemini: it costs the same, it has less silence, and it repeats less. Do not turn Gemini on for a user. **This follows from measurements, cost and privacy, not from taste.** The ratings can change it.
