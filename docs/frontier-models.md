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
| Gemini 4 Neon | 3 | 0.15 | 15 | Pictures, sound, video |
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

## Cost and quality of Gemini as the director

Research on 2026-12-29. A model is on the frontier when no other model is at least as good and costs less. **The scores are from Google and Artificial Analysis. They do not measure how well a model edits a video.**

| Job | Choice | Why | Cost for one video |
|---|---|---|---|
| Watch the clips | Gemini Helium | 64.6% in Video-MME-v2. Hydrogen has 64.1% for the same price | $0.29 |
| Plan the cut, watch two drafts | Gemini 4 Neon | Vals Index 70.9%. Carbon has 70.4% and costs a third more | $0.42 |

The cost is a calculation for a video of 30 seconds from 10 minutes of new footage, with the token numbers in `watcher.ts`. The total is $0.71. With Carbon as the director it was $0.85.

- **Carbon is not on the frontier for this job.** Neon also has 61 in the Artificial Analysis index and Carbon has 59, but the two scores come from different versions of the index.
- **Neon with high thought, not the highest.** The highest level has 59 points for $10.81 for each task of the index. High has 57 points for $4.36, and medium has 51 for $3.58.
- **Gemini 3.8 Flash** costs half of Helium until 31 December 2026, and the same from 1 January 2027. No page compares the two on one video test.
- **Gemini 3.5 Flash-Lite** ($0.30 and $2.50) can watch the clips for $0.08. Its quality on video is not published on the pages that we read, so it is a candidate for the test and not the default.
- From 12 January 2027, Google asks 25% more for input that it stores for reuse. The highest cost on the screen includes this.

### Test before the choice is final

General scores do not show who cuts a better video. The test uses the same licensed clips for each row, with configuration F of [creative-evaluation.md](creative-evaluation.md), and a person compares the videos without their names.

| Run | Watches | Directs | About | At most |
|---|---|---|---|---|
| 1. Default | Helium | Neon | $0.71 | $2.65 |
| 2. Cheap eyes | 3.5 Flash-Lite | Neon | $0.49 | $1.90 |
| 3. Cheap director | Helium | Helium | $0.50 | $1.83 |

**Result:** the three runs cost $0.61, $0.70 and $0.47, together $1.78. A person must still rate the videos. The numbers are in [creative-evaluation.md](creative-evaluation.md). The cheapest run wins when the person sees no difference.

## Voices for voiceover

Listeners compare two voices without the names, and the score goes up for each win. A higher score is better. Source: Artificial Analysis, read on 2026-12-29. The app has not measured these voices.

| Model | Ready voices | Cloned voices | Price for 1 million characters | In the app |
|---|---|---|---|---|
| Qwen-Audio 3.1 TTS Plus | 1365 | 1214 | $30 | Yes |
| Qwen-Audio 3.1 TTS Flash | not read | 1221 | $1.60 | Yes, the default of Qwen-Audio |
| Eleven v4 | 1343 | 1159 | $80 | Yes, the default of ElevenLabs |
| Gemini 3.8 Flash TTS | 1288 | 1054 | about $30 | Yes, the default of Gemini |
| Gemini 3.8 Flash-Lite TTS | 1271 | 1058 | about $20 | Yes |
| Eleven Multilingual v2 | 1092 | not read | $100 | Yes |
| OpenAI TTS-1, the old default | 1091 | no cloning | $15 | Yes |
| Voxtral 3.1 | 1348 | not read | not read | No |
| Fish S3 Pro | 1345 | 1172 | not read | No |
| MOSS | 1309 | 1245 | not read | No |
| Chatterbox, on the computer | not read | 934 | none | No |

- **For a cloned voice, use Qwen-Audio 3.1 TTS Flash.** It has the second score of the table, 24 points below MOSS, at a very low price.
- **For the shortest setup, use Gemini.** It has a much better score than TTS-1, and it uses the key that the start screen already has. Its cloned voices have a low score.
- Google puts an inaudible mark in the sound, needs a paid account for cloned voices, and deletes a cloned voice one year after its last use.
- Qwen-Audio goes to the Singapore region of Alibaba Cloud. **The app uses the shared address of that service, and no real request has tested it.** New documents of Alibaba name only an address for each workspace.
- Eleven v4 Turbo (1344) is not in the app, because the service gives it only as a live dialogue connection.

## Not known

- The sound of each new voice in this app. No real voice request has run.

- The quality of any online model in this app, with this footage.
- The support of GPT-6.3 Astra for tools together with thought in the chat protocol that the app uses. The pages do not state it.
- Support for the thought data of Gemini 4 in the same protocol. The page names only Gemini 3.

## Sources

[Claude prices](https://platform.claude.com/docs/en/about-claude/pricing), [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision), [OpenAI prices](https://developers.openai.com/api/docs/pricing), [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra), [Gemini prices](https://aistudio.google.com/docs/pricing), [Gemini models](https://aistudio.google.com/docs/models), [Gemini 4 Neon](https://deepmind.google/models/model-cards/gemini-4-neon/), [Gemini 4 Carbon](https://deepmind.google/models/model-cards/gemini-4-carbon/), [Gemini Helium](https://deepmind.google/models/model-cards/gemini-helium/), [Artificial Analysis](https://artificialanalysis.ai/models/comparisons/gemini-4-neon-vs-gemini-4-hydrogen), [Timeline-Bench](https://arxiv.org/html/2609.35143v1), [AgenticVBench](https://arxiv.org/html/2605.27705v1).
