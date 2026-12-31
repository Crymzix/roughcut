import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AudioLines, Crop, LoaderCircle, Mic, Square, Vibrate, type LucideIcon } from "lucide-react";
import type { ClipTool } from "../../shared/clipTools";
import { AppIcon } from "@/components/AppIcon";
import { Button } from "@/components/ui/button";
import { resolvePauseSubjectSummary } from "../commands/pauseCommands";
import { refusalText } from "../errors/tryMutate";
import { addEffect, frameClip, levelClip, removeEffect, stopClipTool, type LayerSummary } from "../ipc";
import { useOpenComposition } from "../state/projectStore";
import { PropSection } from "./PropSection";

type Tool = ClipTool | "voice" | "loudness";
const VOICE = "audio.voice";

export function ClipToolsSection({ layer, onMutated }: { layer: LayerSummary; onMutated: () => Promise<void> }) {
  const { t } = useTranslation();
  const sound = resolvePauseSubjectSummary(layer, useOpenComposition());
  const picture = layer.params.kind === "VideoClip";
  const [busy, setBusy] = useState<Tool | null>(null);
  const [note, setNote] = useState<{ text: string; ask?: ClipTool } | null>(null);
  const stopped = useRef(false);
  if (!picture && !sound) return null;
  const voice = sound?.effects.find((e) => e.kind === VOICE);

  const run = async (tool: Tool, work: () => Promise<{ text: string; ask?: ClipTool }>) => {
    stopped.current = false;
    setBusy(tool);
    setNote(null);
    try {
      const next = await work();
      await onMutated();
      setNote(next);
    } catch (e) {
      setNote({ text: stopped.current ? t("clip_tools.stopped") : refusalText(e) });
    } finally {
      setBusy(null);
    }
  };
  const frame = (tool: ClipTool, replace = false) => run(tool, async () => {
    const { kept } = await frameClip(layer.id, tool, replace);
    if (kept === "own_place") return { text: t("clip_tools.kept.own_place"), ask: tool };
    return { text: kept ? t(`clip_tools.kept.${kept}`) : t(`clip_tools.done.${tool}`) };
  });
  const level = () => run("loudness", async () => {
    const answer = await levelClip(sound!.id);
    if (answer.kept !== null) return { text: t(`clip_tools.kept.${answer.kept}`) };
    return { text: t(answer.limited ? "clip_tools.done.loudness_limited" : "clip_tools.done.loudness", { from: answer.from_lufs.toFixed(1), to: answer.to_lufs.toFixed(1) }) };
  });
  const speak = () => run("voice", async () => {
    if (voice) await removeEffect(sound!.id, voice.id);
    else await addEffect(sound!.id, VOICE);
    return { text: t(voice ? "clip_tools.done.voice_off" : "clip_tools.done.voice") };
  });

  const button = (tool: Tool, icon: LucideIcon, act: () => unknown, pressed?: boolean) => (
    <Button size="sm" variant="outline" className="justify-start aria-pressed:bg-accent" title={t(`clip_tools.hint.${tool}`)} disabled={busy !== null} aria-busy={busy === tool} {...(pressed === undefined ? {} : { "aria-pressed": pressed })} onClick={() => void act()}>
      <AppIcon icon={busy === tool ? LoaderCircle : icon} size="label" aria-hidden className={busy === tool ? "animate-spin" : undefined} />
      {t(`clip_tools.${tool}`)}
    </Button>
  );

  return (
    <PropSection layerKind={layer.kind} sectionId="clip_tools" title={t("clip_tools.title")}>
      <div className="grid grid-cols-2 gap-1.5">
        {picture ? button("steady", Vibrate, () => frame("steady")) : null}
        {picture ? button("reframe", Crop, () => frame("reframe")) : null}
        {sound ? button("voice", Mic, speak, voice !== undefined) : null}
        {sound ? button("loudness", AudioLines, level) : null}
      </div>
      {busy === "steady" || busy === "reframe" || busy === "loudness" ? (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground" role="status">
          {t(`clip_tools.busy.${busy}`)}
          <Button size="sm" variant="ghost" onClick={() => { stopped.current = true; void stopClipTool(); }}>
            <AppIcon icon={Square} size="label" aria-hidden />
            {t("clip_tools.stop")}
          </Button>
        </div>
      ) : null}
      {note ? <p className="prop-hint mt-1.5" role="status">{note.text}</p> : null}
      {note?.ask ? (
        <div className="mt-1.5 flex gap-1.5">
          <Button size="sm" onClick={() => void frame(note.ask!, true)}>{t("clip_tools.replace")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setNote(null)}>{t("clip_tools.keep")}</Button>
        </div>
      ) : null}
    </PropSection>
  );
}
