# Benchmarks

Import of generated 1080p H.264 clips, 5 seconds each, 12 Mbit/s target, through the `import_media` command. Apple M5, 16 GB, macOS, unpackaged test build, one run for each row, 2026-12-28.

| Clips | Import command | Background work complete | Memory of all app processes |
|---|---|---|---|
| 10 | 1.8 s | 3.6 s | 770 MB |
| 50 | 9.6 s | 17.0 s | 784 MB |
| 250 | 48.8 s | 86.2 s | 900 MB |

Time grows in proportion to the number of clips. The clips are short copies of one picture, so real 4K phone footage will take longer.

## Footage analysis

The same clips, `library_analyze` until the queue is empty. Each clip is one segment.

| Clips | Analysis | One search |
|---|---|---|
| 10 | 4.9 s | 70 ms |
| 50 | 19.9 s | 71 ms |

**Not measured:** analysis of long or 4K clips, 1,000 clips, 4K HEVC import, playback frame rate, export speed.

Run it in `apps/desktop`:

```bash
ROUGHCUT_BENCH=10,50 npx playwright test --project=parallel --workers=1 roughcut-bench
```
