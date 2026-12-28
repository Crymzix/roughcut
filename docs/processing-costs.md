# Processing costs

| Work | Cost |
|---|---|
| Footage analysis | No money. About 4 seconds for each short clip on an M5: see [model-benchmarks.md](model-benchmarks.md) |
| Search | No money, about 0.1 seconds |
| Video check | No money, no model |
| Assistant on this computer | No money. It uses most of the graphics unit and about 4 GB of memory during an answer |
| Assistant with an online service | The price of the service, with a limit for each message and each month |

The **Local only** profile is the default, and it cannot cost money. An online service needs a key, a price and consent in the app.

For an online service, the app reserves the highest possible cost before each request and records the real use after it. The records are in `assistant.db`. The app has no record for energy use.
