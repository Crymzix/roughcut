# Editing commands

An edit either applies as a whole or fails as a whole, and each one is an undo step.

## Assistant commands

Types are in `apps/desktop/src/shared/assistant.ts`. `CreativePlan` holds `ScenePlan` entries, and each one holds `ShotPlan` entries. A shot names a moment from the footage search, its length, and an optional title.

| Command | Effect |
|---|---|
| `insert`, `replace`, `remove` | Adds, changes or removes a clip with its sound |
| `trim`, `move` | Changes the source range or the order |
| `add_text`, `set_text`, `remove_text` | Changes titles |
| `set_music`, `remove_music` | Lays a sound file under the whole video, or removes it. `clip_sound` keeps, lowers or mutes the sound of the clips |
| `cut_to_beat` | Shortens each clip so that it ends on a beat |

A `CreativePlan` can have `music`. Then each cut moves to the nearest beat that the moment has room for. After each edit, the music ends with the last clip, as far as the sound file goes. The assistant does not change music that the user laid.

`editorAdapter` in `src/main/assistant/adapter.ts` has `getProject`, `getTimeline`, `getSelection`, `previewPlan`, `validateCommands`, `executeCommands` and `applyPlan`. It makes the checkpoints itself. The specification also names `getCapabilities`, `getFrame`, `getChanges`, `renderPreview` and `exportVideo`: these are not in the adapter yet.

The model names a clip by the last 12 characters of its id. The first characters hold the time, so clips from one edit share them.

## MCP commands

[mcp.md](mcp.md) describes each tool for external agents, and [features.md](features.md) describes the editing rules.
