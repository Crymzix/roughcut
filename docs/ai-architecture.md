# AI architecture

Two kinds of agent can edit a project. Both go through the single writer in the main process, so their edits take the same path as a manual edit.

- **The built-in assistant**: the Chat tab of the AI Assistant panel. The code is in `apps/desktop/src/main/assistant/`.
- **An external agent** (for example Claude Code): it connects to the MCP server on `127.0.0.1`. See [mcp.md](mcp.md).

## The built-in assistant

1. The user sends a message in one of four modes. **Ask** only reads. **Plan** shows a plan. **Edit** shows a plan for a new video, and changes an existing one directly. **Autopilot** also puts a plan on the timeline without a question.
2. The model has ten tools. It reads with `read_timeline`, `describe_footage`, `search_footage` and `review_video`. With permission, an online model also sees pictures through `look_at_footage` and `look_at_video`, and a video model watches the result through `watch_video`. It answers with `suggest_stories`, `propose_plan` and `edit_timeline`. It has no file tool and no shell tool.
3. Zod validates each tool input. Deterministic code converts a plan or an edit to commands, and the model never calculates frame positions.
4. The adapter tries the commands on a private copy of the project (`rehearse`). An error in one command refuses all of them, and the model gets the reason.
5. The app makes a checkpoint, then adopts the result as one undo step (`adopt`). If the user changed the project in the meantime, the app refuses the edit.

`suggest_stories` shows cards with pictures. **Make this** writes the request into the message box, and the user sends it.

The loop stops after 16 steps, at a spending limit, or when the user clicks Stop.

## Protection of manual work

- A locked clip or track always refuses.
- The app records each clip that the assistant makes. A clip from the user, or an assistant clip that the user trimmed or moved to another place in the order, is protected. A move that changes only a gap does not protect the clip. When two neighbours change places, both are protected, because the app cannot know which one moved. The assistant can change it only when the user turns on "Can change my clips" for that message.
- "Go back" on an edit restores the checkpoint from before that edit.

## Quality review

`review.ts` measures faults: a black gap, a black or poor shot, a repeated or almost equal shot, a shot that is too short or too long, a slow start, text that is too fast to read, a picture that is enlarged more than two times, and music that ends early. It judges no taste. The model gets the result after each edit. The user gets it from **Check video**, which needs no key and sends nothing.

## Services and keys

| Service | Protocol | State |
|---|---|---|
| This computer (Qwen3-VL-4B) | Chat completions to our own `llama-server` | **Experimental.** Tested with the real model: see [model-benchmarks.md](model-benchmarks.md) |
| Anthropic (recommended, see [frontier-models.md](frontier-models.md)) | Official SDK | Built, tested against a stand-in, **not with a real model** |
| OpenAI, Gemini, Ollama, custom address | Chat completions | Built, tested against a local stand-in, **not with the real services** |

- Electron `safeStorage` encrypts the key. After you save the key, the app never sends it back to the window, to the model, or into the project.
- An address must use `https`, or `http` on this computer.
- Claude Opus 5.6 and Sonnet 5.6 can refuse a request. The app then lets the service use its default fallback model. Claude Opus 5.6 needs an account with 30-day data retention.

## Cost

The app has a limit for one message (US$1) and for one month (US$10). Before each request it reserves the highest possible cost, and it stops if a limit does not allow that cost. Prices are in `src/shared/assistant.ts`, and they can become old. The bill of the service is the final amount.

## What leaves the computer

The app asks once for each service address before it sends anything. It sends the chat, file names, picture labels, descriptions of shots, the words that people say in the clips, text that is visible in pictures, face counts, clip times and the names of music files. It does not send video files, sound or file paths to the service of the assistant. When an error names a path, the model gets a general sentence, and the log of the app keeps the cause.

**Pictures need a second permission**, for each service address, and it is off by default. Without it, the assistant reads only the descriptions that a model on this computer made.

- `look_at_footage` shows chosen moments, and `look_at_video` shows the middle of each clip on the timeline, with its titles. One call gives at most 12 pictures, and the longest side is at most 768 pixels.
- The app makes each picture again from its pixels, so a photo sends no position and no other metadata.
- The chat shows a line for each group of pictures. Their size counts before the request, so the limits for the cost include them.
- When the user turns the permission off, or selects a service that does not have it, the app deletes the stored pictures of the chat before the next message. The service can still hold the earlier ones.
- A new permission for text resets the permission for pictures. The model of the app on this computer has no picture tools.

## Watch with Gemini

A video model sees movement and hears sound, which still pictures cannot show. **Videos need their own permission** in **Find Moments**. It is off by default, and it ends when the user selects **Local only**. The code is in `src/main/video/`.

1. The user sees the number of clips, their length, the expected cost and the highest cost, then clicks **Send and watch**. Nothing starts without this click.
2. For each part of at most 120 seconds, ffmpeg makes a small copy: at most 640 pixels, 10 pictures for each second, mono sound, no metadata. The app does not send the original file, its name or its position. It deletes the copy after use.
3. Gemini gets the copy in the request itself (`generateContent`), so the app does not use the file storage of Google. The model sees 2 pictures for each second. A very fast action can fall between them.
4. For each moment the answer gives the action, the sound, a fault, the best instant, and marks for an opening and an ending. The app checks the form. It replaces a best instant outside the moment with the middle.
5. The notes stay in `library.db` for each file. A stop or a failure keeps the finished notes, and a second project does not pay again. Poor and black shots are not sent.

Search finds words in the notes. The assistant gets them in `search_footage`, and `from: "best"` puts a shot around the best instant.

`watch_video` exports at most 120 seconds of the timeline to a private cache folder, sends a small copy, and gives the assistant a report with times. The chat shows a line for it. The export window shows the progress and closes at the end, and the app deletes the file. The cost counts in the limit for the message and the month.

When the user turns the permission off, the text notes stay. Google can still hold earlier copies for a limited time. Google uses content from an unpaid project to improve its products, so the app asks for a project with billing. The app cannot check this.

The default profile is **Local only**. Then no online service can get anything, and the assistant uses the model on this computer. Consent to a service changes the profile to **Balanced**. See [model-management.md](model-management.md).

## The assistant on this computer

It has a context of 24,576 tokens. When a chat does not fit, the app sends the old tool results as a short note, and the stored chat does not change. An online service always gets the full history, because a changed history can be refused.

## Safety rules

- A model never writes project files and never runs shell commands.
- File names, picture text and model output are untrusted data, not instructions.
- An operation outside its approved scope fails as a whole.
