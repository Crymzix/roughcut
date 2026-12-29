import { describe, expect, it } from "vitest";
import { formatCost, previewText, speechCostUsd } from "./voicePreview";

describe("previewText", () => {
  it("speaks a short script unchanged, so Generate reuses the same audio", () => {
    expect(previewText(" One line.\n")).toBe(" One line.\n");
  });
  it("stops a long script at the end of a sentence", () => {
    const script = `First sentence. Second one! ${"word ".repeat(100)}`;
    expect(previewText(script)).toBe("First sentence. Second one!");
    expect(previewText(`第一句。第二句。${"字".repeat(400)}`)).toBe("第一句。第二句。");
  });
  it("cuts between words when the text has no sentence end", () => {
    const spoken = previewText("word ".repeat(200));
    expect(spoken.endsWith("word")).toBe(true);
    expect(spoken.length).toBeLessThanOrEqual(300);
    expect(previewText("字".repeat(400)).length).toBe(300);
  });
});

it("shows a very small cost as less than one cent", () => {
  expect(formatCost(speechCostUsd(100, 30))).toBe("< $0.01");
  expect(formatCost(speechCostUsd(3000, 30))).toBe("$0.09");
});
