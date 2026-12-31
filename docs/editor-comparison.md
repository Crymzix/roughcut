# Comparison with CapCut on the desktop

State of 2026-12-31. The Roughcut side comes from the code. The CapCut side comes from its own pages and one article of a competitor. The pages do not agree on each plan, so the plan column is a guide and not a proof. Nobody compared the two apps side by side.

**Roughcut does not have all functions of CapCut.** The timeline is strong. Picture tools, looks and ready-made content are far behind.

| Function | CapCut plan | Roughcut |
|---|---|---|
| Tracks, trim, split, ripple delete, snap, markers, groups | Free | Yes |
| Keyframes | Free | Yes, with curves and motion paths |
| Constant speed, pitch kept | Not stated | Yes |
| Speed curves, reverse, freeze frame, optical flow | Not stated | **No** |
| Chroma key | Not stated | Yes |
| Background removal without a green screen | Pro | **No** |
| Masks, blend modes | Not stated | **No**. The project file has a field for the blend mode, but nothing uses it |
| Motion and camera tracking | Pro | **No** as a tool. The automatic video follows a subject |
| Stabilization | Not stated | Yes, one button for each clip. It refuses most clips from a walking camera, see [features.md](features.md#improve-this-clip) |
| Automatic reframe | Not stated | Yes, one button for each clip |
| Color | Pro, basic filters free | Brightness, contrast, highlights, saturation. **No** curves, wheels, HSL, LUT or filters |
| Retouch of a face, better quality, relight | Pro | **No** |
| Automatic captions | Pro | Yes, on this computer, with no fee |
| Animated captions, word by word | Some styles Pro | Yes: highlight, words appear, one word at a time. No library of styles yet |
| Text animation | Not stated | Four entrances and three exits, but no control for them in the editor |
| Remove filler words | Pro | **No**. Pauses: yes |
| Noise reduction | Sources disagree | Yes |
| Better voice, equal loudness | Pro | Yes, one button each for each clip |
| Separate voice and music | Pro | **No** |
| Voice from text, cloned voice | Free and Pro voices | Yes, through a paid service with the key of the user. No real request has run |
| Translation and dubbing | Pro | **No** |
| Voice effects | Free, some | **No** |
| Transitions | Basic free, others Pro | Three: crossfade, wipe, slide |
| Picture effects | Basic free, others Pro | Seven, chroma key and color included |
| Stickers, templates, music library | Basic free, others Pro | A few animated overlays. **No** library |
| Video or picture made by AI, avatars | Pro or credits | **No** |
| Automatic video from raw clips | Pro or credits | Yes, on this computer or with Gemini |
| Export in 4K | Pro | No fee and no watermark. 4K at 60 frames is not tested |
| Cloud storage, team work | Pro | **No** |
| Changes by an AI agent, with a review of each change | Not found | Yes |

## Build order

1. **Tools that exist inside the automatic video. Done on 2026-12-31.** Stabilization, reframe, equal loudness and better voice become buttons for each clip. The code works already, so this gives the most for the least work.
2. **Captions and text.** Animated captions word by word (done on 2026-12-31), caption styles, controls for the text animation, removal of filler words.
3. **Speed and picture basics.** Speed curves, freeze frame, reverse, masks, blend modes, LUT files, color curves, more transitions and effects.
4. **Paid AI tools on this computer.** Background removal first, because macOS has the function. Then tracking of a text or a sticker, separate voice and music, face retouch, smooth slow motion. Each model needs a check of its license and speed.
5. **Services with a cost for each use.** Translation, dubbing, made pictures and video. The user gives a key and approves the cost.

**Not in the plan:** cloud storage and team work need servers. Templates, stickers, fonts, filters and music of CapCut belong to their owners, so Roughcut needs its own or licensed ones.

## Sources

- [CapCut: Standard and Pro](https://capcut.com/resource/capcut-standard-vs-pro)
- [CapCut: Pro on the computer](https://www.capcut.com/resource/capcut-pro-pc)
- [CapCut: how to join Pro](https://www.capcut.com/help/join-capcut-pro)
- [CapCut: desktop tutorial](https://www.capcut.com/resource/capcut-desktop-tutorial)
- [BIGVU: free and Pro, by a competitor](https://bigvu.tv/blog/capcut-free-vs-pro-what-2026s-restructure-actually-gives-you/)
