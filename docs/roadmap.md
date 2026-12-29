# Roadmap

| Phase | Goal | State |
|---|---|---|
| 0 | Validate the foundation | Complete |
| 1 | Product identity and editor experience | Complete, with the limits in [implementation-status.md](implementation-status.md) |
| 2 | Media intelligence: SQLite store, durable jobs, segment analysis, hybrid search | Complete, with speech, pictures and descriptions from local models. Open: collections, editable transcripts, search by place. See [media-analysis-pipeline.md](media-analysis-pipeline.md) |
| 3 | AI editing foundation: typed plans, `EditorAdapter`, providers, built-in assistant | Core complete, with an experimental model on this computer. Open: a test with a large online model. See [ai-architecture.md](ai-architecture.md) |
| 4 | Autonomous creation: story choice, reel and vlog generation, quality review | Built: the automatic video from dropped files, versions, repair, story cards, plans with music. See the table below |
| 5 | Advanced editing: beat sync, reframe, color match, versions | Beat sync, reframe and versions work. The rest is in the table below |
| 6 | Production readiness: signed package, recovery, performance | Planned |

## Automatic video

| Milestone | State |
|---|---|
| 1. First draft without a prompt | Complete |
| 2. Choice of moments and story | Complete in code. Open: the judgment of a person on real footage |
| Second look with local models | Built: directions, events by picture, a story model, a better version in the background |
| 3. Review, repair, versions | Complete. The review measures faults and does not judge the art |
| 4. Finish | Music choice, sound level, lower music under speech, a crop that follows the subject, light correction, looks, a title, dissolves, long sounds and captions work. Stabilization works for the shift and the turn. A sound can start before its picture. Neighbour shots get a similar light. Open: speed, white balance |
| 5. Personal style | The app follows the rhythm of a reference video, uses a little of its colors, and learns from repeated changes of the user. Open: proof with real use |
| 6. Production | Recovery and import without a copy work. Open: a signature |

**Next steps, in this order:**

1. A person rates the blind comparison in [creative-evaluation.md](creative-evaluation.md). The weights in `sequence.ts` change only from that.
2. A test with more footage of the owner, with their approval.
3. Licensed music, or a folder with music of the owner. Silence is the largest fault in the test videos.
4. A render of a stored version while the user edits another project.
5. Slow motion for files with a high frame rate. The timeline has the speed already (`retime_layers`), but the creation engine treats the length of a shot as the length of its source.
6. White balance as an effect in the preview and the export.
7. A search for linked originals that moved.
8. A signature for the app package.

## First end-to-end milestone

Import 50 clips, analyze them, search them, get story suggestions, build a 30-second vertical reel as native clips, edit by hand, let the AI improve the opening without a change to the manual edits, compare versions, export 1080×1920, reopen, then build a horizontal vlog from the same cached analysis. This needs phases 2, 3 and 4. It must use real media and real models.
