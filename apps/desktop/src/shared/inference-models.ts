/** Model identity is independent of its execution backend and downloaded artifacts. */
export type ModelFamily = "speech" | "vlm" | "voiceover" | "search";
export const MODEL_FAMILIES: readonly ModelFamily[] = ["speech", "vlm", "voiceover", "search"];
export type ModelBackend = "onnx" | "whisper_cpp" | "funasr" | "openai" | "elevenlabs" | "gemini" | "qwen" | "qwen3_vl" | "minicpm_v" | "byo_endpoint";
/** A provider's own service, reached with only an API key: no address, no
 *  files. One key per provider, under the provider's tag, serves every family
 *  it runs (ADR 0184). */
export type CloudBackend = "openai" | "elevenlabs" | "gemini" | "qwen";
export function isCloudBackend(backend: ModelBackend): backend is CloudBackend {
  return backend === "openai" || backend === "elevenlabs" || backend === "gemini" || backend === "qwen";
}
export interface ModelLocalConfig {
  binary: string;
  model: string;
  tokens?: string;
  mmproj?: string;
  device?: string;
  threads?: number;
}
export interface ModelEndpoint {
  url: string;
  model: string;
  /** Per-request timeout in seconds, for a server slower than the automatic
   *  ceiling allows (#69). Absent → native scales the ceiling with the request.
   *  Run tuning, not identity: changing it neither forks a custom model nor
   *  invalidates verification. Bounds: ENDPOINT_TIMEOUT_MIN_S..MAX_S. */
  timeout_s?: number;
  /** Vision only: how many sampled frames one request carries. A window is
   *  described in requests of this many frames at the sampling rate the user
   *  chose, so a model with a larger context takes fewer, larger requests.
   *  Absent → 16. Run tuning like the timeout: not identity, not in the
   *  description cache key. Bounds: ENDPOINT_FRAMES_PER_REQUEST_MIN..MAX. */
  frames_per_request?: number;
  /** Vision only: how many of those requests may be in flight at once, for a
   *  server that batches. Absent → 1. Bounds: ENDPOINT_CONCURRENCY_MIN..MAX. */
  concurrency?: number;
}
/** Legal request-timeout range, read by the store's parsing, the manager's
 *  validation and the editor field alike. */
export const ENDPOINT_TIMEOUT_MIN_S = 10;
export const ENDPOINT_TIMEOUT_MAX_S = 3600;
/** Whether `v` is a request timeout the store keeps. */
export function isEndpointTimeout(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= ENDPOINT_TIMEOUT_MIN_S && v <= ENDPOINT_TIMEOUT_MAX_S;
}
/** Legal frames-per-request and concurrency for a vision endpoint — the same
 *  ranges native clamps to (`vlm::config::ENDPOINT_FRAMES_PER_REQUEST`,
 *  `ENDPOINT_CONCURRENCY`). */
export const ENDPOINT_FRAMES_PER_REQUEST_MIN = 1;
export const ENDPOINT_FRAMES_PER_REQUEST_MAX = 64;
export const ENDPOINT_CONCURRENCY_MIN = 1;
export const ENDPOINT_CONCURRENCY_MAX = 8;
const wholeIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
export function isEndpointFramesPerRequest(v: unknown): v is number {
  return wholeIn(v, ENDPOINT_FRAMES_PER_REQUEST_MIN, ENDPOINT_FRAMES_PER_REQUEST_MAX);
}
export function isEndpointConcurrency(v: unknown): v is number {
  return wholeIn(v, ENDPOINT_CONCURRENCY_MIN, ENDPOINT_CONCURRENCY_MAX);
}
export interface ModelDefinition {
  id: string;
  name: string;
  family: ModelFamily;
  backend: ModelBackend;
  locality: "local" | "online";
  artifacts: readonly string[];
  /** Spoken languages a speech model covers, as primary BCP-47 subtags.
   *  Absent: any (a multilingual model, or one the user serves). Transcription
   *  refuses a clip in a language outside it rather than return garbage. */
  languages?: readonly string[];
  /** Voiceover only: the model a provider with several runs, injected as
   *  `voiceover_model`. The catalog value is the default; the user picks
   *  another from `voiceoverModels` and the profile stores it. Absent for a
   *  provider with one model (OpenAI `tts-1`). */
  ttsModel?: string;
  /** Peak memory of the running model, measured on an Apple M5 (docs/model-benchmarks.md). */
  memoryMiB?: number;
}
export interface VoiceoverModel { id: string; label: string }
/** The ElevenLabs voiceover models Settings offers, in display order, the
 *  first the default. Native keeps each one's character cap and refuses any
 *  other id (`speech::backends::elevenlabs::TTS_MODELS`), so a row added here
 *  needs its row there. */
export const ELEVENLABS_VOICEOVER_MODELS: readonly VoiceoverModel[] = [
  { id: "eleven_v4", label: "Eleven v4" },
  { id: "eleven_multilingual_v2", label: "Eleven Multilingual v2" },
  { id: "eleven_flash_v2_5", label: "Eleven Flash v2.5" },
];
/** As above, for `speech::backends::gemini::TTS_MODELS`. */
export const GEMINI_VOICEOVER_MODELS: readonly VoiceoverModel[] = [
  { id: "gemini-3.8-flash-tts", label: "Gemini 3.8 Flash TTS" },
  { id: "gemini-3.8-flash-lite-tts", label: "Gemini 3.8 Flash-Lite TTS" },
];
/** As above, for `speech::backends::qwen::TTS_MODELS`. */
export const QWEN_VOICEOVER_MODELS: readonly VoiceoverModel[] = [
  { id: "qwen-audio-3.1-tts-flash", label: "Qwen-Audio 3.1 Flash" },
  { id: "qwen-audio-3.1-tts-plus", label: "Qwen-Audio 3.1 Plus" },
];
const VOICEOVER_MODELS: Partial<Record<ModelBackend, readonly VoiceoverModel[]>> = {
  elevenlabs: ELEVENLABS_VOICEOVER_MODELS, gemini: GEMINI_VOICEOVER_MODELS, qwen: QWEN_VOICEOVER_MODELS,
};
/** The models a voiceover profile chooses from; empty for one that runs a
 *  single model. */
export function voiceoverModels(p: Pick<ModelDefinition, "family" | "backend">): readonly VoiceoverModel[] {
  return (p.family === "voiceover" && VOICEOVER_MODELS[p.backend]) || [];
}
/** Whether `v` is a model the profile `p` may run. */
export function isVoiceoverModel(p: Pick<ModelDefinition, "family" | "backend">, v: unknown): v is string {
  return voiceoverModels(p).some(m => m.id === v);
}
/** The languages a speech profile covers, from its catalog entry; `null` when
 *  unknown (a custom profile, or a multilingual model). */
export function speechModelLanguages(profileId: string): readonly string[] | null {
  return MODEL_DEFINITIONS.find((d) => d.id === profileId && d.family === "speech")?.languages ?? null;
}
export const MODEL_DEFINITIONS: readonly ModelDefinition[] = [
  { id: "whisper-base", name: "Whisper Base", family: "speech", backend: "whisper_cpp", locality: "local", artifacts: ["whisper-cpp-runtime", "whisper-model-base"], memoryMiB: 420 },
  { id: "whisper-large-v3-turbo", name: "Whisper Large v3 Turbo", family: "speech", backend: "whisper_cpp", locality: "local", artifacts: ["whisper-cpp-runtime", "whisper-model-large-v3-turbo", "silero-vad"], memoryMiB: 900 },
  { id: "paraformer-zh", name: "Paraformer 中文", family: "speech", backend: "funasr", locality: "local", artifacts: ["funasr-runtime", "funasr-model-paraformer-zh"], languages: ["zh"] },
  { id: "openai-whisper", name: "OpenAI Whisper", family: "speech", backend: "openai", locality: "online", artifacts: [] },
  // No `languages`: Scribe is multilingual, and it names rare languages by
  // three-letter codes a primary-subtag list would refuse.
  { id: "elevenlabs-scribe", name: "ElevenLabs Scribe", family: "speech", backend: "elevenlabs", locality: "online", artifacts: [] },
  // Any OpenAI-compatible transcription server (whisper.cpp's whisper-server,
  // speaches, vLLM, a hosted provider) — the speech twin of `vlm-online`.
  { id: "speech-online", name: "Online model", family: "speech", backend: "byo_endpoint", locality: "online", artifacts: [] },
  { id: "qwen3-vl-4b", name: "Qwen3-VL-4B", family: "vlm", backend: "qwen3_vl", locality: "local", artifacts: ["llama-mtmd-runtime", "qwen3-vl-4b-model", "qwen3-vl-4b-mmproj"], memoryMiB: 4600 },
  { id: "footage-search", name: "SigLIP 2 + E5", family: "search", backend: "onnx", locality: "local", artifacts: ["siglip2-vision", "siglip2-text", "siglip2-tokenizer", "e5-small-text", "e5-small-tokenizer"], memoryMiB: 1300 },
  // An entry point for the existing compatible-endpoint adapter, not a new provider preset.
  { id: "vlm-online", name: "Online model", family: "vlm", backend: "byo_endpoint", locality: "online", artifacts: [] },
  // Voiceover runs only these: no custom profiles, no local engine. Each
  // provider declares its voices and limits (`list_voices`).
  { id: "gemini-tts", name: "Google Gemini", family: "voiceover", backend: "gemini", locality: "online", artifacts: [], ttsModel: GEMINI_VOICEOVER_MODELS[0]!.id },
  { id: "qwen-tts", name: "Qwen-Audio", family: "voiceover", backend: "qwen", locality: "online", artifacts: [], ttsModel: QWEN_VOICEOVER_MODELS[0]!.id },
  { id: "elevenlabs-tts", name: "ElevenLabs", family: "voiceover", backend: "elevenlabs", locality: "online", artifacts: [], ttsModel: ELEVENLABS_VOICEOVER_MODELS[0]!.id },
  { id: "openai-tts", name: "OpenAI", family: "voiceover", backend: "openai", locality: "online", artifacts: [] },
];
export interface ModelProfile extends ModelDefinition {
  custom?: boolean;
  local?: ModelLocalConfig;
  endpoint?: ModelEndpoint;
  /** Stable safeStorage tag; no credential material in the model file or IPC view. */
  keyTag?: string;
  verified?: boolean;
  verificationFingerprint?: string;
  executionDevice?: "cpu" | "auto" | "fixed";
}
export interface ModelSettings {
  version: 1;
  profiles: ModelProfile[];
  active: Record<ModelFamily, string | null>;
}
export type ModelPhase = "downloading" | "needs_components" | "installing_components" | "verifying" | "error";
export interface ModelOperation {
  id: string;
  family: ModelFamily;
  phase: ModelPhase;
  progress?: number;
  error?: string;
}
export interface ModelView extends ModelProfile {
  active: boolean;
  installed: boolean;
  supported: boolean;
  missingBytes: number;
  hasKey: boolean;
  customized: boolean;
  /** Bytes actually present in app-owned downloads, including paused partials. */
  downloadedBytes?: number;
}
export interface ModelsView {
  models: ModelView[];
  active: Record<ModelFamily, string | null>;
  operations: ModelOperation[];
}
export interface ModelUseRequest {
  id: string;
  /** Verify and save without changing the current selection. */
  saveOnly?: boolean;
  name?: string;
  local?: ModelLocalConfig;
  endpoint?: ModelEndpoint;
  apiKey?: string;
  restore?: boolean;
  /** Explicitly create another named configuration, even with identical weights. */
  createCustom?: boolean;
  backend?: ModelBackend;
  /** A voiceover profile's model, one of its `voiceoverModels`. Absent keeps
   *  the stored one. */
  ttsModel?: string;
}
export const MODEL_EVENTS = { changed: "models:changed", activated: "models:activated" } as const;
