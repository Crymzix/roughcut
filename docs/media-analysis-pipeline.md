# Media analysis pipeline

The app analyzes a file one time and stores the result by the content of the file. Each project that has the same file uses that result.

| Step | Input | Result | Needs |
|---|---|---|---|
| 0 Segments | The file | Shots, movement, sharpness, labels, text in the picture, faces | Nothing. See [media-intelligence.md](media-intelligence.md) |
| 1 `pictures` | 1 to 3 frames of each moment, about one for each 3 seconds | One vector for each frame | Footage search model |
| 2 `speech` | The sound | Language, and phrases with start and end | Whisper |
| 3 `description` | 1 or more frames of each usable moment | One sentence, activities, objects, place type, mood, shot size, and two values from 0 to 10 for a first and a last shot | Qwen3-VL |
| 4 `meaning` | The texts of steps 2 and 3 | One vector for each text | Footage search model |

A step runs for all files before the next step starts, so the user can search early and each model loads one time. The panel shows the step and the number of files. Poor moments get no description, and equal views in one file share one description.

## Origin of each result

The `layers` table stores `made_by`, `made_at` and the time that the work took. `made_by` holds the model, its file version, the version of the step (or of the prompt), and the version of the segments.

A step runs again only when this name changes. For example, a new speech model changes `speech` and `meaning`, and nothing else. The old result stays until the new one is ready. The app does not start this work itself: the panel shows **Improve** with the number of files.

## Failures

One file that fails in one step shows its reason. It does not block the other files, and it does not count as work that remains.
