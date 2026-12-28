# Roadmap

| Phase | Goal | State |
|---|---|---|
| 0 | Validate the foundation | Complete |
| 1 | Product identity and editor experience | Complete, with the limits in [implementation-status.md](implementation-status.md) |
| 2 | Media intelligence: SQLite store, durable jobs, segment analysis, hybrid search | Core complete. Open: speech in search, collections. See [media-intelligence.md](media-intelligence.md) |
| 3 | AI editing foundation: typed plans, `EditorAdapter`, providers, built-in assistant | Core complete. Open: a test with a real model, and pictures for the model. See [ai-architecture.md](ai-architecture.md) |
| 4 | Autonomous creation: story choice, reel and vlog generation, quality review | Built: story cards, plans with music, quality review. Open: a test with a real model and real footage |
| 5 | Advanced editing: beat sync, reframe, color match, versions | Beat sync works. The rest is next |
| 6 | Production readiness: signed package, recovery, performance | Planned |

## First end-to-end milestone

Import 50 clips, analyze them, search them, get story suggestions, build a 30-second vertical reel as native clips, edit by hand, let the AI improve the opening without a change to the manual edits, compare versions, export 1080×1920, reopen, then build a horizontal vlog from the same cached analysis. This needs phases 2, 3 and 4. It must use real media and real models.
