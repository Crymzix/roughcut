# What a source file really holds

A camera move over a photo changes each picture, so a simple measurement calls it video. The first comparison footage was mostly such files, and the result was a slide show with a high score. The app now looks for movement that the camera does not explain.

## Method

`camera-motion.ts` divides the picture into blocks and finds where each block goes in the next picture. The common movement of the blocks is the camera. Two values stay:

| Value | Meaning |
|---|---|
| `own` | The share of the blocks that do not go with the camera |
| `left` | The difference in light that stays after the app removes the camera movement |

Compression can give one of the two. Movement gives both. The app compares two pictures each second, and it does this on the Mac.

`sourceContent.ts` gives one kind for each file: real movement, a camera that stands still, a talking person, a screen recording, a moved photo, a frozen video, a photo, or unknown. **Unknown is an answer.** An unknown file has no disadvantage. The app never refuses a file because of its kind.

## What the app does with it

- The movement score of a moved photo is 0. Before, a pan over a photo got a good score for action.
- The result screen says when most of the video is photos. It is a note and not a fault, because a photo film can be what the user wants.
- The comparison test marks footage as `technical` when more than half of the known files are moved photos. A person must not judge the creative quality from such footage.
- A fast turn of the camera costs points, because the shutter smears the picture. The limit is a speed at which a detail crosses the picture in 2.5 seconds.

The results stay in the footage library with the hash of the file and the version of the measurement.

## Results

| Files | Result |
|---|---|
| 40 openly licensed clips that are moves over photos | 40 of 40 are moved photos |
| 26 clips of one day of the owner | 24 have real movement, 2 have a camera that stands still |
| 9 other real clips | 6 have real movement, 3 are unknown because they are too dark or plain |
| Made cases: 4 moves over a photo, 1 frozen video, 1 shaky photo, 1 black video | 4 moved photos, 1 frozen video, 2 unknown |

**The limits come from these same files, so this is not independent proof.** No real clip was called a photo.

## Not done

- The app does not know a time lapse. It calls it real movement or unknown.
- No screen recording and no spoken video of the owner was in the test.
