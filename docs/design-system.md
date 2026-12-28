# Design system

The rules for color, size and type live in [ui-tokens.md](ui-tokens.md). This page records the product decisions behind them.

- **Neutral surfaces, one accent.** Violet marks selection, focus and the one primary action of a screen. Clip and status colors keep their own meaning.
- **Two violets.** `--ring` (`#8b5cf6`) is the accent for lines and states. `--primary` (`#7c3aed`) fills buttons, because white text on `#8b5cf6` is below the 4.5:1 contrast limit.
- **Type.** Geist Sans for the interface. Geist Mono for timecode, ratios and paths.
- **Density.** Compact controls, hairline dividers, small radii. No decorative gradients and no large cards.
- **Empty states.** Each one says what the area is for and gives the next real action.

## Default editor layout

The right column (25%) has the full height: the inspector tabs (36%) above the AI Assistant (64%). In the main area, media and transitions are on the left, the preview is next to them, and the timeline takes the lower 34%. `workspaceLayout.ts` holds the reset layout and `dockWorkspaceAdapter.ts` builds the first one: change both together.

## Visual regression

`e2e/electron/roughcut-shots.spec.ts` compares five screens with baseline images on macOS: empty dashboard, new project, editor, editor at 1000×680, and dashboard with a project. [testing.md](testing.md) gives the commands.
