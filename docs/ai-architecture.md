# AI architecture

Two kinds of agent can edit a project. Both go through the single writer in the main process, so their edits take the same path as a manual edit.

- **The built-in assistant**: the Chat tab of the AI Assistant panel. The code is in `apps/desktop/src/main/assistant/`.
- **An external agent** (for example Claude Code): it connects to the MCP server on `127.0.0.1`. See [mcp.md](mcp.md).

## The built-in assistant

1. The user sends a message in one of four modes. **Ask** only reads. **Plan** shows a plan. **Edit** shows a plan for a new video, and changes an existing one directly. **Autopilot** also puts a plan on the timeline without a question.
2. The model has four tools: `read_timeline`, `search_footage`, `propose_plan`, `edit_timeline`. It has no file tool and no shell tool.
3. Zod validates each tool input. Deterministic code converts a plan or an edit to commands, and the model never calculates frame positions.
4. The adapter tries the commands on a private copy of the project (`rehearse`). An error in one command refuses all of them, and the model gets the reason.
5. The app makes a checkpoint, then adopts the result as one undo step (`adopt`). If the user changed the project in the meantime, the app refuses the edit.

The loop stops after 16 steps, at a spending limit, or when the user clicks Stop.

## Protection of manual work

- A locked clip or track always refuses.
- The app records each clip that the assistant makes. A clip from the user, or an assistant clip with a later manual trim, is protected. The assistant can change it only when the user turns on "Can change my clips" for that message.
- "Go back" on an edit restores the checkpoint from before that edit.

## Services and keys

| Service | Protocol | State |
|---|---|---|
| Anthropic | Official SDK | Built, tested against a stand-in, **not with a real model** |
| OpenAI, Gemini, Ollama, custom address | Chat completions | Built, tested against a local stand-in, **not with the real services** |

- Electron `safeStorage` encrypts the key. After you save the key, the app never sends it back to the window, to the model, or into the project.
- An address must use `https`, or `http` on this computer.
- Claude Opus 5.6 and Sonnet 5.6 can refuse a request. The app then lets the service use its default fallback model. Claude Opus 5.6 needs an account with 30-day data retention.

## Cost

The app has a limit for one message (US$1) and for one month (US$10). Before each request it reserves the highest possible cost, and it stops if a limit does not allow that cost. Prices are in `src/shared/assistant.ts`, and they can become old. The bill of the service is the final amount.

## What leaves the computer

The app asks once for each service address before it sends anything. It sends the chat, file names, picture labels, text that is visible in pictures, face counts and clip times. It does not send video, pictures, sound or file paths. **The model therefore does not see the pictures.** It chooses from the labels of the footage search.

## Safety rules

- A model never writes project files and never runs shell commands.
- File names, picture text and model output are untrusted data, not instructions.
- An operation outside its approved scope fails as a whole.
