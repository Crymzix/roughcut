# Media intelligence

The footage library finds moments in clips by what they show. All of it runs on this computer. It uploads nothing and calls no paid service.

## Use

The user opens **Find Moments** from the button in the media pool and starts the analysis there. An agent uses `analyze_footage` and `search_footage`. Both use the same code. The analysis never starts by itself: it uses the processor for a long time, so the user decides when.

## What the analysis stores

Each video becomes **segments**: one for each shot, and a shot longer than 8 seconds is cut into equal parts. An image is one segment. For each segment:

| Data | Source |
|---|---|
| Start, end, brightness, motion, sharpness, black and freeze flags | The upstream shot detector and its measurements |
| Labels, for example `ocean` or `boat` | Apple Vision, middle frame, confidence 0.2 or higher |
| Text in the picture, for example a sign | Apple Vision |
| Number of faces, not who they are | Apple Vision |
| Picture score, -1 to 1 | Apple Vision, macOS 15 or later |
| Fingerprint of the picture, 768 small numbers | Apple Vision, macOS 14 or later |

The helper is `apps/desktop/vision/main.swift`. The build compiles it to `out/vision/travel-vision`. Without it (Windows, Linux), search uses file names and measurements only, and the panel says so.

## Storage and jobs

`library/library.db` in the data folder is one SQLite database. The key is the BLAKE3 hash of the file and `ANALYSIS_VERSION`. A second project with the same file uses the stored result. Increase the version when the stored data changes its meaning.

The `jobs` table is the queue. One file runs at a time, and the queue waits during an export. A job that was active when the app stopped continues when its project opens again. A file that stops the app three times becomes a failure, so it cannot block the queue. A failed file shows its reason and a **Try again** button.

## Search

Each query word matches a label, a word in the picture, or the file name, with word stems (`boats` finds `boat`). If a word has no direct match, the on-device English word model finds near labels (`sea` finds `ocean`) with a lower score. Moments that match more words come first, and the picture score decides between equals.

**Hide poor shots** removes black pictures, pictures such as documents and receipts, and scores below -0.3. It keeps shots with the freeze flag, because a still tripod shot also gets that flag.

**Hide similar shots** shows only the best of the shots that look almost the same. The limit for the fingerprint distance is 0.45. On macOS sample photos, a crop, a zoom or a different exposure of one view gave 0.16 to 0.40, and different views gave 0.50 or more. Travel footage can need another limit.

## Music

The app finds the beats of a sound file when a plan or an edit needs them (`beats.ts`), and stores them by file hash. It looks at the first 10 minutes. It reports no beat when the rhythm is weak, and then cuts stay where the plan put them. For fast music it can use each second beat.

## Limits

- Labels come from a fixed list of 1,303 English nouns. The list has no `temple`, `market`, `monk` or `tuk-tuk`. A name of a place works only if it is in the file name or on a sign.
- One frame stands for each segment. An object that is visible only at another time is not found.
- Speech is not in the search. The upstream transcripts and descriptions stay separate.
- Two plain pictures, for example two empty skies, can count as similar.
- There are no collections.
- The beat detection has tests with generated music only.
