// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const calls = vi.hoisted(() => ({ frame: vi.fn(), level: vi.fn(), stop: vi.fn(), add: vi.fn(), remove: vi.fn() }));
vi.mock("../ipc", async (importActual) => ({ ...await importActual<typeof import("../ipc")>(), frameClip: calls.frame, levelClip: calls.level, stopClipTool: calls.stop, addEffect: calls.add, removeEffect: calls.remove }));

import { KEPT_REASONS } from "../../shared/clipTools";
import i18n from "../i18n";
import type { LayerSummary } from "../ipc";
import { useProjectStore } from "../state/projectStore";
import { compositionFixture, summaryFixture } from "../testing/summaryFixture";
import { ClipToolsSection } from "./ClipToolsSection";
import { LayerReadOnly } from "./LayerEditing";

const make = (id: string, kind: "VideoClip" | "Audio" | "Text", effects: unknown[] = []) => ({ id, kind, label: null, t_start_us: 0, t_end_us: 3e6, enabled: true, locked: false, effects, params: { kind, media_id: "m" } }) as unknown as LayerSummary;
const onMutated = vi.fn(async () => {});
const show = (layer: LayerSummary, partner?: LayerSummary, locked = false) => {
  const layers = partner ? [layer, partner] : [layer];
  const root = compositionFixture({ tracks: [{ id: "t", layers }] as never, links: partner ? [{ id: "g", layer_ids: layers.map((l) => l.id) }] as never : [] });
  useProjectStore.setState({ summary: summaryFixture({ root }) } as never);
  render(<LayerReadOnly value={locked}><ClipToolsSection layer={layer} onMutated={onMutated} /></LayerReadOnly>);
};
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const names = () => screen.queryAllByRole("button").map((b) => b.textContent).slice(1);

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const f of [...Object.values(calls), onMutated]) f.mockReset();
});
afterEach(cleanup);

describe("ClipToolsSection", () => {
  it("offers only what the clip can use", () => {
    show(make("v", "VideoClip"));
    expect(names()).toEqual(["Stabilize", "Reframe"]);
    cleanup();
    show(make("a", "Audio"));
    expect(names()).toEqual(["Better voice", "Equal loudness"]);
    cleanup();
    show(make("x", "Text"));
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("asks before it replaces the user's own place, and sends the yes", async () => {
    calls.frame.mockResolvedValueOnce({ kept: "own_place" }).mockResolvedValueOnce({ kept: null });
    show(make("v", "VideoClip"));
    await press("Stabilize");
    expect(calls.frame).toHaveBeenLastCalledWith("v", "steady", false);
    await press("Replace");
    expect(calls.frame).toHaveBeenLastCalledWith("v", "steady", true);
    expect(screen.getByText(/steadier now/)).toBeTruthy();
  });

  it("works on the linked sound of a video clip", async () => {
    calls.level.mockResolvedValue({ kept: null, from_lufs: -24, to_lufs: -14, limited: false });
    show(make("v", "VideoClip"), make("a", "Audio"));
    await press("Equal loudness");
    expect(calls.level).toHaveBeenCalledWith("a");
    expect(screen.getByText(/-24.0 LUFS before, -14.0 LUFS now/)).toBeTruthy();
    await press("Better voice");
    expect(calls.add).toHaveBeenCalledWith("a", "audio.voice");
  });

  it("removes the voice effect that is there", async () => {
    show(make("a", "Audio", [{ id: "e", kind: "audio.voice", enabled: true, params: {} }]));
    expect(screen.getByRole("button", { name: "Better voice" }).getAttribute("aria-pressed")).toBe("true");
    await press("Better voice");
    expect(calls.remove).toHaveBeenCalledWith("a", "e");
  });

  it("can stop the measurement, and says that nothing changed", async () => {
    let fail = (_: Error) => {};
    calls.frame.mockReturnValue(new Promise((_, no) => { fail = no; }));
    calls.stop.mockImplementation(async () => { fail(new Error("aborted")); });
    show(make("v", "VideoClip"));
    await press("Stabilize");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Reframe" }).disabled).toBe(true);
    await press("Stop");
    await waitFor(() => expect(screen.getByText(/The work stopped/)).toBeTruthy());
  });

  it("has a text for each answer in both languages, and no active button on a locked clip", async () => {
    for (const lng of ["en-US", "zh-CN"]) for (const r of KEPT_REASONS) expect(i18n.getResource(lng, "translation", `clip_tools.kept.${r}`), `${lng} ${r}`).toBeTruthy();
    show(make("v", "VideoClip"), undefined, true);
    await press("Stabilize");
    expect(calls.frame).not.toHaveBeenCalled();
  });
});
