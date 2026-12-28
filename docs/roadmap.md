# Roadmap

| Phase | Goal | State |
|---|---|---|
| 0 | Validate the foundation | Complete |
| 1 | Product identity and editor experience | Complete, with the limits in [implementation-status.md](implementation-status.md) |
| 2 | Media intelligence: SQLite store, durable jobs, segment analysis, hybrid search | Complete, with speech, pictures and descriptions from local models. Open: collections, editable transcripts, search by place. See [media-analysis-pipeline.md](media-analysis-pipeline.md) |
| 3 | AI editing foundation: typed plans, `EditorAdapter`, providers, built-in assistant | Core complete, with an experimental model on this computer. Open: a test with a large online model. See [ai-architecture.md](ai-architecture.md) |
| 4 | Autonomous creation: story choice, reel and vlog generation, quality review | Built: story cards, plans with music, quality review. Open: real footage, preferences of the user |
| 5 | Advanced editing: beat sync, reframe, color match, versions | Beat sync works. The rest is next |
| 6 | Production readiness: signed package, recovery, performance | Planned |

## First end-to-end milestone

Import 50 clips, analyze them, search them, get story suggestions, build a 30-second vertical reel as native clips, edit by hand, let the AI improve the opening without a change to the manual edits, compare versions, export 1080×1920, reopen, then build a horizontal vlog from the same cached analysis. This needs phases 2, 3 and 4. It must use real media and real models.
