// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { StoryLine } from "../../shared/creation";

const calls = vi.hoisted(() => ({ story: vi.fn(), voice: vi.fn(), list: vi.fn(), preview: vi.fn(), clone: vi.fn() }));
vi.mock("../ipc", () => ({ creationState: vi.fn(), creationStory: calls.story, creationVoice: calls.voice, listVoices: calls.list, previewVoice: calls.preview, cloneVoice: calls.clone }));

import i18n from "../i18n";
import { StoryPart } from "./StoryPart";

(window as unknown as { PointerEvent: unknown }).PointerEvent = window.MouseEvent;
Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });

const VOICES = { provider: "gemini", model: "m", voices: [{ id: "stock", name: "Stock", labels: {}, cloned: false }, { id: "me", name: "Me", labels: {}, cloned: true }], max_chars: 5000, max_style_chars: 0, usd_per_million_chars: 30 };
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const field = (n: number) => screen.getByRole<HTMLTextAreaElement>("textbox", { name: `Sentence ${n}` });
const show = (lines: StoryLine[] = []) => {
  const onUse = vi.fn(async () => {});
  render(<StoryPart lines={lines} told={false} disabled={false} act={(work) => work()} onUse={onUse} />);
  return onUse;
};
const spoken = (text: string, made: boolean): StoryLine => ({ text, voice: { media_id: "v", length_us: 2_000_000, made } });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const f of Object.values(calls)) f.mockReset();
  calls.story.mockResolvedValue({ project_id: "p" });
  calls.list.mockResolvedValue(VOICES);
  calls.preview.mockResolvedValue({ audio: new Uint8Array(4), cached: false });
  calls.voice.mockImplementation(async () => ({ media_id: `v${calls.voice.mock.calls.length}`, length_us: 3_000_000 }));
});
afterEach(cleanup);

describe("StoryPart", () => {
  it("makes one sentence from each line of a pasted story, and sends them in order", async () => {
    const onUse = show();
    fireEvent.change(field(1), { target: { value: "We walked.\n\nWe ate." } });
    expect(field(2).value).toBe("We ate.");
    await press("Make the video from my story");
    expect(onUse).toHaveBeenCalledWith([{ text: "We walked.", voice: null }, { text: "We ate.", voice: null }]);
  });

  it("asks no voice service before the user presses the button that names the cost", async () => {
    show([{ text: "We walked.", voice: null }, spoken("We ate.", false)]);
    expect(calls.list).not.toHaveBeenCalled();
    await press("Use a made voice");
    expect(await screen.findByText(/gets the text of 1 sentences. This costs about/)).toBeTruthy();
    expect(calls.preview).not.toHaveBeenCalled();
    await press("Make the narration");
    await waitFor(() => expect(calls.voice).toHaveBeenCalledTimes(1));
    expect(calls.preview).toHaveBeenCalledWith({ text: "We walked.", voice: "me" });
  });

  it("keeps the voices that are ready when the service stops", async () => {
    calls.preview.mockResolvedValueOnce({ audio: new Uint8Array(4), cached: false }).mockRejectedValueOnce(new Error("No credit left."));
    show([{ text: "One.", voice: null }, { text: "Two.", voice: null }]);
    await press("Use a made voice");
    await userEvent.click(await screen.findByRole("button", { name: "Make the narration" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No credit left.");
    expect(calls.story.mock.lastCall![0]).toEqual([{ text: "One.", voice: { media_id: "v1", length_us: 3_000_000, made: true } }, { text: "Two.", voice: null }]);
  });

  it("removes a made voice when its text changes, but keeps a recording of the user", async () => {
    const onUse = show([spoken("One.", true), spoken("Two.", false)]);
    fireEvent.change(field(1), { target: { value: "One more." } });
    fireEvent.change(field(2), { target: { value: "Two!" } });
    await press("Make the video from my story");
    expect(onUse).toHaveBeenCalledWith([{ text: "One more.", voice: null }, spoken("Two!", false)]);
  });
});
