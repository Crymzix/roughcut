// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibraryMoment, LibraryStatus } from "../../shared/library";
import * as ipc from "../ipc";
import { useProjectStore } from "../state/projectStore";
import { LibraryPanel } from "./LibraryPanel";

vi.mock("@/bridge/events", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../ipc", async (original) => ({
  ...(await original<typeof import("../ipc")>()),
  aiOverview: vi.fn(async () => ({ recommended: { ids: [], bytes: 0 } })),
  addMediaLayer: vi.fn(async () => "layer"),
  getMediaFrame: vi.fn(async () => "data:image/jpeg;base64,"),
  libraryAnalyze: vi.fn(),
  librarySearch: vi.fn(),
  libraryStatus: vi.fn(),
}));

const status = (over: Partial<LibraryStatus>): LibraryStatus => ({
  total: 3, analyzed: 0, queued: 0, running: null, failed: [], labels_available: true, steps_done: over.analyzed ?? 0, steps_left: over.queued ?? 0, improvable: 0, ...over,
});
const moment: LibraryMoment = {
  media_id: "beach", label: "beach.mov", kind: "Video", src_start_us: 8_000_000, src_end_us: 12_000_000, src_keyframe_us: 10_000_000,
  tags: ["ocean"], text: [], faces: 0, quality: 0.5, flags: [], score: 1, matched: [], similar_to: null, found_by: [], shows: null, says: null,
};

beforeEach(() => {
  vi.mocked(ipc.librarySearch).mockResolvedValue({ hidden_similar: 0, total: 1, moments: [moment] });
  useProjectStore.setState({
    summary: { root_id: "root", media: [], compositions: { root: { tracks: [{ id: "a-roll", layers: [{ t_end_us: 5_000_000 }] }] } } } as never,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useProjectStore.setState({ summary: null });
});

it("offers the analysis, and starts nothing before the user asks", async () => {
  vi.mocked(ipc.libraryStatus).mockResolvedValue(status({}));
  vi.mocked(ipc.libraryAnalyze).mockResolvedValue(status({ queued: 3 }));
  render(<LibraryPanel onMutated={async () => {}} />);
  const start = await screen.findByRole("button", { name: "Analyze 3 files" });
  expect(ipc.libraryAnalyze).not.toHaveBeenCalled();
  fireEvent.click(start);
  expect(await screen.findByRole("button", { name: "Stop" })).toBeTruthy();
});

it("adds only the found part, after the last clip of the first track", async () => {
  vi.mocked(ipc.libraryStatus).mockResolvedValue(status({ analyzed: 3 }));
  const onMutated = vi.fn(async () => {});
  render(<LibraryPanel onMutated={onMutated} />);
  fireEvent.click(await screen.findByRole("button", { name: /beach\.mov/ }));
  await waitFor(() => expect(onMutated).toHaveBeenCalled());
  expect(ipc.addMediaLayer).toHaveBeenCalledWith("a-roll", "beach", 5_000_000, { srcInUs: 8_000_000, srcOutUs: 12_000_000 });
});

it("names the files that failed and offers a retry", async () => {
  vi.mocked(ipc.libraryStatus).mockResolvedValue(status({ analyzed: 2, failed: [{ label: "broken.mov", layer: null, error: "no video stream" }] }));
  render(<LibraryPanel onMutated={async () => {}} />);
  expect((await screen.findByRole("alert")).title).toBe("broken.mov: no video stream");
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});
