// @vitest-environment jsdom
//
// The project grid on the startup screen, and Open project, which takes a pack too and whose
// unpack this screen shows itself: it has no work pill.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { RecentEntry } from "../ipc";

const RECENTS: RecentEntry[] = Array.from({ length: 6 }, (_, i) => ({
  path: `/home/u/Videos/Project ${i}`,
  name: `Project ${i}`,
  last_opened: "2026-01-01T00:00:00.000Z",
}));

const ipc = vi.hoisted(() => ({
  recentsList: vi.fn(),
  recentsSummaries: vi.fn(),
  recentsLastNewProjectParent: vi.fn(async () => "/home/u/Videos"),
  logEmit: vi.fn(async () => {}),
  keybindingsGet: vi.fn(async () => ({})),
  projectUnpackInspect: vi.fn(),
  projectPackCancel: vi.fn(async () => true),
  projectOpen: vi.fn(),
  projectUnpack: vi.fn(),
}));
const dialog = vi.hoisted(() => ({ open: vi.fn() }));
/// What the screen hands the file-open requests hook on its latest render.
const fileOpen = vi.hoisted(() => ({ handle: null as ((file: string) => void) | null, ready: false }));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return { ...actual, ...ipc };
});
// Chrome around the list reaches `window.api`, which jsdom does not have.
vi.mock("@/bridge/dialog", () => ({ open: dialog.open, save: vi.fn() }));
vi.mock("@/bridge/events", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../menu/nativeMenu", () => ({ useNativeMenu: () => {} }));
vi.mock("../components/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("../app/UpdateButton", () => ({ UpdateButton: () => null }));
vi.mock("./fileOpenRequests", () => ({
  useFileOpenRequests: (handle: (file: string) => void, ready: boolean) => { fileOpen.handle = handle; fileOpen.ready = ready },
}));

import "../i18n";
import { StartupScreen } from "./StartupScreen";
import { usePackJobStore } from "../pack/packJobStore";
import { PackFailure } from "../../shared/projectPack";

async function renderScreen(): Promise<void> {
  render(<StartupScreen onWorkspaceReady={() => {}} />);
  await screen.findByText(RECENTS[0]!.name);
}

function shownProjects(): string[] {
  return [...document.querySelectorAll(".startup-recent-name")].map(
    (el) => el.textContent ?? "",
  );
}

beforeEach(() => {
  ipc.recentsList.mockResolvedValue(RECENTS);
  ipc.recentsSummaries.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  usePackJobStore.setState({ job: null });
  dialog.open.mockReset();
});

describe("project grid", () => {
  it("shows every recent project", async () => {
    await renderScreen();
    expect(shownProjects()).toEqual(RECENTS.map((r) => r.name));
  });

  it("filters by name and says when nothing matches", async () => {
    const user = userEvent.setup();
    await renderScreen();
    const search = screen.getByRole("searchbox", { name: "Search projects" });
    await user.type(search, "ject 3");
    expect(shownProjects()).toEqual(["Project 3"]);
    await user.clear(search);
    await user.type(search, "krabi");
    expect(screen.getByText("No project matches “krabi”.")).toBeTruthy();
  });

  it("adds each project's shape and media count once its summary is read", async () => {
    ipc.recentsSummaries.mockResolvedValue([
      { path: RECENTS[0]!.path, available: true, width: 1080, height: 1920, clips: 12, poster: null },
      { path: RECENTS[1]!.path, available: false, width: null, height: null, clips: 0, poster: null },
    ]);
    await renderScreen();
    await vi.waitFor(() => expect(document.querySelector(".startup-recent-ratio")?.textContent).toBe("9:16"));
    expect(screen.getByText(/^12 media files · /)).toBeTruthy();
    expect(screen.getByText("Folder not found")).toBeTruthy();
  });

  it("keeps the projects usable when summaries cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    ipc.recentsSummaries.mockRejectedValue(new Error("no disk"));
    await renderScreen();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(shownProjects()).toHaveLength(RECENTS.length);
    warn.mockRestore();
  });

  it("opens the new project form on the chosen format", async () => {
    const user = userEvent.setup();
    await renderScreen();
    await user.click(screen.getByRole("button", { name: /Vertical/ }));
    expect(screen.getByRole("radio", { name: /Vertical/ }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Resolution" }).textContent).toContain("1080 × 1920");
  });
});

describe("Open project", () => {
  it("says why a picked pack cannot be opened, and asks nothing more", async () => {
    const user = userEvent.setup();
    dialog.open.mockResolvedValueOnce("/home/u/in/notes.wcpk");
    ipc.projectUnpackInspect.mockRejectedValueOnce(new PackFailure({ refusal: "NotAPack", detail: "not a zip" }));
    await renderScreen();
    await user.click(screen.getByRole("button", { name: "Open project…" }));
    expect(await screen.findByText("That file isn't a Travel Studio pack: not a zip")).toBeTruthy();
    expect(dialog.open).toHaveBeenCalledTimes(1);
  });

  it("shows the unpack's percent and bytes with Cancel", async () => {
    const user = userEvent.setup();
    await renderScreen();
    act(() => usePackJobStore.setState({ job: {
      job_id: "pack-1", kind: "unpack", file: "Example.wcpk", done: 1.5 * 1024 * 1024, total: 3 * 1024 * 1024, cancelling: false,
    } }));
    const progress = screen.getByRole("status", { name: "Unpacking Example.wcpk" });
    expect(progress.textContent).toContain("1.5 MB of 3.0 MB");
    expect(progress.textContent).not.toMatch(/left|remaining/i);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(ipc.projectPackCancel).toHaveBeenCalled();
  });

  it("shows the unpack in place of Open project, not as a block of its own", async () => {
    await renderScreen();
    act(() => usePackJobStore.setState({ job: {
      job_id: "pack-1", kind: "unpack", file: "Example.wcpk", done: 1, total: 3, cancelling: false,
    } }));
    const progress = screen.getByRole("status", { name: "Unpacking Example.wcpk" });
    expect(progress.parentElement!.classList.contains("startup-actions")).toBe(true);
    expect(screen.queryByRole("button", { name: "Open project…" })).toBeNull();
  });

  // Main clears the run before it opens the unpacked folder.
  it("reads Opening once every byte is written, until the open settles", async () => {
    const user = userEvent.setup();
    let settle: (answer: unknown) => void = () => {};
    dialog.open.mockResolvedValueOnce("/home/u/in/Example.wcpk").mockResolvedValueOnce("/home/u/Projects");
    ipc.projectUnpackInspect.mockResolvedValueOnce({ name: "Example", folder_name: "Example", files: 3, bytes: 3 });
    ipc.projectUnpack.mockReturnValueOnce(new Promise((resolve) => { settle = resolve }));
    await renderScreen();
    await user.click(screen.getByRole("button", { name: "Open project…" }));
    await vi.waitFor(() => expect(ipc.projectUnpack).toHaveBeenCalled());

    // Main sends the full total and the clear back to back: no render need land between them.
    const run = { job_id: "pack-1", kind: "unpack", file: "Example.wcpk", done: 3, total: 3, cancelling: false } as const;
    act(() => {
      usePackJobStore.setState({ job: run });
      usePackJobStore.setState({ job: null });
    });
    expect(screen.getByRole("status", { name: "Unpacking Example.wcpk" }).textContent).toContain("Opening…");
    expect(screen.queryByRole("button", { name: "Open project…" })).toBeNull();

    await act(async () => settle({ outcome: "done", dir: "/home/u/Projects/Example" }));
    expect(screen.queryByRole("status", { name: "Unpacking Example.wcpk" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open project…" })).toBeTruthy();
  });

  it("goes back to Open project when the unpack is cancelled", async () => {
    const user = userEvent.setup();
    dialog.open.mockResolvedValueOnce("/home/u/in/Example.wcpk").mockResolvedValueOnce("/home/u/Projects");
    ipc.projectUnpackInspect.mockResolvedValueOnce({ name: "Example", folder_name: "Example", files: 3, bytes: 3 });
    ipc.projectUnpack.mockReturnValueOnce(new Promise(() => {}));
    await renderScreen();
    await user.click(screen.getByRole("button", { name: "Open project…" }));
    await vi.waitFor(() => expect(ipc.projectUnpack).toHaveBeenCalled());

    act(() => usePackJobStore.setState({ job: { job_id: "pack-1", kind: "unpack", file: "Example.wcpk", done: 3, total: 3, cancelling: true } }));
    act(() => usePackJobStore.setState({ job: null }));
    expect(screen.queryByRole("status", { name: "Unpacking Example.wcpk" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open project…" })).toBeTruthy();
  });
});

describe("a file the OS hands over", () => {
  it("waits while the picker is open, then opens as a picked file does", async () => {
    const user = userEvent.setup();
    const entered = vi.fn();
    let closePicker: (picked: string | null) => void = () => {};
    dialog.open.mockReturnValueOnce(new Promise((resolve) => { closePicker = resolve }));
    ipc.projectOpen.mockResolvedValue({ already_open: false });
    render(<StartupScreen onWorkspaceReady={entered} />);
    await screen.findByText(RECENTS[0]!.name);
    expect(fileOpen.ready).toBe(true);

    await user.click(screen.getByRole("button", { name: "Open project…" }));
    expect(fileOpen.ready, "the screen took a request while its picker was open").toBe(false);
    await act(async () => closePicker(null));
    expect(fileOpen.ready).toBe(true);

    await act(async () => fileOpen.handle!("/home/u/Videos/Trip/project.wcpr"));
    expect(ipc.projectOpen).toHaveBeenCalledWith("/home/u/Videos/Trip/project.wcpr", true);
    expect(entered).toHaveBeenCalledOnce();
  });
});
