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
| Checkpoint and restore | Upstream | Verified, for one project opening only | Persistent named versions |
| Review of agent changes | Upstream | Inherited | Accept or reject for each scene |
| Transitions, effects, keyframes, color, text, captions | Upstream | Inherited | None now |
| Shot detection, audio analysis, pauses | Upstream | Inherited | Persistent segment records |
| Speech to text, clip description | Upstream, optional model | Inherited | Segment-level records and a cost display |
| Search palette and shortcuts | Upstream | Inherited | Search by content |
| Key storage in the OS keychain | Upstream | Inherited | More providers |
| Project dashboard with formats and posters | This project | Verified | None |
| Editor layout, header, assistant panel | This project | Verified | None |
| Built-in AI creative director | This project | **Missing** | Phase 3 |
| Media database across projects | This project | **Missing** | Phase 2 |
| Semantic search and collections | This project | **Missing** | Phase 2 |
| Story suggestions | This project | **Missing** | Phase 2 and Phase 4 |
| Beat detection | This project | **Missing** | Phase 4 |
| Durable job queue | This project | **Missing** | Phase 2 |
