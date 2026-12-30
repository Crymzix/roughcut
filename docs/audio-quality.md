# Sound quality of the automatic video

## What the app measures

`audioContinuity.ts` reads the timeline and the level of each file. For each part of the video it knows if it is words, music, recorded sound or silence, and the cause of a silence: the file has no sound, the sound is too quiet, or a layer is muted. A silence that the user made is not a fault.

The result screen says it in words, for example that the clips have too little sound and that music fills the silence.

## What the app does

| Step | Rule |
|---|---|
| Real sound under a silent shot | Only sound of the same file, scene or firm event. The sound of another place would be false. Each part plays one time |
| Fades | A bed goes in and out, and it does not stop between two silent shots |
| Early sound | At most three shots in a video start their sound 0.5 s before the picture. The sound must be clearly louder than before, and it must have no words |
| Late sound | A sentence can end under the next shot |
| Music | From a folder of the user. The app chooses the file that fits the length, the tempo and the words, and it shortens the song. See [soundtrack-strategy.md](soundtrack-strategy.md). It contains no music and downloads none |
| Level | Export at -14 LUFS, and at most -1.5 dBTP |

A sound that the user placed, muted or changed stays as it is.

## Results with real clips

The same 50 clips. 33 of them have no sound at all.

| | Before, local | Now, local | Before, Gemini | Now, hybrid |
|---|---|---|---|---|
| Silent time | 50.4 s | 36.4 s | 37.7 s | 28.9 s |
| Share with sound | Not recorded | 34% | Not recorded | 46% |
| Longest silence | Not recorded | 10.8 s | 18.3 s, measured on a new export of the same cut | 11.0 s |
| Loudness | -14.1 LUFS | -13.7 LUFS | -14.0 LUFS | -14.0 LUFS |

**The videos are still silent for more than half of the time.** No scene with a related sound is left, so only music can fill it. A video from clips with sound has no silence of one second or more, see `roughcut-audio-continuity.spec.ts`.

## Not known

- No person has listened to the fades, the early sounds or the beds.
- No real song has gone through the choice, the beat and the ending.
- The app removes no noise and no wind.
