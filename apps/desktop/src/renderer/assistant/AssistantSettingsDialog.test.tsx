// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../i18n";
import type { AssistantState } from "../../shared/assistant";
import { AssistantSettingsDialog } from "./AssistantSettingsDialog";

afterEach(cleanup);
const open = (provider: "local" | "anthropic", local_model: string | null) =>
  render(<AssistantSettingsDialog state={{ settings: { provider, model: "", url: "", input_price: null, output_price: null, message_limit_usd: 1, month_limit_usd: 10 }, has_key: {}, local_model } as unknown as AssistantState} onSaved={vi.fn()} onClose={vi.fn()} />);

it("asks for no key and no spending limit for the model on this computer", () => {
  open("local", "Small model");
  expect(screen.getByText("Small model")).toBeTruthy();
  expect(screen.queryByLabelText(/key/i)).toBeNull();
  expect(screen.queryByText(/limit/i)).toBeNull();
});

it("says that the model on this computer is not installed", () => {
  open("local", null);
  expect(screen.getByText("Not installed")).toBeTruthy();
});
