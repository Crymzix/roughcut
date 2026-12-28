# Quality evaluation

Two kinds of test exist. The normal suites check rules that the code enforces, with stand-in models. The tests below use the real models, so they run only on request.

| Test | What it does | Needs |
|---|---|---|
| `roughcut-eval.spec.ts` | Gets the models through the window, imports and analyzes a folder, starts the app again, checks that no analysis repeats, and asks labelled questions | `ROUGHCUT_EVAL`: a folder with clips and `eval.json`. `ROUGHCUT_EVAL_PROFILE`: an empty folder that stays |
| `roughcut-reel.spec.ts` | A real model gives story ideas, plans a reel, and improves it after a manual trim. The test exports the file | The same profile, and `ROUGHCUT_REEL`: the assistant settings as JSON |
| `roughcut-real-footage.spec.ts` | Makes the automatic video from a folder and changes it. See [creation-evaluation.md](creation-evaluation.md) | `ROUGHCUT_EVAL` and `ROUGHCUT_SHOTS_DIR`. The profile is optional |

`eval.json` holds the name of each clip with its subject, and the questions with the subjects that are correct. The tests write `analysis.json`, `search.json` and `reel.json` into the profile. No clip, model or result is in Git.

Run them in `apps/desktop` after a build with `VITE_WEFTCUT_E2E=1`:

```bash
ROUGHCUT_EVAL=/path/to/clips ROUGHCUT_EVAL_PROFILE=/path/to/profile npx playwright test --project=parallel --workers=1 roughcut-eval
```

## Rules

- Record the computer, the date and the clips with each number.
- Keep questions for things that are not in the footage. Without them, a looser limit always looks better.
- A model does not give the same answer each time. Run `roughcut-reel.spec.ts` some times and record each result, also the failures.
- `roughcut-reel.spec.ts` checks structure: length, repeated shots, kept edits, file size. A person must judge the taste.
