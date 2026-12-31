# Readiness for a release

State of 2026-12-31. **The app is not ready for other people.** It has no signature, and no person has rated its videos.

## Tests

The table is from Phase 3. [implementation-status.md](implementation-status.md) has the results of Phase 4. The package was built again on 2026-12-31.

| Suite | Result |
|---|---|
| Unit | 15,097 pass, 10 skip, 0 fail |
| Rust, main library | 913 pass, 9 ignored |
| Scripts | 417 pass, 1 skip |
| Types and lint | Clean |
| The app: automatic video, recovery, Gemini with a stand-in, crop, reference style, linked files, foundation, library, assistant, video, sound, screens | 25 of 25 pass. The picture of the start page failed one time, because the saved picture was 859 pixels high and the test asks for 860 |
| An edit of the user during the second look, with real local models | Pass |
| Local comparison with real clips and full export | A, B and E valid |
| One paid run with the real Gemini | Valid, $0.71 |

**Not run in this phase:** the complete end-to-end suite, the `@serial` project, Windows, Linux, and the Go tests. Two older tests fail on the unchanged upstream source too, see [implementation-status.md](implementation-status.md).

## The package

`electron-builder --mac dir`, no real signature, on an empty profile. The path held only `/usr/bin:/bin`, the web side of the app had no network, and there was no key and no model.

| Check | Result |
|---|---|
| 50 real clips to a finished video | 61 s |
| Full export, decoded with the `ffmpeg` of the package | 1,665 frames, 55.5 s |
| Original files | The same hashes |
| Picture analysis of macOS (Vision) inside the package | It ran, and all 51 parts of the clips have labels |
| Binaries load on macOS 14 with system libraries only | 32 of 32 |
| License checks of the build | Pass |
| Size | 695 MB |

The network block covered the web side only. The main process had no block, but nothing asked it to send.

On 2026-12-31 `electron-builder --mac` made `release/Roughcut-mac-arm64.dmg` (266 MB) with a local seal. The app in it starts on an empty profile, its video decoder answers, and the check of the agent connection passes. No video was made with this package. macOS refuses the app on another Mac until it has a signature and a notarization.

## Open before a release

| Item | Needs |
|---|---|
| Developer ID signature and hardened runtime entitlements | The certificate of the owner |
| Notarization | The Apple account of the owner |
| Release workflow and update address | The workflow publishes only in the upstream repository, and the app has no update address. Both need a new setup for a release |
| Update file of a signed build | The `finish` step of `package-macos-release.mjs` writes to `latest-mac.yml`, which the build makes only with an update address |
| Help links and the bug report | They open the upstream project |
| Test on a second Mac, and on macOS 14 | Another computer |
| Dependencies | `npm audit` for the shipped packages reports 1 of low severity |

## Privacy and safety, as tested

- A key goes into the keychain and into one request header. It does not go into an address, a log or the screen side of the app. A comparison run removes its copy at the end.
- The words of the footage and the answer of a model are data. A model can only name shots from its list, and each time stays inside its shot. `plan.test.ts` has a test with hostile words.
- A video of Gemini never costs more than the highest cost on the screen. `watcher.test.ts` has the proof with the worst answers.
- The originals keep the same hashes in all tests with real clips.
