# Security

Roughcut is under development and has no public release. Security fixes go to `develop`.

## Report a problem

1. Open an [issue](https://github.com/Crymzix/roughcut/issues/new/choose) with the title "Security report". Do not write any details in it, because issues are public.
2. The owner answers with a private way to send the details.
3. Send the commit, the steps to reproduce the problem, and what an attacker can do with it.

## What is important

- **The MCP server.** It listens on this computer only and gives an agent the tools of the editor. A client must not reach files, commands or data outside those tools.
- **Local file addresses.** `weftcut-media://` and `motif://` give local files to the window. A path must not leave its permitted folder.
- **Files from other people.** A project, a media file or a Motif must not run code outside its sandbox.
- **Keys and permissions.** The app must not show or log a key, and must not send data to a service without the permission of the user.

[docs/security.md](docs/security.md) describes the protection in the app.

## Not in this list

- Faults in FFmpeg itself: report them to FFmpeg. Tell us if Roughcut makes the fault reachable.
- Attacks that need control of the computer first.
