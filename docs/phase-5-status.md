# Phase 5: from automatic editing to videos that people share

**The question of this phase has no answer yet.** Only a person can say that a video is worth sharing.

This page uses the labels of [phase-4-status.md](phase-4-status.md).

## Start

The owner rated both videos of Phase 4 as bad and gave no reasons. The files show three facts: most clips were moved photos, no music played, and the score did not see either. [creative-evaluation.md](creative-evaluation.md#the-first-rating-2026-12-30) has the numbers.

## The rating of the real day, 2026-12-30

The owner said about the fourth video: it gets better, it has no cohesive story, it needs narration, and they are not sure that they would share it.

The files agree. The app saw only four events in the day, the story model chose only the order of these four blocks, one block filled more than half of the video, and no words joined the parts. A test asked the local model for five to seven steps from the descriptions of all shots. The steps were weak: neighbor shots, repeated places and invented feelings. Only the person who was there knows the story, so the app now asks for it.

A fifth video follows seven test sentences, with the sentences as text and without a voice. It is 34 seconds long and has 14 shots. In a sheet with one picture of each second, all seven sentences have pictures that fit, in the order of the day. One shot in the restaurant is weak, and the live music still breaks two times. The owner has not rated it. The record of this run says `fallback`, because the check expected the version of the app and not the version of the story. The check is correct now, but the run was not repeated.

## State of each release

| Release | State | What works | Open |
|---|---|---|---|
| A. Understand the poor results | Verified, real footage. Awaits a person | One real day of the owner replaces the photo clips. Real movement against moved photos. Voices stay out of the background. A judgment of readiness apart from the comparison | The rating. More kinds of footage |
| B. Sound | Verified with made music. Awaits real songs | Music of a place goes on over cuts. A song gets the length of the video and keeps its ending. Songs without a singer under words | Real songs with a license |
| C. Story | Partial | The order of time inside an event, a share for each event, fewer jumps between two files. The video follows the sentences of the user, with the voice of the user over it | The rating of a video with a story and a voice. A draft of the sentences from a strong model |
| D. Comparisons | Partial | New names P5-L, P5-HR, P5-H and P5-F, so old results keep their meaning. Technical and creative footage are apart | Paid runs need an approval. P5-R does not exist |
| E. Picture | Partial | Fast turns of the camera lose | White balance, slow motion |
| F. Product | Not started in this phase | | See [production-readiness.md](production-readiness.md) |

## Faults that the real day showed

| Fault | Cause | Correction |
|---|---|---|
| The video mixed the hours of the day | The search paid the cost of a late event too late | Paths in the order of time join the search, and two shots can change places |
| Two market clips alternated A-B-A-B for 45 seconds | All clips inside 15 minutes counted as the same time, and the time inside a long file did not count | Each shot has its own time, and a return to a file costs points |
| The market filled 24 of 39 shots | Nothing limited an event | Each event has a share, by the number of its files |
| A market shot came between the dinner and the hotel | A repair looked only at the picture | A repair takes only footage from the same time |
| Smeared pictures | An even, fast turn counted as steady | The speed of the turn counts |
| Songs of the restaurant broke at cuts | Each shot had only its own sound | The sound of one clip goes on |
| The better version took four minutes to render | The large copies for the export were made at the same time | They wait until the study ends. An export of the user starts them at once. The first correction failed, because the app's own preview released them too |
| Shots of one long clip went back in time | Parts nearer than three minutes could go in each order | The parts of one file go forward. Each shot compares with the latest time already shown in its event |
| A clip still went back in time without a repair | A better picture gained more than the cost of the wrong order | The cost is higher. A replay of the day had no step back in the styles that follow the time. The value of the video fell by at most 0.015 |
| Almost equal shots of one clip followed each other | In the order of time, the parts of a long clip stand together. A higher cost only brought back steps in time | One of the shots goes away before the app shares the time, if the other sources can still fill the video. In a replay with two saved analyses, such cuts fell from 43 to 0 and from 26 to 0, with no step back in the styles that follow the time. The next video of the real day has none |
| A repair turned the time back inside a clip | The repair allowed three minutes, also between parts of one file | A repair keeps the parts of one file in order |
| The readiness said that words are not clear | The check compared a background sound with the picture above it | Only the sound of the shot itself must match its picture |
| A new video failed when the user asked for it just after the last one | A large copy of one 4K file had just started. It kept the memory for more than six minutes, and the render of the preview had none | A new video stops the large copy, which starts again after it |
| The small timeline pictures slowed down the analysis | They used software decode | Hardware decode, with software as the reserve. One 4K clip: 22 s before, 3 s after, the same pictures |

A run of the comparison can miss the local model, because macOS deletes old files from temporary folders and the test profile was there. The run then has the state `fallback` and does not count.

## Known faults without a correction

| Fault | Cause | State |
|---|---|---|
| The first export of 26 clips (22 GB, HEVC 10-bit, 3840×3840) waited 52 minutes. The export itself took 13 seconds | The upstream rule makes a complete large copy of each 10-bit or HEVC file, also when the video shows only seconds of it | Open. It is the first task of Release F |
| The true peak of one export was −0.3 dBFS. The limiter holds −1.5 dB | The AAC encoder adds the difference. The samples do not clip | Open. The check of the export stays strict |
| One spoken sentence was cut off in the fourth video of the real day | Not known yet. The shot is 4.6 seconds long, and the check found the fault after the last repair | Open |
| The live music of the place still breaks at some cuts | The shots come from different places, and no song is there to join them | Open until real songs are available |

## What blocks a better answer

| Missing | Why |
|---|---|
| The real sentences and the voice of the owner | The test sentences come from the pictures, and no video has narration of a person yet |
| Songs that the owner may use | No video has intended music yet |
| A day with friends or family, an action day, a concert, a video with talk to the camera, a real photo album, a mix | One day is one kind of footage, and it is now development footage |
| One video that a person cut from the same day | Without it, nobody knows how far the app is from a person |
| An approval for a paid Gemini run | Local and Gemini have no comparison on real footage |
