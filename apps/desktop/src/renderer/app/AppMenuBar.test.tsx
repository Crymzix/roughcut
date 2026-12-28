// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppMenuBar, DevMenu } from "./AppMenuBar";
import { registerCommandProvider } from "../commands/registry";
import { useSaveStatusStore } from "../state/saveStatusStore";
import { BRAND } from "../../shared/brand";
import { EMPTY_DOCK_WORKSPACE_SNAPSHOT } from "../workspace/dockWorkspaceAdapter";


vi.mock("../components/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("@/bridge/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/bridge/ipc")>()),
  invoke: vi.fn(async () => null),
}));
vi.mock("./HelpMenu", () => ({ HelpMenu: () => null }));

describe("DevMenu", () => {
  afterEach(cleanup);

  it("renders no Dev chrome when disabled for a production build", () => {
    const { container } = render(<DevMenu enabled={false} />);

    expect(container.childElementCount).toBe(0);
    expect(screen.queryByText("Performance Monitor")).toBeNull();
  });

  it("opens the Performance Monitor from the development dropdown", async () => {
    const onOpen = vi.fn();
    render(<DevMenu enabled onOpenPerformanceMonitor={onOpen} />);

    fireEvent.click(screen.getByRole("button", { name: /Dev/ }));
    const entry = await screen.findByText("Performance Monitor");
    fireEvent.click(entry);

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("runs the Motif cold start from the development dropdown", async () => {
    const onColdStart = vi.fn();
    render(<DevMenu enabled onMotifColdStart={onColdStart} />);

    fireEvent.click(screen.getByRole("button", { name: /Dev/ }));
    fireEvent.click(await screen.findByText(/Motif Cold Start/));

    expect(onColdStart).toHaveBeenCalledOnce();
  });

  it("disables the Motif cold start without a project to restart", async () => {
    render(<DevMenu enabled />);

    fireEvent.click(screen.getByRole("button", { name: /Dev/ }));
    const entry = (await screen.findByText(/Motif Cold Start/)).closest("[role=menuitem]");

    expect(entry?.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("AppMenuBar", () => {
  afterEach(() => {
    cleanup();
    useSaveStatusStore.setState({ status: { state: "ok", revision: 0 } });
  });
  const header = (projectName: string | null) =>
    render(
      <AppMenuBar
        projectName={projectName}
        coreError={null}
        onOpenSearch={() => {}}
        workspaceController={null}
        workspaceProfiles={null}
        workspaceSnapshot={EMPTY_DOCK_WORKSPACE_SNAPSHOT}
      />,
    );

  it("names the product and the open project", () => {
    header("Thailand Reel");
    expect(screen.getByText(BRAND.name)).toBeTruthy();
    expect(screen.getByText("Thailand Reel")).toBeTruthy();
    expect(screen.getByText("Autosave on")).toBeTruthy();
  });

  it("does not claim autosave while a save fails", () => {
    useSaveStatusStore.setState({
      status: { state: "failing", revision: 1 } as ReturnType<typeof useSaveStatusStore.getState>["status"],
    });
    header("Thailand Reel");
    expect(screen.queryByText("Autosave on")).toBeNull();
  });

  it("runs the export command, and only when it is available", () => {
    const run = vi.fn();
    let enabled = false;
    const stop = registerCommandProvider(() => [
      { id: "export", labelKey: "actions.export", enabled: () => enabled, run },
    ]);
    header("Thailand Reel");
    const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Export" });
    expect(button().disabled).toBe(true);
    enabled = true;
    cleanup();
    header("Thailand Reel");
    fireEvent.click(button());
    expect(run).toHaveBeenCalledOnce();
    stop();
  });
});
