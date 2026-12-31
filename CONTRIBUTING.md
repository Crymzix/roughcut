# How to contribute to Roughcut

You can use any tool, also an AI agent. You must understand each change that you send, and you must be able to answer questions about it.

## Before you start

- **Small bug fix:** open a pull request. Show how to reproduce the bug.
- **All other work:** open an [issue](https://github.com/Crymzix/roughcut/issues) first, and wait for a yes. This applies to a new feature, a change to the screen, and a large refactor.
- **Security problem:** follow [SECURITY.md](SECURITY.md).

## Set up

[README.md](README.md#run-it) has the commands, and [docs/setup.md](docs/setup.md) has the tools for each system.

## Make the change

1. Start from the latest `develop`. `main` is only for releases.
2. Keep one topic in each pull request.
3. Run `npm run check`. Use `npm run check -- --skip-rust` if you changed no Rust code.
4. Run the app tests that belong to your change. [docs/agents/testing.md](docs/agents/testing.md) tells you how.
5. Open the pull request against `develop`, and fill in the template.

## What to show

| Change | Proof |
|---|---|
| Bug fix | A test that fails without the fix. If a test is not possible, say how you checked it. |
| Speed | Numbers before and after, the method, and the computer. |
| Screen | Pictures before and after of each changed state. See [docs/agents/screenshots.md](docs/agents/screenshots.md). |
| A system such as Windows or Linux | The systems on which you ran it. |

## Rules

- **Original media:** never write to a source file of the user.
- **Controls:** never add a control that does nothing.
- **Paid services and uploads:** the user must agree before the app sends data or spends money.
- **Test data:** use invented names, texts and paths. Never commit private footage, keys or model files.
- **Tests:** test the intent, not a number from one computer.
- **Words:** use the terms in [CONTEXT.md](CONTEXT.md). For code comments, see [docs/comment-style.md](docs/comment-style.md).
- **New dependency:** give the reason and the license in the pull request.
- **Titles:** use `<Type> - <Description>`, for example `Fix - Keep the caption color after a trim`. The types are `Feature`, `Bug`, `Fix`, `Chore` and `Release`.

Your contribution uses the [MIT License](LICENSE).
