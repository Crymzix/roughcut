# Automatic video

The user drops videos, photos or a folder on the start screen. The app makes a finished, editable video from them, with no prompt, no key and no other setting. All of this work happens on the computer.

## What the user does

| Step | Control |
|---|---|
| Start | Drop files on "Drop your videos here", or choose files or a folder |
| Wait | A list of eight stages with real counts. Pause, continue and cancel work at each stage |
| Watch | The preview plays in the window, with the length, the shape and the result of the check |
| Export | One button writes the full file into the `output` folder of the project |
| Change | Shorter, longer, faster, calmer, more people, a variation, a stronger opening, an exact length, a shape, music, captions |
| Change one shot | The list of shots has a Replace button for each clip. All other clips, texts and sounds stay |
| Compare | Each result is a version. A version can be shown, restored, named, copied and marked as a favourite |
| Edit by hand | "Edit timeline" opens the normal editor. The clips are native clips |

An open project has the same function behind the "Automatic video" button. New files in the project give a new version, and the old versions stay.

The chat assistant uses the same engine through the tool `refine_video`. A small model only names the change, and the code finds the shot.

## What the app decides

- **Name:** the folder, or the first file.
- **Shape:** the shape of most usable moments. **Size:** 1080 pixels on the short side.
- **Frame rate:** the most common rate of the files, at most 30. Files with 50 or 60 give half of it.
- **Length:** 10 to 20 seconds for at most 5 different views, 15 to 45 seconds for at most 25, and 30 to 90 seconds for more. It never exceeds the footage that is usable.
- **Style:** one of eleven types from the labels, such as sports, food or event. An unclear mix is `mixed`.
- **Crop:** the app looks at five pictures for each second of a shot and finds faces, people and objects. The crop rests when a fixed crop keeps the subject. Otherwise it moves slowly with normal keyframes on the clip, or the shot starts at a different time of the same take.
- **Music:** only a sound file that the user gave. The app does not get or invent music.

## Rules that the code enforces

- The app never writes to an original file. Tests compare the hashes before and after.
- A clip that the user made, trimmed or locked keeps its source, its length and its look through a new cut. It can move in time.
- The app saves the timeline of the user as a version of its own before a change.
- When no better opening exists, the app says so and changes nothing.
- When the footage does not fill the wanted length, the app says by how many seconds.
- Captions use only the words that the speech model wrote down. The app never invents a name, a place or a date.
- A file that cannot be used is in a list with its reason.

## Limits

- **Captions need the speech model** from Settings. A phrase that a cut divides gets its words by their share of the time, so a word can be early or late.
- **The subject finder can fail.** When it finds no clear subject, the crop stays at the point that a viewer looks at first. It needs macOS. A subject or a group that is wider than the crop cannot be in the picture in full.
- **HEIC photos do not work** in this app. They are in the list of files that the app did not use.
- **An import copies the files** into the project folder.
- **The score of a version** compares versions of one project. It is not a grade of the art.

Not built: stabilization, color looks, speed changes, dissolves, sound that starts before or after its picture, titles, reference videos, a watch of the draft by a video model without a click, and import without a copy. [roadmap.md](roadmap.md) has the order.
