# Testing

[agents/testing.md](agents/testing.md) is the full reference. Run these commands in `apps/desktop`.

```bash
NODE_OPTIONS=--no-experimental-webstorage npx vitest run --exclude '**/*.browser.test.ts'
```

```bash
npm run build:e2e
```

```bash
npx playwright test --project=parallel --workers=1 roughcut-
```

```bash
npm run test:scripts
```

- **Node 26** has its own `localStorage`, which breaks the jsdom tests. The flag above removes it. Node 24 does not need the flag.
- **PATH** must contain `resources/ffmpeg/mac` for the end-to-end tests, and the Rust toolchain for native builds.
- **Visual baselines** hold macOS font rendering. After a deliberate change, look at the new images, then run the command below.

```bash
npx playwright test --project=parallel --update-snapshots=all roughcut-shots
```

- **Known failure:** tests in `src/main/motif/watcher.test.ts` fail on some runs on macOS. They also fail on the unchanged upstream source, with Node 24 and Node 26. The cause is not known.
- **Assistant test:** `roughcut-assistant.spec.ts` starts a stand-in model on this computer. No test calls a paid service.
- **Track display:** the app starts with all tracks visible. A test about the A/B Roll filter uses `launchApp({ abRoll: true })`.
