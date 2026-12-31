import type { AudioEffectDescriptor, StaticParams } from "./catalog";
import type { MeasurementRequest } from "./graph";
import { readMeasurement } from "./graph";

/// Longer than any conform: the measurement clamps to the end of the file.
const WHOLE_FILE: MeasurementRequest = { kind: "rms", inUs: 0, outUs: 24 * 60 * 60 * 1_000_000 };
const FLOOR_UNDER_LEVEL_DB = 12;
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

export const VOICE: AudioEffectDescriptor = {
  kind: "audio.voice",
  version: 1,
  nameI18nKey: "effects.audio_voice.name",
  descI18nKey: "effects.audio_voice.desc",
  category: "audio",
  params: { strength: { default: 50, range: [10, 100], step: 1 } },

  isComplete: () => true,
  measurements: () => [WHOLE_FILE],

  /// Each filter gives as many samples as it takes, which the bake demands.
  buildStage(params: StaticParams, labels, ctx) {
    const level = readMeasurement(ctx, WHOLE_FILE);
    if (level === null) return `[${labels.in}]anull[${labels.out}]`;
    const part = clamp(params.strength ?? 50, 0, 100) / 100;
    const floor = clamp(level - FLOOR_UNDER_LEVEL_DB, -80, -20).toFixed(1);
    const threshold = clamp(level + 2, -60, 0).toFixed(1);
    return `[${labels.in}]highpass=f=75:p=2,afftdn=nr=${Math.max(1, 24 * part).toFixed(2)}:nf=${floor},`
      + `acompressor=threshold=${threshold}dB:ratio=${(1 + 3 * part).toFixed(2)}:attack=8:release=160:knee=6:makeup=${(1 + 1.2 * part).toFixed(2)},`
      + `equalizer=f=3500:t=q:w=0.9:g=${(5 * part).toFixed(2)}[${labels.out}]`;
  },
};
