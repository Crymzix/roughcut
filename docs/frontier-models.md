# Frontier models

Research on 2026-12-28. Question: is a large online model better than the local model? **For the creative work: yes. For the search and the speech: no reason to change.** No online model has run in this app yet, because that needs a key of the owner.

## Evidence from others

[Timeline-Bench](https://arxiv.org/abs/2609.35143) (September 2026) gives 56 real edit jobs to agents, from raw footage to a finished video. 43 professional editors compare each result with a professional edit. It has one run for each job, and its authors say that the best agents cannot be told apart.

| Model, best run without extra editing advice | Jobs that pass all tests | Editors prefer it or see no difference |
|---|---|---|
| Claude Opus 5 | 23.2% | 23.2% |
| GPT-6 Astra | 21.4% | 23.8% |
| Claude Fable 5.1 | 17.9% | 23.5% |
| GPT-5.6 Sol | 17.9% | 17.6% |
| Gemini 3.8 Flash | 10.7% | 13.1% |
| Qwen 3.8 Max | 3.6% | 4.0% |

Newer versions of these models exist now, and this test does not have them. Qwen 3.8 Max is an online model that is much larger than our local Qwen3-VL-4B.

Three findings matter for this app:

- Professional edits win 83.5% of the comparisons. No model replaces an editor yet.
- Most failures are failures of craft, not of rules: 73% of the failed runs fail only the quality test. The agents cut more slowly than the professionals.
- The agents look at still pictures and transcripts, and check their result for defects only. Written editing advice gave the best result (26.8%), but the difference is not statistically clear.

## Evidence from this app

The local Qwen3-VL-4B makes usable story ideas and plans, after the corrections in [creative-planning.md](creative-planning.md). It is not reliable when it must change one exact clip. [model-benchmarks.md](model-benchmarks.md) has the runs.

## Prices

US dollars for a million tokens, from the pages of the makers.

| Model | Input | Input from cache | Output | Sees |
|---|---|---|---|---|
| Claude Opus 5.6 | 4 | 0.20 | 20 | Pictures |
| Claude Sonnet 5.6 | 2 | 0.10 | 10 | Pictures |
| Claude Haiku 5.5 | 0.10 | 0.01 | 0.50 | Pictures |
| Claude Fable 5.2 | 8 | 0.20 | 40 | Pictures |
| GPT-6.3 Astra | 8 | 0.40 | 40 | Pictures, sound, and video through a tool |
| GPT-6.2 Sol | 2 | 0.10 | 10 | Pictures |
| Gemini 4 Carbon | 4 | 0.20 | 20 | Pictures, sound, video |
| Gemini Helium | 1.50 | 0.075 | 7.50 | Pictures, sound, video |
| Gemini 3.8 Flash, from 1 January 2027 | 1.50 | 0.15 | 7.50 | Pictures, sound, video |

## Estimated cost for this app

**These are calculations, not bills.** The first column uses the 12 requests of one real chat in the app (three requests of the user: ideas, a reel, a change) and an assumption of 1,200 tokens of thought for each request. The second uses 3 pictures of 640×360 for each shot of a short clip, and the picture size rule of Anthropic for all models.

| Model | One chat for one reel | Describe 1,000 short clips one time |
|---|---|---|
| Claude Opus 5.6 | $0.39 | $12.75 |
| Claude Sonnet 5.6 | $0.20 | $6.40 |
| Claude Haiku 5.5 | $0.01 | $0.32 |
| Claude Fable 5.2 | $0.77 | $25.50 |
| GPT-6.3 Astra | $0.78 | $25.50 |
| Gemini 4 Carbon | $0.38 | $12.75 |
| Gemini Helium | $0.14 | $4.80 |

## Recommendation

1. **Assistant: Claude Opus 5.6.** Its earlier version is in the first group of the only test with real edit jobs, it costs half of GPT-6.3 Astra and Fable 5.2, and the app already has it through the official SDK. The maker keeps the requests for 30 days.
2. **Let the assistant see pictures.** The tests above show that craft is the weak point, so it can now compare real frames of the best shots, and look at its reel. It sends pictures to the service, so it has a separate permission. This is built and tested against a stand-in, not with a real model. The effect on quality is not known.
3. **Keep these on the computer:** search vectors, speech, beats and quality measurements. They are fast and free, and a large online model has no clear advantage there.
4. **Descriptions of all shots: local first.** The notes of Gemini are an addition that the user starts. Compare both on the footage of the owner before a change of the default.
5. **Gemini** is the choice if the app must understand movement and sound in long clips, because it takes video directly. The app now has this connection, with Gemini Helium as the default. Gemini writes notes about the clips and checks the finished video, and Claude plans the edit. It is tested against a stand-in, not with the real service. See [ai-architecture.md](ai-architecture.md).

The local model stays as a free and private choice.

## Not known

- The quality of any online model in this app, with this footage.
- The support of GPT-6.3 Astra for tools together with thought in the chat protocol that the app uses. The pages do not state it.
- Support for the thought data of Gemini 4 in the same protocol. The page names only Gemini 3.

## Sources

[Claude prices](https://platform.claude.com/docs/en/about-claude/pricing), [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision), [OpenAI prices](https://developers.openai.com/api/docs/pricing), [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra), [Gemini prices](https://aistudio.google.com/docs/pricing), [Gemini models](https://aistudio.google.com/docs/models), [Timeline-Bench](https://arxiv.org/html/2609.35143v1), [AgenticVBench](https://arxiv.org/html/2605.27705v1).
