# Speed of the automatic video

Generated 1080p H.264 clips, 6 seconds each, nine different views. Apple M5, 16 GB, macOS 26.5, unpackaged test build, one run for each row, 2026-12-28. No local models are installed in this test.

| Files | Total | Import | Analysis | Choice and edit | Preview | Review | Memory of all app processes |
|---|---|---|---|---|---|---|---|
| 10 | 15.8 s | 2.7 s | 7.3 s | under 0.1 s | 3.8 s | 1.8 s | 1,139 MB |
| 50 | 52.6 s | 10.6 s | 36.2 s | under 0.1 s | 3.9 s | 1.5 s | 1,138 MB |
| 100 | 104.0 s | 22.5 s | 75.8 s | under 0.1 s | 3.8 s | 1.6 s | 1,388 MB |

The analysis takes the most time, and it grows with the number of files. A later video from the same files does not repeat it. The memory value is the largest of two samples per second.

**Not measured:** 250 and 500 files, 4K phone footage, long clips, the first analysis with the local models, other computers.

Run it in `apps/desktop`, after `npm run build:e2e`:

```bash
ROUGHCUT_BENCH=10,50 npx playwright test --project=parallel --workers=1 roughcut-creation-bench
```
