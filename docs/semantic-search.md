# Semantic search

`apps/desktop/src/main/library/search.ts` combines five kinds of proof for each moment:

1. **Label, text in the picture, or file name** that matches a word.
2. **Description**, or a note of the video model, that has a word of the question. The notes have no vector, so they do not match by meaning.
3. **Speech** that has a word of the question.
4. **Picture**: the vector of the question and the vector of the picture are near.
5. **Meaning**: the vector of the question and the vector of a description or a phrase are near.

A moment can match by one kind only. More kinds give a higher place, and the picture score decides between equals. The result says which kinds matched (`found_by`), and gives a range that can play. **Speech** in the panel shows only moments with speech, or only moments without it. **Hide similar shots** keeps the best of equal shots.

Without the search model, kinds 1 to 3 still work.

## Limits for a match

| | No match below | Full match from |
|---|---|---|
| Picture | 0.085 | 0.135 |
| Meaning | 0.82 | 0.85 |

These values come from the test clips in [model-benchmarks.md](model-benchmarks.md). Other footage can need other values.

## Known faults

- A question for something that is not in the footage can give weak results. In the test, "snow on a mountain" gave six moments, and "a business meeting in an office" gave one.
- "Golden hour" gave golden temples before sunsets, because the descriptions use the word "golden".
- "What to wear in a temple" gave pictures of temples before the clip in which a person explains the clothes.
- There is no search by place or date yet.
