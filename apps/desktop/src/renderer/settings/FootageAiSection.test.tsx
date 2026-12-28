// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AiOverview, LayerView } from "../../shared/ai";
import { MODEL_DEFINITIONS, type ModelsView } from "../../shared/inference-models";
import "../i18n";
import * as ipc from "../ipc";
import { FootageAiSection } from "./FootageAiSection";

vi.mock("@/bridge/events", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../ipc", async (original) => ({
  ...(await original<typeof import("../ipc")>()),
  aiOverview: vi.fn(), aiSetProfile: vi.fn(), modelsList: vi.fn(), modelsUse: vi.fn(async () => {}), modelsClearDownloads: vi.fn(async () => {}),
}));

const layer = (over: Partial<LayerView> & Pick<LayerView, "layer">): LayerView => ({ model: null, off: "not_selected", files: 0, average_ms: null, ...over });
const overview = (over: Partial<AiOverview> = {}): AiOverview => ({
  profile: "local", computer: { chip: "Chip", memory_gib: 16, free_disk_gib: 100 },
  layers: [layer({ layer: "pictures" }), layer({ layer: "speech" }), layer({ layer: "description" }), layer({ layer: "meaning" })],
  recommended: { ids: ["footage-search", "qwen3-vl-4b"], bytes: 1024 ** 3 }, ...over,
});
const view = (active: Partial<ModelsView["active"]> = {}): ModelsView => ({
  active: { speech: null, vlm: null, voiceover: null, search: null, ...active }, operations: [],
  models: MODEL_DEFINITIONS.map((m) => {
    const on = Object.values(active).includes(m.id);
    return { ...m, active: on, installed: on, supported: true, missingBytes: on ? 0 : 1024, downloadedBytes: on ? 1024 : 0, hasKey: false, customized: false };
  }) as ModelsView["models"],
});

beforeEach(() => {
  vi.mocked(ipc.aiOverview).mockResolvedValue(overview());
  vi.mocked(ipc.modelsList).mockResolvedValue(view());
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("downloads nothing before the user asks, then prepares the recommended models", async () => {
  render(<FootageAiSection onError={vi.fn()} />);
  const get = await screen.findByRole("button", { name: "Get the recommended models (1.00 GB)" });
  expect(ipc.modelsUse).not.toHaveBeenCalled();
  fireEvent.click(get);
  await waitFor(() => expect(vi.mocked(ipc.modelsUse).mock.calls.map(([r]) => r.id)).toEqual(["footage-search", "qwen3-vl-4b"]));
});

it("shows why a step is off, and the measured time when it is on", async () => {
  vi.mocked(ipc.modelsList).mockResolvedValue(view({ search: "footage-search", vlm: "vlm-online" }));
  vi.mocked(ipc.aiOverview).mockResolvedValue(overview({
    layers: [layer({ layer: "pictures", off: null, files: 4, average_ms: 1500 }), layer({ layer: "meaning", off: null, files: 4, average_ms: 500 }), layer({ layer: "speech" }), layer({ layer: "description", off: "online" })],
  }));
  render(<FootageAiSection onError={vi.fn()} />);
  const search = within(await screen.findByTestId("footage-ai-search"));
  expect(search.getByRole("status").textContent).toBe("On");
  expect(search.getByText(/2\.0 s for each file here, 4 files/)).toBeTruthy();
  expect(within(screen.getByTestId("footage-ai-vlm")).getByRole("status").textContent).toBe("Off: an online model is selected");
});

it("asks before it removes a download", async () => {
  vi.mocked(ipc.modelsList).mockResolvedValue(view({ search: "footage-search" }));
  render(<FootageAiSection onError={vi.fn()} />);
  const search = within(await screen.findByTestId("footage-ai-search"));
  fireEvent.click(search.getByRole("button", { name: "Remove download" }));
  expect(ipc.modelsClearDownloads).not.toHaveBeenCalled();
  fireEvent.click(search.getByRole("button", { name: "Remove download" }));
  await waitFor(() => expect(ipc.modelsClearDownloads).toHaveBeenCalledWith("footage-search"));
});
