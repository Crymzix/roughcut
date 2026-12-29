# Creation engine

`apps/desktop/src/main/creation/` holds the engine. It uses the footage library, the edit adapter, the actor and the export jobs that exist, and it adds one SQLite file, `creation.db`.

## Stages

`importing` → `analyzing` → `profiling` → `selecting` → `building` → `rendering` → `reviewing` → `finishing`

The job is saved before and after each stage. A job has one state: `running`, `paused`, `cancelled`, `failed` or `ready`. A project has at most one open job.

| File | Function |
|---|---|
| `engine.ts` | The jobs, the stages, the versions, the public commands |
| `host.ts` | The connection to the app |
| `store.ts` | `creation.db`: jobs, versions, measurements, recording dates, styles, evidence |
| `files.ts`, `capture.ts` | The files of a folder, the project name, the recording date |
| `signals.ts` | Light, sharpness, change, camera movement and sound at eight points per second, from one pass of `ffmpeg` |
| `moments.ts` | The best range in each segment, scores and faults with their reasons |
| `events.ts` | Groups of moments by recording time, or by file order |
| `profile.ts` | The type, the canvas, the frame rate, the length |
| `story.ts` | The sections of the video, and the events that it must show |
| `plan.ts` | The questions to Gemini as the director, the check of its answers, and the cut from its plan |
| `directions.ts`, `director.ts` | Several directions for one story, and the local language model that can propose one |
| `coverage.ts` | Which real events the video shows |
| `opening.ts` | Plans for the first shots |
| `editorial.ts` | Findings about the edit itself, each with a repair or a reason |
| `crop-path.ts`, `framing.ts` | The crop that follows a subject |
| `camera-motion.ts`, `stabilize.ts` | The movement of the camera, and the correction of the shake |
| `placed.ts` | The clips of the user and their places |
| `sequence.ts` | The search for the best order of shots, and the search for another shot in one place |
| `frames.ts` | Whole-frame arithmetic, also for 23.976 and 29.97 |
| `music.ts`, `captions.ts` | The start point in a song, and the words of a shot |
| `reference.ts` | Measures a reference video, and gives its rhythm to the sections |
| `edit-diff.ts` | What the user changed by hand since the version of the app |
| `preferences.ts` | Evidence, its weight, and the preferences for each project type |
| `review.ts` | The measurements of the finished preview, the sound level, the score |

## How the app chooses shots

1. The library gives segments with labels, faces, a picture vector and a quality value. `signals.ts` adds measurements over time.
2. `momentsOf` moves the start and the end away from dark, shaky or still parts.
3. `makeSequence` runs a beam search of width 20 over moments and sections. Each step gets points for story, people, picture, sharpness, difference, motion and the change to the shot before. An unknown value leaves the sum, so it does not count against a shot.
4. The engine does this with three styles and keeps the one with the best score. "Try a variation" takes the next one and a different seed.
5. The shares of the length become whole frames. The sum of the frames is exact.

The same input and the same seed give the same video.

## Review and repair

The engine renders a small preview and measures that file: black parts, loudness and peak. It adds the fixed rules of the assistant review. It replaces bad shots and corrects the level, at most two times. When the score is lower after a repair, it takes the repair back.

## The second look

After the first version, `improve` runs the deep layers of the library in the background and asks the local language model for a direction. It builds a version with kind `enhance` on the side, renders it and compares the scores. The timeline of the user comes back before the comparison ends. An edit during this work stops the switch, not the study, and a new version keeps the edited clips.

`ENGINE_PARTS` names the parts that a test build can turn off with `ROUGHCUT_E2E_WITHOUT`. `ROUGHCUT_E2E_CREATION_LOG` writes the candidates and repairs to a file. A normal build has neither.

## Recovery

- `body.base` is the mark of the timeline when the job started, and `body.laid` is the mark after the edit. With both, the engine knows after a crash if the edit happened, so it does not happen two times.
- A crash can also lose the last changes of the project file. `matchProject` then moves the job back to the first stage whose result is gone.
- When the user edits during a job, the engine chooses again around the edit.
- After three stops at one stage, the job fails with a message.

## Edits

All edits go through `EditorAdapter`: `recut`, `swap`, `caption`, `level`, `look`, `title` and `restore`. Each one runs on a private copy first and is one undo step. The provenance of the assistant tells which clips the app made.
