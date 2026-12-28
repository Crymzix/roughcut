# Prompt management

| Prompt | Place | Version | Output check |
|---|---|---|---|
| Description of a shot | `src/main/ai/describer.ts` | `DESCRIBE_PROMPT_VERSION` | A JSON schema limits the model, and Zod checks the answer. One more try after a wrong form |
| Notes on a clip, and the check of the finished video | `src/main/video/prompts.ts` | `WATCH_VERSION`, stored with each note | A JSON schema limits the model, and Zod checks the answer. No second try after a wrong form, because it costs money |
| Assistant | `src/main/assistant/assistant.ts` | Git history | A Zod schema for each tool. A wrong call gets the reason as its result |

Increase `DESCRIBE_PROMPT_VERSION` when the prompt or the fields change. The app then offers to improve the stored descriptions. The assistant prompt has no stored result, so it has no number. An online model gets a prompt with a method for pictures. The model on this computer gets a prompt without it.

Text from files (names, speech, signs, descriptions) goes to the model as data. The prompt says that it is never an instruction. The real protection is the code: a model has no file tool and no shell tool, and each edit passes the checks of the editor.

The unit tests hold the rules that the code enforces: `ai.test.ts`, `library.test.ts` and `assistant.test.ts` and `watcher.test.ts`. The quality of an answer needs a real model: see [quality-evaluation.md](quality-evaluation.md).
