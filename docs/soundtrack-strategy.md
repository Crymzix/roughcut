# Sound and music of the automatic video

## Voices that do not belong

A missing transcript is not proof of silence. On one day of real clips, the speech model missed many voices near the camera. The app now asks a second, independent source: the sound classifier of macOS. It runs on the Mac, needs no download, and gives the share of speech, singing, music and crowd for each second.

`audioRegions.ts` decides if a part of a file can play under another shot. The answer is no for a part with words, for a part with a voice, and **also when the app does not know**. The reasons are `words`, `voice`, `voice_unknown` and `too_short`.

## Music that plays at the place

A cut between two clips with live music breaks the song. When the next shots come from the same place, `placeMusic.ts` lets the sound of one clip go on under them. A shot with words of the story keeps its own sound. The check of the finished video counts the cuts that still break a song.

## Music of the user

| Step | Rule |
|---|---|
| Source | A file that the user drops, or a folder that the user chooses. The app contains no music and downloads none |
| Choice | Length, tempo for the length of the shots, a steady level under speech, and no singer when people talk |
| Edit | `soundtrack.ts` cuts the song to the length of the video, so that its own ending ends the video |
| Level | -14 LUFS, and lower under words |
| No music | One button, and the app remembers it |

**How the edit works.** The app finds the beats, and it compares the harmony and the instruments at each beat. It looks for two places that sound the same and that are a whole number of bars apart. A long song loses the part between them. A short song plays a part again. Without two such places the song stays in one piece and goes out slowly. The result is a new sound file in the project, and the song of the user does not change.

It is a new file and not two pieces on the timeline, because a piece that starts under a clip stops the user from closing a gap there.

## Not known

- **No real song has gone through the edit.** The tests use made music with clear chords. The repository has no licensed music, and the owner gave none yet.
- The app assumes four beats in a bar.
- No person has judged the choice, the join or the ending.

## What is missing

A folder with 10 to 20 songs that the owner may use in shared videos: calm, happy, and energetic ones, some with a singer.
