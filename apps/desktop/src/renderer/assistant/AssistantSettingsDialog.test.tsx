// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../i18n";
import type { AssistantState } from "../../shared/assistant";
import { assistantPictures } from "../ipc";
import { AssistantSettingsDialog } from "./AssistantSettingsDialog";

vi.mock("../ipc", async (real) => ({ ...(await real<object>()), assistantPictures: vi.fn(async () => ({})) }));
afterEach(cleanup);
const open = (provider: "local" | "anthropic", local_model: string | null) =>
  render(<AssistantSettingsDialog state={{ settings: { provider, model: "", url: "", input_price: null, output_price: null, message_limit_usd: 1, month_limit_usd: 10 }, has_key: {}, local_model, pictures: provider === "local" ? null : "declined", destination: { host: "api.anthropic.com", local: false } } as unknown as AssistantState} onSaved={vi.fn()} onClose={vi.fn()} />);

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

it("lets the user allow pictures for the saved service, and says where they go", async () => {
  open("anthropic", null);
  expect(screen.getByText(/still pictures .* to api\.anthropic\.com/)).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Let the assistant see pictures" }));
  await waitFor(() => expect(assistantPictures).toHaveBeenCalledWith("api.anthropic.com", true));
});
