# Automatic video

The user drops videos, photos or a folder on the start screen. The app makes a finished, editable video from them, with no prompt, no key and no other setting. All of this work happens on the computer.

## What the user does

| Step | Control |
|---|---|
| Start | Drop files on "Drop your videos here", or choose files or a folder |
| Wait | A list of eight stages with real counts. Pause, continue and cancel work at each stage |
| Watch | The preview plays in the window, with the length, the shape and the result of the check |
| Export | One button writes the full file into the `output` folder of the project |
| Change | Shorter, longer, faster, calmer, more people, a variation, a stronger opening, an exact length, a shape, music, captions, a look, a title |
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
- **Shake:** the app measures the camera in each frame of a shot. When a hand shakes the camera, the picture moves against the shake with normal keyframes, and the app enlarges it by 8% at most. A pan stays. A still shot, a rapid movement, a photo and a shot that the app cannot measure well do not change. **Keep the camera shake** shows the shots as they are.
- **Music:** only a sound file that the user gave. The app does not get or invent music.

- **Sound:** the music gets lower under each spoken phrase and rises again in long pauses. In a few places, the natural sound of a shot continues for 0.7 seconds under the next shot.
- **Dissolves:** only between shots that are more than six hours apart. All other joins are hard cuts.
- **Looks:** natural, cinematic, documentary, vivid and film. A look changes contrast, highlights and saturation. The user chooses it, and the start is natural.
- **Title:** only the words of the user, for 3.5 seconds at the start. The app never writes a title.

## The second look

The first video comes from fast measurements. With local models in Settings, the app then studies the footage in the background: pictures, descriptions, meaning and story. It makes a second version only when that version scores higher. The user can watch the first video, export it or edit it at the same time. An edit of the user stays, and the timeline never changes without a click.

The app also tries several directions for the story, such as time order, a strong moment first, or people. The user can choose one.

## Rules that the code enforces

- The app never writes to an original file. Tests compare the hashes before and after.
- A clip that the user made, trimmed or locked keeps its source, its length and its look through a new cut. It can move in time.
- The app saves the timeline of the user as a version of its own before a change.
- When no better opening exists, the app says so and changes nothing.
- When the footage does not fill the wanted length, the app says by how many seconds.
- Captions use only the words that the speech model wrote down. The app never invents a name, a place or a date.
- A file that cannot be used is in a list with its reason.

## Reference style

The user can choose a finished video with a good rhythm. The app measures it on this computer: the length of the shots, the opening, the pace and the energy over time, the camera movement and the colors. It saves only these numbers with a name. The file does not enter the project, and nothing of its picture or sound goes into the video.

A style changes the usual shot length, the difference between shots, the opening, the pace of each part and the wish for movement. The strength goes from 0 to 100 %. The normal limits of the app stay: a shot is between 0.7 and 5.5 seconds. The colors of the style change contrast and saturation a little, when the user chose no look. After a delete, the next cut is automatic.

## What the app learns

- **Evidence:** a changed shot length, a new first shot, or a changed music level in a version that the user saves, exports or marks as a favourite. Also the pace, length, shape and captions that the user asked for with the buttons in an exported or favourite version.
- **No evidence:** the work of the app, repairs, an undo, a version that the app saved by itself, and changes of the assistant.
- **Limits:** a preference needs the same change at least 3 times, and most of the changes must agree. One project has a limited weight. The weight halves in 180 days.
- **Types:** each project type has its own preferences. A general value needs evidence from two or more types.
- **Control:** the user sees each preference with its number, can turn the function off, and can forget all. The buttons of a project win over a preference.

## Limits

- **A reference needs hard cuts.** The app does not measure dissolves, or the balance of speech and music. It gives no colors for an HDR file. A reference has at least 3 shots and at most 20 minutes.
- **A deleted shot teaches nothing**, because the app cannot tell who deleted it. A change that an outside agent makes over MCP looks like a change of the user.

- **Captions need the speech model** from Settings. The speech model gives the time of each word, and those times can be wrong by a part of a second.
- **The subject finder can fail.** When it finds no clear subject, the crop stays at the point that a viewer looks at first. It needs macOS. A subject or a group that is wider than the crop cannot be in the picture in full.
- **The shake correction moves the picture, and does not turn it.** It leaves a shot alone when near and far things move in different ways, such as in a walk behind people.
- **HEIC photos work on a Mac only.** The app makes an upright JPEG copy in the project folder. A photo that macOS cannot decode is in the list of files that the app did not use.
- **An import copies the files** into the project folder, unless the user turns on **Link imported files, do not copy them** in Settings. A linked file must stay where it is, and its drive must be connected.
- **The score of a version** compares versions of one project. It is not a grade of the art.

Not built: speed changes, sound that starts before its picture, and a warm or cold look. [creative-intelligence.md](creative-intelligence.md) gives the reasons. [roadmap.md](roadmap.md) has the order.

## Gemini as the director

The user adds the key one time, on the start screen or in Settings under "Footage analysis", before there is any footage. The app checks the key with a free request. The window shows a usual cost and what leaves the computer. The screen of each automatic video has the same switch, with the cost of that video. It then works for each new video, until the user turns it off. The monthly limit of the assistant also counts here.

1. The app makes the first video on the computer, as before.
2. Gemini watches small copies of the best clips, at most 60 minutes for one video. It never pays for the same clip two times.
3. `gemini-4-neon` gets the notes, the spoken words and the times of all shots. It answers with the exact cut: the shot, its start and its length.
4. The app corrects only the arithmetic: each cut stays inside its footage, on whole frames, and near a beat. The score of the app cannot refuse the plan.
5. Gemini watches the draft and can change it, at most two times. This needs the open screen of the automatic video, because the draft uses the timeline.
6. The new version stands next to the first video. The timeline of the user does not change.

A change such as "Shorter" or "Try a variation" goes to the director again. Another shape or another choice of music keeps its cut. When Gemini fails, the app uses its own rules and shows the reason. A clip that the user edited stays, and then only the order of the plan counts.
