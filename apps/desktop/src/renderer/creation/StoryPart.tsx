import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { LONGEST_LINE, MOST_LINES, type StoryLine } from "../../shared/creation";
import { MODEL_DEFINITIONS } from "../../shared/inference-models";
import { AppSelect } from "../components/AppSelect";
import { refusalText } from "../errors/tryMutate";
import { formatMediaDuration } from "../frames";
import { creationStory, creationVoice, listVoices, previewVoice, type VoiceList } from "../ipc";
import { requestSettings } from "../settings/settingsRequest";
import { CloneVoiceDialog } from "../speech/CloneVoiceDialog";
import { formatCost, speechCostUsd } from "../speech/voicePreview";
import { VoiceSample } from "../speech/VoiceSample";
import { errorText, useCreationStore } from "./creationStore";

const LONGEST_VOICE_SECS = 60;
type Row = StoryLine & { key: number; sound?: Blob | null };

interface Props {
  lines: StoryLine[];
  /** The video uses a story of the user now. */
  told: boolean;
  disabled: boolean;
  act: (work: () => Promise<unknown>) => Promise<unknown>;
  onUse: (lines: StoryLine[]) => Promise<unknown>;
}

const written = (rows: readonly Row[]): StoryLine[] => rows.flatMap(({ text, voice }) => (text.trim() ? [{ text: text.trim(), voice }] : []));

/** The story in the words of the user, with the voice of the user or a made voice. */
export function StoryPart({ lines, told, disabled, act, onUse }: Props) {
  const { t } = useTranslation();
  const { run } = useCreationStore();
  const next = useRef(0);
  const row = (line: StoryLine): Row => ({ ...line, key: next.current++ });
  const [rows, setRows] = useState<Row[]>(() => (lines.length ? lines : [{ text: "", voice: null }]).map(row));
  const latest = useRef(rows);
  const [voices, setVoices] = useState<VoiceList | null>(null);
  const [voice, setVoice] = useState("");
  const [wanted, setWanted] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [noService, setNoService] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const change = (to: Row[]) => { latest.current = to; if (live.current) setRows(to); };
  const patch = (key: number, more: Partial<Row>) => change(latest.current.map((r) => (r.key === key ? { ...r, ...more } : r)));
  const save = () => run(creationStory(written(latest.current)));
  const write = (r: Row, text: string) => {
    const [first = "", ...more] = text.split(/\n+/).map((l) => l.slice(0, LONGEST_LINE));
    const at = latest.current.findIndex((x) => x.key === r.key);
    const old = { ...r, text: first, ...(r.voice?.made ? { voice: null, sound: null } : {}) };
    change([...latest.current.slice(0, at), old, ...more.filter((l) => l.trim()).map((l) => row({ text: l, voice: null })), ...latest.current.slice(at + 1)].slice(0, MOST_LINES));
  };
  const place = async (key: number, sound: Blob, made: boolean) => {
    const added = await creationVoice(new Uint8Array(await sound.arrayBuffer()));
    patch(key, { voice: { ...added, made }, sound });
    await save();
  };
  const record = (key: number, sound: Blob | null) => {
    setError("");
    if (!sound) return patch(key, { sound: null });
    void act(() => place(key, sound, false).catch((e: unknown) => { patch(key, { sound: null }); setError(errorText(t, refusalText(e))); }));
  };

  const load = async () => {
    setWanted(true);
    setError("");
    setNoService(false);
    try {
      const list = await listVoices();
      if (!live.current) return;
      setVoices(list);
      setVoice((list.voices.find((v) => v.cloned) ?? list.voices[0])?.id ?? "");
    } catch (e) {
      if (!live.current) return;
      setNoService(true);
      setError(refusalText(e));
    }
  };
  const silent = rows.filter((r) => r.text.trim() && !r.voice);
  const speak = () =>
    act(async () => {
      setError("");
      try {
        for (const [i, r] of silent.entries()) {
          if (!live.current) return;
          setDone(i + 1);
          const { audio } = await previewVoice({ text: r.text.trim(), voice });
          await place(r.key, new Blob([audio]), true);
        }
      } catch (e) {
        if (live.current) setError(errorText(t, refusalText(e)));
      } finally {
        if (live.current) setDone(null);
      }
    });

  const provider = voices && (MODEL_DEFINITIONS.find((d) => d.family === "voiceover" && d.backend === voices.provider)?.name ?? voices.provider);
  const ready = written(rows);
  return (
    <section aria-labelledby="creation-story">
      <h3 id="creation-story">{t("creation.story.title")}</h3>
      <p className="creation-note">{t("creation.story.hint")}</p>
      <ol className="creation-story">
        {rows.map((r, i) => (
          <li key={r.key}>
            <div className="creation-title">
              <textarea className="app-input" rows={2} value={r.text} aria-label={t("creation.story.line", { number: i + 1 })} placeholder={i === 0 ? t("creation.story.placeholder") : undefined} disabled={disabled} onChange={(e) => write(r, e.target.value)} onBlur={() => void save()} />
              {rows.length > 1 && <Button size="sm" variant="ghost" disabled={disabled} aria-label={t("creation.story.remove", { number: i + 1 })} onClick={() => { change(latest.current.filter((x) => x.key !== r.key)); void save(); }}>×</Button>}
            </div>
            {r.text.trim() && <VoiceSample label={t("creation.story.record", { number: i + 1 })} maxSecs={LONGEST_VOICE_SECS} value={r.sound ?? null} onChange={(sound) => record(r.key, sound)} disabled={disabled} allowFile />}
            {r.voice && (
              <span className="creation-note">
                {t("creation.story.spoken", { length: formatMediaDuration(r.voice.length_us) })}{" "}
                <Button size="sm" variant="ghost" disabled={disabled} onClick={() => { patch(r.key, { voice: null, sound: null }); void save(); }}>{t("creation.story.drop_voice")}</Button>
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="creation-chips">
        <Button size="sm" disabled={disabled || rows.length >= MOST_LINES} onClick={() => change([...latest.current, row({ text: "", voice: null })])}>{t("creation.story.add")}</Button>
        {silent.length > 0 && !voices && <Button size="sm" disabled={disabled || (wanted && !noService)} onClick={() => void load()}>{t(wanted && !noService ? "creation.story.loading" : "creation.story.with_voice")}</Button>}
        {noService && <Button size="sm" onClick={() => requestSettings("voiceover")}>{t("creation.story.choose_service")}</Button>}
      </div>
      {voices && silent.length > 0 && (
        <>
          <AppSelect value={voice} onValueChange={setVoice} disabled={disabled} ariaLabel={t("creation.story.voice")} className="voice-select" popupClassName="voice-select-popup" options={voices.voices.map((v) => ({ value: v.id, label: v.cloned ? `${v.name} · ${t("creation.story.my_voice")}` : v.name }))} />
          <p className="creation-note">{t("creation.story.cost", { provider, count: silent.length, cost: formatCost(speechCostUsd(silent.reduce((n, r) => n + r.text.trim().length, 0), voices.usd_per_million_chars)) })}</p>
          <div className="creation-chips">
            <Button size="sm" disabled={disabled || !voice} onClick={() => void speak()}>{done === null ? t("creation.story.speak") : t("creation.story.speaking", { done, total: silent.length + done - 1 })}</Button>
            {voices.clone && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setCloning(true)}>{t("creation.story.clone")}</Button>}
          </div>
        </>
      )}
      {silent.length > 0 && <p className="creation-note">{t("creation.story.silent")}</p>}
      {error && <p className="new-project-error" role="alert">{error}</p>}
      <div className="creation-chips">
        <Button size="sm" variant="default" disabled={disabled || !ready.length} onClick={() => void onUse(ready)}>{t("creation.story.use")}</Button>
        {told && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void onUse([])}>{t("creation.story.stop")}</Button>}
      </div>
      {cloning && voices?.clone && (
        <CloneVoiceDialog
          facts={voices.clone}
          onClose={() => setCloning(false)}
          onCloned={(made) => {
            setVoices({ ...voices, voices: [made, ...voices.voices.filter((v) => v.id !== made.id)] });
            setVoice(made.id);
            setCloning(false);
          }}
        />
      )}
    </section>
  );
}
