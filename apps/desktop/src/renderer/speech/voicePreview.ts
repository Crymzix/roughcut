const PREVIEW_CHARS = 300;

/// What "Listen" speaks: a short script whole, so its audio serves Generate
/// too, else the sentences that fit.
export function previewText(script: string): string {
  const text = script.trim();
  if (text.length <= PREVIEW_CHARS) return script;
  const head = text.slice(0, PREVIEW_CHARS);
  const sentence = Math.max(...[...head.matchAll(/[.!?](?=\s)|[。！？]/g)].map((m) => m.index + 1), 0);
  return head.slice(0, sentence || Math.max(head.lastIndexOf(" "), 0) || PREVIEW_CHARS).trim();
}

/// About what the script costs, in US dollars.
export function speechCostUsd(chars: number, usdPerMillionChars: number): number {
  return (chars * usdPerMillionChars) / 1_000_000;
}

export function formatCost(usd: number): string {
  return usd < 0.01 ? "< $0.01" : `$${usd.toFixed(2)}`;
}
