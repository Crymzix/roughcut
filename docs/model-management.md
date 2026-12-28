# Model management

**Settings → Footage analysis** shows the computer, the profile, the four analysis steps with their model and speed, and one button for the recommended models. **Settings → Models** shows each model with its size, and has the controls to download, pause, continue, test, select and remove it.

## Profiles

| Profile | Assistant | Footage analysis | Pictures for one description |
|---|---|---|---|
| Local only (default) | Only a model on this computer | On this computer | 1 |
| Balanced | Also an online service, after consent | On this computer | 1 |
| Maximum quality | As Balanced, with more thought | On this computer | More, and it improves old results |
| Fast preview | As Balanced, with less thought | On this computer, without descriptions | None |

**Footage analysis never uses an online service, in any profile.** An online model that the user selects for speech or descriptions elsewhere is not used for the library.

## Rules

- The data folder of the app holds the models. No model is in Git or in the installer.
- The app checks the size and the SHA-256 value of each file, and then runs a real test. It uses a model only after this test passes.
- The app does not use a model that needs more than half of the memory of the computer.
- A model that is in use cannot be removed.
- Removal of a model does not remove its results.

## Memory limit of the upstream code

The upstream editor has its own memory limit for models (2,252 MiB on a 16 GB computer), and Qwen3-VL-4B does not fit in it. The footage workers use the limit of half the memory in place of it, and one large model runs at a time. The upstream command that describes one clip in the inspector can still refuse on a 16 GB computer.
