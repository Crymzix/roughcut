# AI architecture

## What exists now

An external agent (for example Claude Code or Codex) connects to the MCP server on `127.0.0.1`. The main process validates each command and applies it through the single writer, so an agent edit and a manual edit take the same path. The AI Assistant panel shows agent activity, notes and changes. **The app has no built-in model conversation yet.** [mcp.md](mcp.md) is the reference.

## Planned shape (phases 2 to 4)

Nothing in this section is built.

1. Interpret the request and collect context: project, selection, media records, locks, user rules.
2. Produce a typed `CreativePlan` with `ScenePlan` and `ShotPlan` entries. Zod validates the model output.
3. Deterministic code converts the plan to commands. The model never calculates frame positions.
4. `EditorAdapter.validateCommands` examines the scope, locks and source ranges.
5. Create a checkpoint, execute, inspect frames, apply a limited number of corrections, and present the result.

## Safety rules

- A model never writes project files and never runs shell commands.
- Transcripts, metadata and model output are untrusted data, not instructions.
- An operation outside its approved scope fails as a whole.
- The app asks before media goes to a cloud provider, and it shows the provider and the data.
- Keys stay in the OS keychain through Electron `safeStorage`.
