# Model selection

The list of models is `apps/desktop/src/shared/content-catalog.ts` (files) and `inference-models.ts` (models). Each file has a fixed revision, a size and a SHA-256 value. The app refuses a file that does not match. All numbers are in [model-benchmarks.md](model-benchmarks.md).

## In use

| | Pictures and text search | Speech | Descriptions, and the local assistant |
|---|---|---|---|
| Models | SigLIP 2 base patch16-224, and multilingual-e5-small | Whisper large-v3-turbo, with Silero VAD 6.2.0 | Qwen3-VL-4B-Instruct |
| Repository | `onnx-community/siglip2-base-patch16-224-ONNX` at `dedd1e35`, `Xenova/multilingual-e5-small` at `761b726d` | `ggerganov/whisper.cpp` at `5359861c`, `ggml-org/whisper-vad` at `9ffd54a1` | `Qwen/Qwen3-VL-4B-Instruct-GGUF` at `1cd86afb` |
| License | Apache-2.0 and MIT | MIT | Apache-2.0 |
| Runtime | ONNX Runtime 1.31.1, processor | whisper.cpp 1.9.1, Metal | llama.cpp b10103, Metal |
| Format | Pictures fp16, texts int8 | q5_0 | Q4_K_M, picture part F16 |
| Download | 639 MB | 575 MB | 3.34 GB |
| Used for | Find a shot by its meaning, in many languages | Text and language of speech, for search and plans | What a shot shows, its shot size, and its value as a first or last shot |
| Main limit | It cannot count or read. A subject that is not there can still get a weak match | The time of single words is not reliable, so the app stores phrases | It guesses names of places. The app tells it not to give them |

The voiceover voices are online only. [frontier-models.md](frontier-models.md#voices-for-voiceover) has the comparison.

Speaker labels, object detection and a separate taste model are not in the app.

## Why these

- **SigLIP 2, not CLIP:** it understands several languages and has a free license. fp16 gives the same vectors as fp32 at half the size. q4f16 is slower on this processor and its vectors are different, so it is not in use. Core ML was slower than the processor.
- **multilingual-e5-small:** 118 MB, and it found the correct sentence for 8 of 8 questions in another language. SigLIP texts are too short for sentences of speech.
- **Whisper large-v3-turbo, not Base:** Base wrote wrong place names and invented text on noise. Turbo with Silero VAD gave no text on noise.
- **Qwen3-VL-4B, not a larger model:** it needs 3.2 GB. The app does not use a model that needs more than half of the memory, because the editor needs the rest. A computer with more memory can use a larger model through **Add model** in Settings.

## Rejected or later

| Candidate | Reason |
|---|---|
| Qwen3-VL 8B or 30B | Not measured. The 30B size does not fit in 16 GB |
| Speaker diarization | Not necessary for travel search. Later |
| A vector database | The search reads all vectors in memory in less than 0.1 seconds for this library. A database is necessary only for much larger libraries |
| A local voice model, such as Chatterbox | Its cloned voices have the lowest score in the comparison (934 against 1221), and no engine without Python is verified |
| A picture-taste model | Apple Vision gives a picture score, and the description gives a value for a first shot |

## Change a model

1. Add its files to the catalog with a fixed revision, size, SHA-256 and license.
2. Measure it with the test in [quality-evaluation.md](quality-evaluation.md).
3. If a layer now stores something different, increase its number in `PIPELINE` in `src/main/ai/local-models.ts`. Only that layer, and the layers that use it, run again.
