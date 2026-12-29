# Creative intelligence

This page follows each part of the automatic video that makes a creative choice. [creation-architecture.md](creation-architecture.md) has the design, and [creative-evaluation.md](creative-evaluation.md) has the measurements.

"Verified" means that an automatic test runs the part in the real app. It does not say that a person likes the result. **No person has rated a video yet.**

| Part | State | Files | Proof | Open |
|---|---|---|---|---|
| Fast first video, better version in the background | Implemented and verified, with local models | `engine.ts` | `creative.test.ts`, `roughcut-enhancement.spec.ts` | The creation screen must be open for the preview of the better version |
| Events by time and picture | Implemented and unit tested | `events.ts`, `coverage.ts` | `coverage.test.ts`, and a labelled set in [creative-evaluation.md](creative-evaluation.md) | The app does not correct the wrong clock of a camera |
| Several directions for one story | Implemented and verified. Awaiting human evaluation | `directions.ts`, `sequence.ts` | `creative.test.ts` | The weights are estimates |
| Local language model as director | Implemented but awaiting human evaluation | `director.ts` | `creative.test.ts` with a stand-in, `roughcut-compare.spec.ts` with a real model | Online models: not tried, because that costs money |
| Openings | Implemented and verified. Awaiting human evaluation | `opening.ts` | `roughcut-autocreate.spec.ts` | |
| Review of the edit, and repairs | Implemented and verified | `review.ts`, `editorial.ts` | `engine.test.ts`, `creative.test.ts` | Rules only. No model watches the draft without a click |
| Crop that follows the subject | Implemented and verified. macOS only | `crop-path.ts`, `framing.ts`, `vision/` | `roughcut-reframe.spec.ts` | One detector plans and measures. A clip that the user edited loses the path at a change of the shape |
| Music choice, phrases, long sounds | Implemented and unit tested | `music.ts` | `finishing.test.ts` | No real song tested.  |
| Dissolves, looks, title | Implemented and verified | `shared/creation.ts`, `adapter.ts` | `finishing.test.ts`, `roughcut-autocreate.spec.ts` | No warm or cold tone. Dissolves have unit tests only |
| Captions with word times | Implemented and unit tested | `captions.ts`, `speech.ts` | `captions.test.ts` | |
| Style of a reference video | Implemented and verified | `reference.ts` | `roughcut-reference-style.spec.ts` | HDR files give no colors. The file must have hard cuts |
| Learned preferences | Implemented and verified. Awaiting real use | `edit-diff.ts`, `preferences.ts` | `preferences.test.ts`, `roughcut-reference-style.spec.ts` | |
| Linked originals | Implemented and verified | `host.ts`, media import | `roughcut-linked-media.spec.ts` | No search for moved files. A pack does not contain linked files |
| HEIC photos | Implemented and unit tested | media import | `heicPhoto.test.ts` | No photo from a real phone tested |
| Blind comparison | Implemented but awaiting human evaluation | `compare-viewer.mjs` | `compare-viewer.test.mjs` | |
| Stabilization | Implemented and unit tested against a known movement. Awaiting a test in the real app and human evaluation | `camera-motion.ts`, `stabilize.ts` | `stabilize.test.ts`, `engine.test.ts` | It corrects the shift and the turn, with 8% enlargement at most. It leaves a shot alone when near and far things move differently, such as a walk behind people |
| Speed changes | Not started | | | They break the time of sound and words |
| Sound before its picture | Implemented and unit tested, with the edits of the user around it | `adapter.ts`, `engine.ts`, `renderer/ripple/plan.ts` | `finishing.test.ts`, `plan.test.ts` | Three times in a video at most. No person has heard it |
| Gemini as the director: it watches the clips, chooses the exact cut, and changes its own draft at most two times | Implemented. Tested only with a stand-in | `plan.ts`, `engine.ts`, `video/watcher.ts` | `plan.test.ts`, `engine.test.ts`, `watcher.test.ts`, `roughcut-director.spec.ts` | No real Gemini model has directed a video yet. Photos have notes only from the local model |
