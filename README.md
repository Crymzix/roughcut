<p align="center">
  <img src="apps/desktop/src/renderer/public/icons/icon.svg" alt="" width="96" height="96" />
</p>

<h1 align="center">Roughcut</h1>

<p align="center">
  <strong>A desktop video editor that makes the first cut for you.</strong><br/>
  Drop your clips, get a finished video, and change each part by hand.
</p>

Roughcut is for any footage: a day out, an event, a product, an interview. It works on your computer and it needs no account and no key. Your original files never change.

> [!NOTE]
> Roughcut is under development. There is no public download yet, so you build it from the source code. See [the limits](#limits) before you use it for important work.

## What it does

### Automatic video

Drop video files and photos on the start page. Roughcut looks at the clips, chooses the good moments, cuts them in the order of time, levels the sound and checks the result.

- **Change it with one click:** a stronger opening, a shorter cut, a different shape, one other shot.
- **Tell your own story:** write one sentence for each step. Roughcut finds shots that fit and shows the sentences as text.
- **Add a voice:** record your own voice, or use a voice service with your own key.
- **Keep your versions:** each new cut is a copy, and you can go back.

### A full editor

The automatic video is a normal timeline, so you can open it and edit everything.

- **Timeline:** trim, split, ripple delete, linked sound, groups, markers, keyframes and motion paths.
- **Improve a clip:** stabilize, reframe for a different shape, clear the voice, set an equal loudness.
- **Captions:** transcribe speech on your computer or import SRT, VTT and ASS files. Captions can highlight each word, show words one after another, or show one word at a time.
- **Titles and effects:** styled text, animated overlays, chroma key, color, and transitions.
- **Sound:** a mixer for speech, music and effects, noise reduction, crossfades, and removal of pauses.
- **Export:** H.264, HEVC, AV1 and ProRes, with no watermark.

### Search your footage

Search for what a clip shows or what a person says in it. The models for this run on your computer, and you choose which ones to download.

### AI assistant

Ask for a change in your own words. The assistant works on the same timeline, you review each change, and you can undo all of them. You can also connect an external AI agent through MCP. See [docs/mcp.md](docs/mcp.md).

## Your data and your costs

- **Local first.** Editing and the automatic video work without the internet. **Local only** is the default for AI models.
- **You give each permission.** Text, pictures, sound and video have separate permissions. Nothing leaves your computer before you agree.
- **Your keys stay encrypted** in the secure storage of your system.
- **You see an estimate of the cost** before a paid service starts. You pay the service with your own key.

## Run it

You need Node 24 or newer, Rust (through `rustup`), Go, and the C/C++ build tools of your system. [docs/setup.md](docs/setup.md) has the commands for each system.

```sh
git clone https://github.com/Crymzix/roughcut.git
cd roughcut
npm install
npm run bootstrap
npm run dev
```

`npm run bootstrap` gets FFmpeg and builds the native parts. You run it one time.

Development and tests use a Mac with Apple silicon and macOS 14 or newer. The code also has support for Windows and Linux, but nobody has tested Roughcut there.

## Limits

- **No signed installer.** `npm run package` makes an app, but another Mac can refuse to open it.
- **The automatic video is a first cut.** It can choose a weak shot, and it does not write a story by itself.
- **Stabilization is for a camera that you hold still.** It refuses most clips from a walking camera.
- **Not in the editor yet:** speed curves, masks, LUT files, background removal without a green screen, tracking, and translation.

[docs/implementation-status.md](docs/implementation-status.md) has the full list, with the proof for each part that works. [docs/editor-comparison.md](docs/editor-comparison.md) has the plan for the next tools.

## For developers

| Command | Use |
|---|---|
| `npm run typecheck` | Check the types |
| `npm test` | Run the unit tests |
| `npm run e2e` | Run the tests in the real app |
| `npm run package` | Build the app package |

Work goes to `develop`. `main` is only for releases.

- [Architecture](docs/architecture.md): the map of the system
- [Automatic video](docs/autonomous-creation.md): how the first cut works
- [Features](docs/features.md): the behavior of each tool
- [Data model](docs/data-model.md), [render](docs/render.md) and [export](docs/export.md)
- [Decisions](docs/decisions/README.md) and [roadmap](docs/roadmap.md)

## License

[MIT](LICENSE). Roughcut is an independent project, based on [WeftCut](https://github.com/WeftCut/WeftCut). [docs/upstream.md](docs/upstream.md) says what comes from there. The app also contains FFmpeg and other parts with their own licenses: see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
