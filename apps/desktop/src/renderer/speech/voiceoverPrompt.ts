import { create } from "zustand";

/// The voiceover dialog's open state, as module-level state — `checkpointPrompt`'s
/// shape, minus the target: this operation has
/// no scope. It needs a script, not a selection, so there is nothing to
/// capture at open.

interface VoiceoverPromptState {
  open: boolean;
  /// The script of a dialog left for Settings, for the next opening only.
  kept: string;
}

export const useVoiceoverPromptStore = create<VoiceoverPromptState>(() => ({
  open: false,
  kept: "",
}));

export function openVoiceoverPrompt(): void {
  useVoiceoverPromptStore.setState({ open: true });
}

export function closeVoiceoverPrompt(): void {
  useVoiceoverPromptStore.setState({ open: false, kept: "" });
}

/// Close for a visit to Settings, and keep the script.
export function leaveVoiceoverPrompt(script: string): void {
  useVoiceoverPromptStore.setState({ open: false, kept: script });
}
