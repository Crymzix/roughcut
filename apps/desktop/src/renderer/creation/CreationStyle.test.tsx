// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CreationState } from "../../shared/creation";

const calls = vi.hoisted(() => ({ rename: vi.fn(), remove: vi.fn(), learning: vi.fn(), reset: vi.fn() }));
vi.mock("../ipc", () => ({
  creationState: vi.fn(), creationStyleAdd: vi.fn(), creationStyleRename: calls.rename, creationStyleDelete: calls.remove, creationLearning: calls.learning, creationLearningReset: calls.reset,
}));

import i18n from "../i18n";
import { LearnedPart, StylePart } from "./CreationStyle";

(window as unknown as { PointerEvent: unknown }).PointerEvent = window.MouseEvent;

const STYLE = { id: "a", name: "Quick", shots: 12, shot_us: 800_000, opening_us: 1_200_000 };
const state = (more: Partial<CreationState>) => ({ styles: [STYLE], styled: false, options: {}, ...more }) as CreationState;
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const f of Object.values(calls)) f.mockResolvedValue(state({}));
});
afterEach(cleanup);

describe("StylePart", () => {
  it("offers a new version only when the choice differs from the video", async () => {
    const onUse = vi.fn(async () => {});
    const { rerender } = render(<StylePart state={state({ styled: true, options: { style: { id: "a", intensity: 1 } } as CreationState["options"] })} disabled={false} onUse={onUse} />);
    expect(screen.getByText("12 shots. A usual shot is 0.8 s, and the first shot is 1.2 s.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make a version with this style" })).toBeNull();
    rerender(<StylePart state={state({ styles: [], styled: true })} disabled={false} onUse={onUse} />);
    await press("Make a version without a style");
    expect(onUse).toHaveBeenCalledWith({ kind: "style", id: null, intensity: 1 });
  });

  it("renames and deletes the chosen style", async () => {
    render(<StylePart state={state({ styled: true, options: { style: { id: "a", intensity: 1 } } as CreationState["options"] })} disabled={false} onUse={async () => {}} />);
    const name = screen.getByRole("textbox", { name: "Style name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Calm{Enter}");
    expect(calls.rename).toHaveBeenCalledWith("a", "Calm");
    await press("Delete this style");
    expect(calls.remove).toHaveBeenCalledWith("a");
  });
});

describe("LearnedPart", () => {
  it("shows the evidence, and can stop and forget", async () => {
    render(<LearnedPart learning={{ on: true, changes: 4, facts: [{ type: "sports", topic: "pace", more: true, times: 4, earlier: false }, { type: null, topic: "shape:1:1", more: true, times: 3, earlier: false }] }} />);
    expect(screen.getByText("Sports: Shorter shots. You did this 4 times.")).toBeTruthy();
    expect(screen.getByText("All videos: The shape 1:1. You did this 3 times.")).toBeTruthy();
    await userEvent.click(screen.getByRole("switch"));
    expect(calls.learning).toHaveBeenCalledWith(false);
    await press("Forget all");
    expect(calls.reset).toHaveBeenCalled();
  });
});
