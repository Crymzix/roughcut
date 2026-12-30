# Is the video ready to share?

The app gave 88 of 100 points to two videos, and the owner would share neither. That number compared versions. It did not say if a version is good. Two different questions now have two different answers:

| Question | Where | Answer |
|---|---|---|
| Which version is better? | `versionComparison.ts` | One version, or “either” |
| Is this version ready to share? | `shareReadiness.ts` | One of five states, with reasons |

The better one of two weak videos stays weak, because the second question never looks at another version.

## States

| State | Rule |
|---|---|
| No clear problem found | Each part is good |
| Look at this video before you share it | A part is only fair, or one or two parts have no measurement |
| This video needs more work | A part is poor |
| There is too little footage | Fewer than three usable files and fewer than three shots |
| The app cannot judge this video | No finished video, or three or more parts have no measurement |

The parts are the picture, the movement, the opening, the ending, the story, the variety, the cuts, the speech and the sound. **A part without a measurement gets no credit.**

The screen shows the state and the reasons in words, and it shows no number for the total. The user can always export.

## Limits

- The limits in the code are rules of an engineer. No rating of a person set them.
- “No clear problem found” does not mean that the video is good.
- The app does not measure humor, emotion, or the meaning of a moment.
