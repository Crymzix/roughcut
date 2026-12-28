import { create } from "zustand";
import type { AssistantMode } from "../../shared/assistant";

/** What the user prepares to send. It stays when the panel or its tab closes. */
export const useComposer = create<{ text: string; mode: AssistantMode; allowProtected: boolean }>(() => ({
  text: "",
  mode: "edit",
  allowProtected: false,
}));
