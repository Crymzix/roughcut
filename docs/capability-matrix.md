# Capability matrix

**Verified** means that a test in this repository exercised the capability in the real app on macOS. **Inherited** means that upstream has it and its own tests cover it, but this project did not examine it separately.

| Capability | Origin | State | Next need |
|---|---|---|---|
| Import of phone footage | Upstream | Verified, also with 250 generated clips | Test with real 4K footage |
| Multitrack timeline, trim, move, lock | Upstream | Verified | None |
| Playback and preview | Upstream | Inherited | Measurement with real 4K footage |
| Project save and reopen | Upstream | Verified | None |
| Export 1080×1920 with audio, full decode check | Upstream | Verified | Presets with platform names |
| Agent edits over MCP, locked-clip refusal | Upstream | Verified | None |
| Checkpoint and restore | Upstream | Verified, for one project opening only | None: versions of the automatic video stay |
| Review of agent changes | Upstream | Inherited | Accept or reject for each scene |
| Transitions, effects, keyframes, color, text, captions | Upstream | Inherited | None now |
| Shot detection, audio analysis, pauses | Upstream | Shot detection verified through the library, the rest inherited | None now |
| Speech to text, clip description | Upstream, optional model | Inherited | Speech in the footage search, and a cost display |
| Search palette and shortcuts | Upstream | Inherited | None |
| Key storage in the OS keychain | Upstream | Verified for the assistant key | None |
| Project dashboard with formats and posters | This project | Verified | None |
| Editor layout, header, assistant panel | This project | Verified | None |
| Built-in AI assistant: plan, reel, edit, stop | This project | Verified with a local stand-in model only | Test with a real model |
| Protection of manual edits from the assistant | This project | Verified for trims in the app, and for moves by unit tests | None |
| Spending limits | This project | Verified by unit tests | Compare with a real bill |
| Media database across projects | This project | Verified, macOS | Speech |
| Search by picture content, text and near words | This project | Verified, macOS | Test with real travel footage |
| Similar-shot detection | This project | Verified, macOS | Check the limit on real footage |
| Collections | This project | **Missing** | Phase 2 remainder |
| Story suggestions | This project | Verified with a local stand-in model only | Test with a real model |
| Quality review | This project | Verified | Tune the limits on real videos |
| Beat detection and cuts on the beat | This project | Verified with generated music, also in the exported file | Test with real songs |
| Automatic video from dropped files | This project | Verified, also with real openly licensed clips | Test with phone footage of the user |
| Versions of a video, replacement of one shot | This project | Verified | None |
| Captions from the footage library | This project | Verified with real speech in three languages | Exact word times |
| Subject in the picture after a change of shape | This project | Verified, with one fault in 22 shots | Follow a subject that moves |
| Durable job queue | This project | Verified for analysis, with a forced stop | None |
