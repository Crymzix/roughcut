# Creative planning

| Level | State |
|---|---|
| Story ideas from the analyzed footage | Works: `suggest_stories` |
| A plan with scenes, shots, lengths, short texts and a reason for each shot | Works: `propose_plan` |
| Music with cuts on the beat, when the project has a sound file | Works |
| Native clips on the timeline from an accepted plan | Works |
| Correction of measured faults | Works, at most two more edits. See [ai-architecture.md](ai-architecture.md) |
| Several versions, with a comparison and the best one kept | Not built |
| Stored preferences of the user | Not built |

## What the model gets

A summary (`describe_footage`) and search results (`search_footage`). A result has the description, the shot size, the values for a first and a last shot, speech, labels and length. The model chooses moments by id. It never gives a time in a file.

## What the code corrects

A model can break each rule of its prompt. In the tests, the model on this computer added a scene that repeated all shots, invented a sound file, and planned 48 seconds for a request of 30. After a refusal it sent the same plan again. So `tidyPlan` corrects the faults that have one clear answer:

- It removes a shot that shows the same pictures again.
- It removes the music when the project has no sound file.
- When the total is more than 20% away from the requested length, it changes all shot lengths by the same factor. A shot never becomes longer than its moment.

The user sees the corrected plan and decides. The model gets the list of corrections.

## What the code refuses

An unknown moment or clip, a change to a protected or locked clip, and a tool that the mode does not permit. The model gets the cause and can try again.
