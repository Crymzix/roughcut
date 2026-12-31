# Decisions

Upstream decisions are in [adr/](../adr/). This folder holds the decisions of Roughcut.

| Decision | Reason |
|---|---|
| Build on WeftCut `v0.9.3` instead of a new editor | It already has the timeline, renderer, export and MCP server, and the foundation test passed. |
| Keep upstream file types, command names and variables | They are contracts. A rename makes each upstream merge harder and gives the user nothing. |
| Name the app Roughcut, and use that name wherever the app speaks about itself | The app is for any video, so the name must not point to one subject. |
| Keep the WeftCut name in file types, the `weftcut` command, links, license text and code identifiers | These are contracts or say where the code comes from. The license note asks a modified build to say its origin. |
| Use a different bundle id and turn the updater off | The app must not replace, or share settings with, an installed WeftCut. |
| Put the inspector above the assistant, both always visible | The user must see a clip's properties and the agent's work together. |
| Give the timeline 34% of the height, not 28% | At 28% only two tracks fit, and clips on a third track were out of view. |
| Give the inspector and assistant column the full window height | The chat and a plan need the space. The timeline is below the media and the preview only. |
| Show all tracks by default | Upstream shows only A roll and B roll, so the user did not see the titles that the assistant added. |
| Try each assistant edit on a private copy, then adopt it | An error in one command must not leave half of an edit, and the edit must be one undo step. |
| Keep assistant data in its own `assistant.db` | The chat, cost and clip origin stay out of the project format of upstream. |
| Use the Anthropic SDK, and one chat-completions client for the other services | The SDK gives the full function of the default model. One client covers four services. |
| Ask before the first message to each service address | The user must know which text leaves the computer. |
| Leave the upstream release workflow unchanged | This project does not publish. The script tests hold that workflow to its own names. |
| Use Apple Vision for labels, text and faces | It is on each Mac, needs no download, no key and no upload. The cost: macOS only, and a fixed list of nouns. |
| Use the SQLite that is in Electron's Node | It has full-text search and adds no native dependency. |
| Key the analysis by file content, not by project | Two projects with the same footage pay for one analysis. |
| Start the analysis only when the user or an agent asks | It uses the processor for a long time. |
| Increase the agent tool text budget by 1,000 bytes | The two footage tools give a capability that no other tool has. |
| Find beats in our own code, not with a library | The method is small and known. The usual libraries are Python or have a license that is a problem for an app. |
| Measure faults with fixed rules, not with a model | The check is free, private and repeatable, and the assistant gets the same result as the user. |
| Protect a moved clip by its place in the order | Assistant edits shift later clips in time, so a time change alone does not show that the user moved a clip. |
| "Make this" fills the message box and does not send | The user reads and changes the request before it costs money. |
| Local only is the default profile | Nothing leaves the computer until the user chooses a service and gives consent. |
| Send footage to an online service only after its own permission and a click that shows the cost | The library reads all private footage. A user who wants an online assistant did not agree to that. This replaces the rule to never send footage, because only an online model takes video with sound. |
| Store each analysis step apart, with the name of its model | A new speech model must not repeat the picture work. |
| Search all vectors in memory, with no vector database | It takes less than 0.1 seconds for the test library, and it adds no dependency. |
| Run ONNX models on the processor, not with Core ML | Core ML was slower for these models on an M5. |
| Give the footage workers their own memory limit | The upstream limit is 2,252 MiB on 16 GB, and the description model needs 3.2 GB. |
| Run one large model at a time | Two of them together can fill 16 GB of memory. |
| Recommend Claude Opus 5.6 for the assistant, and keep the local model as a private choice | The local model fails exact edits. A test with real edit jobs puts the earlier Opus version in the first group, at half the price of its rivals there. |
| Correct a plan in code, and do not refuse it | A small model broke the rules of its prompt, and sent the same plan again after each refusal. |
| Ask for pictures apart from text, for each service | A person can be recognized in a picture. A user who agreed to send text did not agree to that. |
| Make each picture again from its pixels | A phone photo can hold its position and other private data. |
| Delete the stored pictures when the permission ends | Each request sends the full chat, so old pictures would leave the computer again. |
| Let Gemini watch and Claude edit | Claude takes no video. The notes are text, so each clip is paid for one time, and any assistant can use them. |
| Send small copies in the request, not with the File API | The File API keeps a file for 48 hours. A small copy also has no metadata of the original. |
| Use the normal export for the video check | It gives the exact picture and sound of the result. A second render path could show different faults. |
| Need macOS 14 or later, not 13 as upstream | The library that runs the local models does not load on macOS 13. |
| Choose the shots in code, not with a model | The first video must work without a model, a key or a cost. A small model also failed to exchange one shot. |
| Give the creation engine its own `creation.db` | Jobs, versions and measurements stay out of the project format of upstream. |
| Save each result as a full copy of the timeline | A restore is exact, and a version does not depend on the versions before it. |
| Keep a clip of the user through each new cut, and let it move | Its content is the work of the user. Its place depends on the new length. |
| Measure the rendered preview, not the plan | A black part or a wrong level can come from the render itself. |
| Continue a job after a restart only when its project opens | The app must not change a project that the user did not open. |
| Turn captions off at the start | The words come from a model and can be wrong, so the user asks for them. |
| Let a temporary preview read the 720p copy | The full-size copy of one 4K clip took three minutes. An export of the user still waits for it. |
| Copy files into the project by default, and link originals only when the user turns that on | A copy travels with the project. A link saves disk space for footage on an external drive. |
| Mark a linked original with an optional field of the media item | The upstream format already holds a file outside the folder, but it copies that file at the next open. The mark stops the copy. An optional field needs no new format version. |
| Copy each file that an agent imports, also when the user links originals | An agent often imports a temporary file, and a link to it would break. |
| Convert a HEIC photo to an upright JPEG with `sips` | Each Mac has it, and the preview, the exporter and the analysis read JPEG already. |
| Show the first video before the local models finish | The user can export in about one minute. A better version is an offer, not a change. |
| Let the language model name a direction, and let code choose the shots | The local model breaks exact rules. The code can check a direction. |
| Move the crop with normal keyframes | The user can change them in the editor, and the preview and the export use the same path. |
| Let the sound of a shot start 0.5 s before its picture, at most three times in a video | An earlier version was taken out, because the timeline refused “delete and close the gap” on the clip before it. The ripple planner now treats the picture as the anchor of its sound, so that edit works. The sound gets its own track, and it starts early only where the file has earlier sound without words. |
| Change the ripple planner of the upstream source for that | The refusal was in the planner, so a workaround in the creation engine could not remove it. `renderer/ripple/plan.ts` has one new rule and one new list, `cuts`. |
| Offer looks without a warm or cold tone | The renderer has no effect for color temperature. A tint would also change the skin. |
| Correct the shake with position keys on the clip | The bundled `ffmpeg` has only `deshake`, which moves the edges into the picture. The app measures the camera itself, enlarges the shot by 8% at most, and writes normal keys, so the preview, the export and the user see the same thing. An unsure measurement changes nothing. |
| Correct the turn of a shaking camera with rotation keys | The camera measurement already gave the turn. The enlargement stays at 8% at most, so a large turn is corrected only in part. |
| Match only the light of neighbour shots, not the color | The clips have a brightness effect. White balance needs a new effect in the preview and the export, and a match of contrast or saturation would mix with the looks. |
| Let the director give the story and let code correct the exact cut | The director sees why a moment is good. It gives times that cut words or repeat a scene. Each change of the app has a named reason that the user can read. |
| Fill a silent shot only with the real sound of the same scene or event | The sound of another place would be false. A shot without a related sound stays silent, and the app says so. |
| Put no sample music into the app | Each song needs a license that covers the videos of the user. The user can choose a folder with music. |
| Search moved originals only in a folder that the user chooses, and compare the content | A search of the whole computer would read private folders. A file with only the same name can be another recording. |
| Offer an unused part of a clip for “another shot” | With few clips the video already uses each one, so the button did nothing. |
| Leave speed changes out | They change the sound and the time of the words. The fast and calm versions change the length of the shots. |
| Show no news window on a new installation | It covered the place to drop footage, and it spoke of older projects that a new user does not have. |
| Make the comparison page a local file | The videos can be private. The page has no server and sends nothing. |
| Let the plan of Gemini win without a score | The score of the app measures sharpness and variety. It cannot see why a moment is good, so it could refuse a better plan. |
| Ask for one permission for all new videos | A click for each video would stop the automatic work. The cost, the monthly limit and the button to turn it off stay on the screen. |
| Keep the first video without a model | It needs no service, and it is there when the service fails. |
| Look for `cargo` in the Homebrew folder of `rustup` too | Homebrew does not put it on the path, so `npm run dev` stopped on a Mac with this installation. |
| Ask for the Gemini key on the start screen | A user who has a key wants to use it from the first video. A wrong key shows before the footage, not after it. |
| Gemini 4 Neon as the director, not Carbon | It has the same or better published scores and costs 25% less. [frontier-models.md](../frontier-models.md) has the comparison. |
| Look for the `Motifs/` and `Fonts/` folders one more time after the watch starts | macOS does not report a folder that appears while a watch starts, so the app ignored it until the project opened again. |
| Limit the true peak of the export at -1.5 dBTP, not the sample peak at -1 dB | The old limiter let peaks between the samples reach +2.6 dB, and AAC added more. The limiter also delayed the sound by 5 ms. This replaces that part of ADR 0019. |
| Recommend a second version only with a clear reason | A score that differs by 2 points says nothing. An equal result says that both are good, and the first video stays. |
| Correct the camera shake with normal keyframes, measured in the app | The user can change them, the preview and the export agree, and no new library comes in. |
| Let a comparison run use a paid service only with a file that the owner approved | A saved key is not a permission to spend. The file names the footage, the models, the budget and an end date. |
| Add Gemini and Qwen-Audio as voice services, and put OpenAI last | The old voice sounded poor. Gemini uses the key that is already there, and Qwen-Audio has the best cloned voices for its price. [frontier-models.md](../frontier-models.md#voices-for-voiceover) has the comparison. |
| Clone voices with an online service, not on the computer | The local model has the lowest score, and no engine without Python is verified. |
| Clone only after a confirmation, and never from an agent | A voice belongs to a person. The app and its main process both refuse without the confirmation, and no agent tool can clone or delete a voice. |
| Keep no copy of a voice recording | The voice is in the account of the user at the service, so a copy here adds only risk. |
| Judge the readiness of a video in one module, `shareReadiness.ts` | The plan named three modules. The gate would only read the result of the other two, so one module holds the facts, the rules and the state. |
| Show the state of a video in words, and no total number | The app gave 88 of 100 points to two videos that the owner would not share. |
| Measure movement apart from the camera, with signals version 3 | A camera move over a photo looked like action to each older measurement. All files are measured again one time. |
| Use the sound classifier of macOS next to the speech model | The speech model misses distant voices. The classifier runs on the Mac and needs no download. |
| Do not use a sound under another shot when the app does not know what it holds | A missing transcript is not proof that nobody talks. |
| Write a shortened song as a new sound file | Two music pieces on the timeline block “delete and close the gap” when the second one starts under a clip. |
| Hold the large copies back until the better version is ready, and stop one that runs when a new video starts | They made its render take four minutes, and one made the next video fail. An export of the user starts them at once. |
| Give each event a share of the shots, by the square root of its number of files | One long event filled two thirds of a day. |
| Decode the small timeline pictures with the hardware, with software as the reserve | One 4K clip of 13 s needed 22 s in software and 3 s in hardware, with the same pictures. This step competed with the analysis of the new video. |
| Send the style only when the user writes one | The key of the voice cache then stays the same for old voiceovers, and nobody pays for them again. |
| Let the user write the story, one sentence for each step, and find the shots for it | The owner missed a cohesive story. The local model could not write one: its steps repeated places and invented feelings. |
| Give the narration of the automatic video a level of its own, with the other sound 12 dB lower under it | A viewer must understand each word, and the place must still be there between the sentences. |
| Set the Dock icon when the app runs from the source code, with its own picture | macOS ignores the icon of a window and shows the icon of Electron. It draws this picture as it is, so the picture has the usual margin. |
| Set equal loudness with the volume of the clip, not with an effect | One file can hold loud and quiet parts, and an effect treats the whole file. |
| Refuse to stabilize when the picture does not agree on one movement | On real clips from a walking camera, a wider limit gave a message of success with almost no change. |
| Work on `develop`, and keep `main` for releases | The owner asked for it. |
| Keep the word style of a caption in its metadata, not in the project schema | A schema number of our own would clash with the next number of WeftCut. |
| Write a README for Roughcut only, with one line about WeftCut | The owner does not want to show the material of WeftCut. The license and the name rules ask only for the origin. |
| Write our own contributing guide, security page and issue forms | The pages of WeftCut sent reports about Roughcut to the maintainer of WeftCut. The license, the notices and the trademark page stay. |
| Send the links of the app to the Roughcut repository, and open the notes file for "Full Release Notes" | Bug reports about Roughcut went to WeftCut. The Roughcut repository has no release pages, so a link to one gives an error. |
