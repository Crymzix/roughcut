# Quality of the automatic video

## Test footage

A folder with clips and photos is a fixture. The folder stays outside of the repository. The test makes a first video, asks for a stronger opening, changes the shape and adds captions. It writes the previews and `real-report.json` with the shots, the times, the sound level and the faults into the result folder.

```bash
ROUGHCUT_EVAL=/path/to/clips ROUGHCUT_EVAL_PROFILE=/path/to/profile ROUGHCUT_SHOTS_DIR=/path/to/results npx playwright test --project=parallel --workers=1 roughcut-real-footage
```

The profile is optional. It holds the installed models, so that the app knows speech. With `ROUGHCUT_REEL='{"provider":"local"}'`, the test also changes three clips through the chat.

## Result of 2026-12-28

50 openly licensed clips, most of them made from photos, with speech in some of them. The analysis of the library was in the profile already.

| Check | Result |
|---|---|
| First video | 55.5 s, vertical, 22 shots from 22 files, 37 to 47 s of work |
| New shape | 55.5 s, 16:9, 17 s of work |
| Captions | 7 s of work, with English, French and Thai text |
| Measured faults | None in each version |
| Sound | -14 LUFS, and a peak of -1.1 dBFS |
| Stronger opening | The app found no better shot and said so |
| One shot changed through the chat, with Qwen3-VL-4B on this computer | 3 of 3: only the named clip changed, 38 to 74 s |
| Original files | The same hashes before and after |

One look at a picture from the middle of each shot, by the model that wrote this code: the shots are varied, no view repeats, and the last shot fits an end. One vertical crop lost its diver. After one change in the chat, the new clip looked similar to the clip before it. The first shot is a market stall, and a temple could be stronger. One look by a model is not a study.

## One long night clip of the owner, 2026-12-29

One 4K square HEVC clip of 127 seconds from a pocket camera, at a concert. The clip and the results are not in the repository.

| | Before | After |
|---|---|---|
| Time to the first video, new analysis | 269 s | 56 s |
| Faults in the app's own check | 11 shots with a poor picture | None |
| Sound | -22 LUFS | -14 LUFS |

The clip showed five faults, and each one is corrected:

- The limit for the picture score was fixed, so all dark footage was unusable. It now follows the usual score of the footage.
- The app took back a bad shot repair together with the correct sound level.
- The analysis started before the small copy of the clip was ready, and it read the 4K original.
- The hidden preview waited for the full-size copy. It now reads the small copy. An export still uses full quality.
- A shaking camera counted as action, so the opening was the least steady part.

**Not evaluated:** the opinion of a person, footage with wind, real songs, and footage of people that move.

## What automatic tests hold

`sequence.test.ts`, `engine.test.ts` and `captions.test.ts` check the rules with invented measurements: exact lengths at six frame rates, no repeated source, coverage of events, kept clips, recovery at each stage, and one changed shot. They say nothing about taste.
