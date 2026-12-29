# Processing costs

| Work | Cost |
|---|---|
| Footage analysis | No money. About 4 seconds for each short clip on an M5: see [model-benchmarks.md](model-benchmarks.md) |
| Search | No money, about 0.1 seconds |
| Video check | No money, no model |
| Assistant on this computer | No money. It uses most of the graphics unit and about 4 GB of memory during an answer |
| Assistant with an online service | The price of the service, with a limit for each message and each month |
| Voiceover, and **Listen** | The price of the voice service. The dialog shows an estimate. The month limit of the assistant does **not** include it |
| Watch with Gemini | The price of Google. The app shows the expected and the highest cost before the start |

Pictures for the assistant are optional. For Anthropic, one picture of 768×432 is 448 input tokens, so 12 are 5,376 tokens. At the price of Claude Opus 5.6 that is about US$0.02 for each request that holds them. They stay in the chat, so later requests hold them too. For other services the app reserves a higher number, because their rules differ.

One hour of clips with Gemini Helium costs about US$1.60. **This is a calculation, not a bill:** 164 input tokens for each second (2 pictures of 66 tokens and 32 for sound), a prompt for each 2 minutes, and about 150 output tokens for each moment of 8 seconds. Gemini 4 Carbon costs about 2.7 times more. Each clip is sent one time only. The month limit of the assistant includes this cost.

The **Local only** profile is the default, and it cannot cost money. An online service needs a key, a price and consent in the app.

For an online service, the app reserves the highest possible cost before each request and records the real use after it. The records are in `assistant.db`. The app has no record for energy use.
