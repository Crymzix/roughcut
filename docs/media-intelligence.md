# Media intelligence

**State: not built.** Phase 2 adds it.

Upstream gives per-clip tools: shot detection, audio analysis, pause detection, speech to text and clip description ([mcp.md](mcp.md), section Analysis tools). Results belong to one project, and no search by meaning exists.

The plan is one SQLite database in the app data folder. The key is a media fingerprint plus the analysis version, so a second project uses the same results. Levels run in this order: file facts, shots and thumbnails, quality and sound, speech, then optional description and embeddings.
