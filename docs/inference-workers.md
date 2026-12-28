# Inference workers

No model runs in the window or in the main process. `apps/desktop/src/main/ai/` holds the workers.

| Worker | Process | Life |
|---|---|---|
| `embedder.ts`, `embed-host.ts` | An Electron utility process with ONNX Runtime | Starts at the first use, and ends after a time without work |
| `speech.ts` | One `whisper-cli` process for each file | Ends with the file |
| `describer.ts` | `llama-server` with the picture part and a short context | Ends 1 minute after its last work |
| `chat` in `host.ts` | `llama-server` with a context of 24,576 tokens and no picture part | Ends 3 minutes after its last work |

`llama-server.ts` starts a server on `127.0.0.1` with a free port and a random key for each start. Another program on this computer cannot use it without the key.

**One large model at a time.** `LocalModels.alone()` puts the description work and the assistant in one queue, and stops one server before it starts the other. The footage analysis also waits while the assistant works on this computer, and during an export.

**After a failure.** A process that stops gives an error for its file only. The job queue is in SQLite, so an interrupted step runs again after a restart. The app tells the upstream process guard about each server, so a server does not stay after a forced stop.
