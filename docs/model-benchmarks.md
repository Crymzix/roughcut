# Model benchmarks

Measured on 2026-12-28 on one Apple M5 with 10 cores and 16 GB of memory. Other programs used memory at the same time. Another Mac gives other numbers. No number here is an estimate.

## In the app

50 clips, imported and analyzed through the real window with `roughcut-eval.spec.ts`. The clips are generated from openly licensed photos and videos of Thailand, and some have computer speech in English, French and Thai. **They are not footage from a phone or a camera of the owner.**

| Step | Average for one file |
|---|---|
| Pictures (SigLIP 2) | 246 ms |
| Speech (Whisper large-v3-turbo) | 420 ms |
| Description (Qwen3-VL-4B, 1 picture for each moment) | 2.6 s |
| Meaning (e5) | 15 ms |
| **All 50 clips, with step 0** | **192 s** |

- Highest memory during the analysis: 4,672 MiB.
- After a restart, the app did no new analysis.
- A search took 52 to 146 ms. The first search after a start took 1.1 s, because the model loads.

## Search

22 labelled questions in English, Thai and French, and 4 questions for things that are not in the clips. "Correct first" means that the first result is a correct clip.

| Kind | Correct first |
|---|---|
| What the picture shows | 13 of 14 |
| What a person says | 7 of 8 |
| Not in the footage: no result | 2 of 4 |

The match limits were chosen with these same questions, so this is not an independent test. [semantic-search.md](semantic-search.md) lists the faults.

## The assistant on this computer

`roughcut-reel.spec.ts` with Qwen3-VL-4B, three runs of the final code. **The test failed in all three runs**, because of the third line.

| Step | Result |
|---|---|
| Three story ideas | 3 of 3, 22 to 38 s |
| A reel of 30 seconds | 3 of 3 gave a plan of 25 to 30 s, 22 to 39 s of work |
| A stronger first shot, all others unchanged | **0 of 3.** The model chose the same shot again, or stopped |
| The last clip one second shorter | 3 of 3, 9 to 12 s |
| The manual trim of the user stays | 3 of 3 |
| Export at 1080×1920 with the correct length | 3 of 3 |

One exported reel had temples and sunsets only, although the request also named street life and food. Before the corrections in code, the model repeated a whole plan, invented a sound file, and missed the length. See [frontier-models.md](frontier-models.md) for the alternative.

### After the tool `refine_video`, 2026-12-28

The model now names the change, and the creation engine finds the shot.

| Step | Result |
|---|---|
| A different shot in one named place, in a video of 22 clips | 3 of 3, 38 to 74 s. All other clips stay |
| `roughcut-reel.spec.ts`, one run | **Still fails.** The model called the tool correctly. The first clip was 6.5 s long, and no free shot of that length was better. The app said so, and the test wants a change |

The app now tells the user when the length is the cause. The test did not run again after that change.

## Single models, outside the app

| Model | Result |
|---|---|
| Whisper Base | 86.5 s of sound in 1.48 s, 0.4 GB. Wrong place names, and invented text on noise |
| Whisper large-v3-turbo q5_0 | 86.5 s of sound in 4.77 s, 0.9 GB. Correct names. No text on noise with Silero VAD |
| SigLIP 2 pictures fp32, fp16, q4f16 | 31, 36, 80 ms for one picture. Similarity to fp32: 1.000 for fp16, 0.855 for q4f16. Core ML: 83 ms |
| SigLIP 2 texts fp32, int8, q4f16 | 15.8, 10.1, 30.4 ms. Similarity to fp32: 0.993 for int8, 0.9925 for q4f16 |
| multilingual-e5-small int8 | 2.7 ms for one text, about 484 MB. 8 of 8 questions in another language found the correct sentence |
| Qwen3-VL-4B Q4_K_M | Loads in 13.6 s. 4.9 to 6.5 s for one picture with a longer answer. 3.2 GB |
