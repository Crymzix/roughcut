# Tests with real footage

All footage stays outside of the repository. The names of files, people and places stay out of this page.

| Set | Content | Rights | Use |
|---|---|---|---|
| L | 50 openly licensed clips, 314 s. 40 of them are slow moves over photos, and 10 are real video | Open licenses | Development, so it is not independent proof |
| D | 26 clips of one day of the owner, 4K square with sound, many of them long | Owner | Development since 2026-12-30. The faults that it showed are corrected, so it is not independent proof |
| N | One night clip of the owner, 127 s, 4K | Owner | Used one time. The app was corrected after it |

Set L is a technical set now, because most of its clips are photos.

The other sets (friends and family, action, a concert, a talk to the camera, a real photo album, a mix, hard technical files) do not exist yet. No set is held out, so no result here is independent proof. They need footage of the owner and an approval.

## Subject in the crop, with labels made by eye

The earlier numbers used the same detector for the plan and for the measurement. For this test, one box around the main subject was drawn by eye on 11 real frames, before the detector ran. The model that wrote this code drew the boxes, not a person. The app then planned the opposite shape, so a wide clip became vertical and a vertical clip became wide. The number is the part of the box inside the crop, against the most that can fit.

| Frame | Fixed center | The app |
|---|---|---|
| Bright object in the dark, near the edge | 0.46 | 1.00 |
| Bright object in the dark, moves | 0.03 | 1.00 |
| Small person walks at the edge | 0.00 | 1.00 |
| Small person in the middle | 1.00 | 1.00 |
| Person walks at the left | 0.00 | 1.00 |
| Two large people in front | 0.88 | 1.00 |
| Hands, close | 0.69 | **0.62** |
| Child in a crowd | 0.63 | 1.00 |
| Child in a group | 0.90 | **0.61** |
| Driver from behind | 1.00 | 0.90 |
| Group in a market | 0.78 | 1.00 |
| **Mean** | **0.58** | **0.92** |

The target is 0.98, so the app does not reach it. It is weaker for close hands, and for a group where it chose the faces behind the labelled child. Eleven frames are a small sample.

## Shake of the camera

Seven real clips, in parts of 3 seconds. The app corrected four, left one as it was because the measurement was not sure, and saw one as still. The sharpness of the mean of ten frames is an independent sign: +9 to +17% on the three best clips, and no clear change or a small loss on two. A large jolt of 55 pixels went away. The app measures the turn of the camera and does not correct it.

## Variants of real clips

A rotated file and a HEIC copy gave the same subject as the original. An HLG copy lost the subject before the correction of this phase (overlap 0.15), and has it now (0.99).

## Full export

The comparison runs export the full video through the same command as the Export button. They decode it, compare it with the preview at each shot, and check the size, the length, the level and the peak. See [creative-evaluation.md](creative-evaluation.md).
