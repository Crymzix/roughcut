# Speed of the automatic video

Generated 1080p H.264 clips, 6 seconds each, nine different views. Apple M5, 16 GB, macOS 26.5, unpackaged test build, one run for each row. The rows with 10, 50 and 100 files are from 2026-12-28, and the others from 2026-12-29. No local models are installed in this test.

| Files | Total | Import | Analysis | Choice and edit | Preview | Review | Memory of all app processes |
|---|---|---|---|---|---|---|---|
| 10 | 15.8 s | 2.7 s | 7.3 s | under 0.1 s | 3.8 s | 1.8 s | 1,139 MB |
| 50 | 52.6 s | 10.6 s | 36.2 s | under 0.1 s | 3.9 s | 1.5 s | 1,138 MB |
| 100 | 104.0 s | 22.5 s | 75.8 s | under 0.1 s | 3.8 s | 1.6 s | 1,388 MB |
| 250 | 245.0 s | 55.7 s | 182.4 s | under 0.2 s | 4.6 s | 1.7 s | 1,221 MB |
| 500 | 493.7 s | 114.0 s | 370.0 s | under 0.2 s | 5.5 s | 3.8 s | 1,444 MB |

The time grows in step with the number of files, about one second for each file, and the memory does not. The analysis takes the most time, and it grows with the number of files. A later video from the same files does not repeat it. The memory value is the largest of two samples per second.

With local models, the second look at 50 clips took 3 to 6 minutes in the background. See [creative-evaluation.md](creative-evaluation.md).

## After Phase 3, 2026-12-29

The app now analyzes two files at a time, and it measures the shake of each chosen shot.

| Files | Before | After |
|---|---|---|
| 10 generated | 16.8 s | 14.2 s |
| 50 generated | 53.2 s | 46.6 s |
| 50 real clips, nothing analyzed before | 73.0 s | 62.1 s |
| 50 real clips in the package | 71.8 s | 60.8 s |

One run for each. The real clips give the same cut before and after. The target for 50 short clips is less than 60 seconds, and the real clips miss it by about 1 to 2 seconds. The correction of the shake costs about 4 seconds of that. The rows with 100 to 500 files in the first table are older than this change.

**Not measured:** many 4K phone files, many long clips, other computers.

Run it in `apps/desktop`, after `npm run build:e2e`:

```bash
ROUGHCUT_BENCH=10,50 npx playwright test --project=parallel --workers=1 roughcut-creation-bench
```

## The search for the best order, 2026-12-29

Invented moments with pictures, one search. The app makes a few searches for each video. The result of each search is the same before and after.

| Clips and length | Before | Now |
|---|---|---|
| 50 clips, 60 s | 87 ms | 55 ms |
| 100 clips, 60 s | 124 ms | 40 ms |
| 100 clips, 120 s in chapters | 532 ms | 85 ms |
| 100 clips, 180 s | 1,296 ms | 150 ms |
| 200 clips, 300 s | Not measured | 762 ms |
| 500 clips, 300 s | Not measured | 1,382 ms |
