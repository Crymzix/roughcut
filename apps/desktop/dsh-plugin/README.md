# Roughcut for DeepSeek Harness

Connects Roughcut's MCP server and shows Roughcut's side preview in a right-sidebar
tab: the project's timeline, player controls, export progress and, on request,
a live picture of the edit. The page reads the project and drives the player;
it never edits.

Roughcut writes this plugin into its own profile folder every time it starts,
so it always matches the Roughcut you have installed.

## Use

1. In Roughcut, open Settings > Agent > DeepSeek Harness. It shows this
   plugin's folder and the command that adds it:
   `dsh plugin --profile <profile> add <folder>`, or Plugins > Add plugin with
   that folder.
2. Open the Roughcut tab from the sidebar's new-tab page and press Open Roughcut,
   type `/weftcut`, or ask the agent to open the preview. If Roughcut is closed,
   it is started first.

If you added a `weftcut` entry to a `cordis.patch.yml` by hand before, remove
it: this plugin carries that entry, and the old one only logs an error at
every start.

After Roughcut updates, reload the Harness page; restart the Harness to pick up
the `/weftcut` command's changes.

## Limits

- Needs DeepSeek Harness 0.2.2-rc.5 or later in 0.2.x.
- The page is Roughcut's own and keeps its own dark look; it does not follow
  the Harness theme or language.
- A tab out of view unloads the page, which stops its picture; showing the tab
  loads it again.
- Loopback only: a Harness Web page opened from another device cannot reach
  the Roughcut on this machine.
