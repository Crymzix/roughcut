import type { TFunction } from "i18next";
import { create } from "zustand";
import { listen } from "@/bridge/events";
import { CREATION_CHANGED_EVENT, type CreationState } from "../../shared/creation";
import { creationState } from "../ipc";

const REFUSALS = ["no_media", "no_usable", "no_project", "no_video", "no_version", "no_job", "busy", "export", "locked", "no_style", "no_reference", "no_rhythm", "long_reference", "no_watch", "story_short", "told_edited", "no_voice"] as const;

interface CreationStore {
  state: CreationState | null;
  /// Null until the user chooses: then the view opens for a running job or an unchanged video.
  open: boolean | null;
  error: string | null;
  setOpen: (open: boolean) => void;
  run: (work: Promise<CreationState>) => Promise<boolean>;
}

const receive = (next: CreationState) =>
  useCreationStore.setState((old) => ({ state: next, ...(old.state?.project_id !== next.project_id ? { open: null, error: null } : {}) }));

export const useCreationStore = create<CreationStore>((set) => ({
  state: null,
  open: null,
  error: null,
  setOpen: (open) => set({ open }),
  run: async (work) => {
    set({ error: null });
    try {
      receive(await work);
      return true;
    } catch (e) {
      set({ error: messageOf(e) });
      return false;
    }
  },
}));

export function creationShown({ state, open }: Pick<CreationStore, "state" | "open">): boolean {
  if (!state?.project_id) return false;
  if (open !== null) return open;
  return (state.job !== null && ["running", "paused", "failed"].includes(state.job.state)) || state.current !== null;
}

/// The words of an error from the main process, without the words of Electron.
export function messageOf(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']*':\s*(?:\w*Error:\s*)?/, "");
}

export function errorText(t: TFunction, error: string): string {
  const code = REFUSALS.find((c) => error === c);
  return code ? t(`creation.refused.${code}`) : error;
}

/// Loads the state and follows each change. Returns the stop function.
export function followCreation(): () => void {
  let live = true;
  let stop: (() => void) | null = null;
  void listen<CreationState>(CREATION_CHANGED_EVENT, (e) => receive(e.payload)).then((u) => {
    if (live) stop = u;
    else u();
  });
  void creationState().then((s) => live && receive(s), () => {});
  return () => {
    live = false;
    stop?.();
  };
}
