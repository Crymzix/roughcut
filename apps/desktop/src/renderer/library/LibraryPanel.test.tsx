// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibraryMoment, LibraryStatus } from "../../shared/library";
import type { VideoState } from "../../shared/video";
import { listen } from "@/bridge/events";
import * as ipc from "../ipc";
import { useProjectStore } from "../state/projectStore";
import { LibraryPanel } from "./LibraryPanel";

const watchState = vi.hoisted((): VideoState => ({
  host: "video.example", permission: "ask", has_key: false, model: "gemini-helium", directs: false, example: { about_usd: 1, most_usd: 3 }, left: { clips: 2, seconds: 65, about_usd: 0.04, most_usd: 0.2 }, watched_clips: 0, running: null, ended: null, failed: [],
}));
vi.mock("@/bridge/events", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../ipc", async (original) => ({
  ...(await original<typeof import("../ipc")>()),
  aiOverview: vi.fn(async () => ({ recommended: { ids: [], bytes: 0 } })),
  addMediaLayer: vi.fn(async () => "layer"),
  getMediaFrame: vi.fn(async () => "data:image/jpeg;base64,"),
  libraryAnalyze: vi.fn(),
  librarySearch: vi.fn(),
  libraryStatus: vi.fn(),
  videoWatchState: vi.fn(async () => watchState),
  videoWatchStart: vi.fn(),
  videoWatchAllow: vi.fn(),
  videoWatchKey: vi.fn(),
}));

const status = (over: Partial<LibraryStatus>): LibraryStatus => ({
  total: 3, analyzed: 0, queued: 0, running: null, failed: [], labels_available: true, steps_done: over.analyzed ?? 0, steps_left: over.queued ?? 0, improvable: 0, ...over,
});
const moment: LibraryMoment = {
  media_id: "beach", label: "beach.mov", kind: "Video", src_start_us: 8_000_000, src_end_us: 12_000_000, src_keyframe_us: 10_000_000,
  tags: ["ocean"], text: [], faces: 0, quality: 0.5, flags: [], score: 1, matched: [], similar_to: null, found_by: [], shows: null, watched: null, says: null,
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

it("asks before the first video leaves, and shows the cost before each run", async () => {
  vi.mocked(ipc.libraryStatus).mockResolvedValue(status({ analyzed: 3 }));
  const allowed: VideoState = { ...watchState, permission: "allowed", has_key: true };
  vi.mocked(ipc.videoWatchAllow).mockResolvedValue(allowed);
  vi.mocked(ipc.videoWatchStart).mockResolvedValue({ ...allowed, running: { label: "beach.mov", done: 0, total: 2 } });
  render(<LibraryPanel onMutated={async () => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Set up" }));
  expect(screen.queryByRole("button", { name: "Send and watch" })).toBeNull();
  expect(screen.getByText(/video\.example/)).toBeTruthy();
  const allow = screen.getByRole("button", { name: "Allow videos" }) as HTMLButtonElement;
  expect(allow.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Google Gemini key"), { target: { value: "secret" } });
  fireEvent.click(allow);
  expect(await screen.findByText(/2 clips \(01:05\)\. About \$0\.04, at most \$0\.20/)).toBeTruthy();
  expect(ipc.videoWatchKey).toHaveBeenCalledWith("secret");
  expect(ipc.videoWatchStart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send and watch" }));
  expect(await screen.findByText(/Part 1 of 2\. Gemini watches beach\.mov/)).toBeTruthy();
});

it("searches again when new notes arrive", async () => {
  vi.mocked(ipc.libraryStatus).mockResolvedValue(status({ analyzed: 3 }));
  render(<LibraryPanel onMutated={async () => {}} />);
  await screen.findByText(/Gemini can watch/);
  await waitFor(() => expect(ipc.librarySearch).toHaveBeenCalled());
  const before = vi.mocked(ipc.librarySearch).mock.calls.length;
  await act(async () => { for (const [name, handler] of vi.mocked(listen).mock.calls) if (name === "video:changed") handler({ payload: { ...watchState, left: { ...watchState.left, seconds: 0 } } } as never); });
  await waitFor(() => expect(vi.mocked(ipc.librarySearch).mock.calls.length).toBeGreaterThan(before));
});
