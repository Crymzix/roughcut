# Hybrid creation

A model that watches video knows why a moment is good. It is weak at exact times, repetition, the crop and the sound. The app knows these, but it does not know the meaning. The hybrid cut uses both.

## Steps

1. The app makes the first video on this computer. It needs no model and no key.
2. If the user turned Gemini on, it watches small copies and answers with a plan: title, story and shots. The plan is data, not commands. See [creative-planning.md](creative-planning.md).
3. `creativeConstraints.ts` changes the plan into rules, for example “must include”, “keep these words” or “at most this many in one scene”. It refuses a rule that names unknown footage or that conflicts with a stronger rule.
4. `narrativeOptimizer.ts` makes the exact cut. The order, the opening, the ending and all good shots of the director stay.
5. The normal steps follow: crop, stabilization, sound, a check of the finished picture, repair, and the comparison with the first video.

## What the app may change

| Reason | What it does |
|---|---|
| `unusable`, `crop`, `not_wanted` | Uses another shot of the same scene |
| `repeat` | Replaces nearly the same picture |
| `saturated` | Removes the weakest shots of a scene that goes on for too long. A shot with its own action, another view or words stays |
| `added` | Adds an important event that the director left out, at most three. It goes where two scenes meet, not inside one scene |
| `whole_words` | Gives a cut sentence its start and its end |
| `shorter`, `rhythm` | Corrects a shot that is too long without words or action, and lengths that are all the same |

The result screen lists the changes in words. The user can turn the director off at any time, and then the app sends nothing more.

## Safety

- An error, a timeout or an empty plan of the service leaves the first video as it is.
- An edit of the user during the work always wins.
- The app never repeats a paid request by itself, and the cost never passes the limit on the screen.

## Test without cost

A comparison run can use a stored plan. It sends nothing. The result is marked as a replay, because Gemini did not see the new draft. Configuration `R0` uses the exact cut of the director, and `H4` uses the hybrid cut. See [creative-evaluation.md](creative-evaluation.md).

## Limits

- One stored plan is one example. It does not prove that the hybrid cut is better in general.
- The app cannot see if a removed shot was the reason for the next one.
- No person has rated a hybrid video.
