import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { CreationState } from "../../shared/creation";
import type { VideoState } from "../../shared/video";
import { formatMediaDuration } from "../frames";
import { videoWatchState } from "../ipc";
import { VideoWatchDialog } from "../library/VideoWatch";

interface Props { director: CreationState["director"]; running: boolean; trouble: string | null; busy: boolean; onDirect: (on: boolean) => Promise<unknown> }

/** Gemini as the director of the automatic video. Nothing leaves this computer before the user turns it on. */
export function DirectorPart({ director, running, trouble, busy, onDirect }: Props) {
  const { t } = useTranslation();
  const [setup, setSetup] = useState<VideoState | null>(null);
  if (!director) return null;
  const isReady = (s: VideoState) => s.permission === "allowed" && s.has_key;
  const turnOn = async () => {
    const state = await videoWatchState();
    if (isReady(state)) await onDirect(true);
    else setSetup(state);
  };
  const cost = { length: formatMediaDuration(director.seconds * 1e6), about: director.about_usd.toFixed(2), most: director.most_usd.toFixed(2) };
  return (
    <section className="creation-notice" aria-label={t("creation.director.title")}>
      <span>
        <strong>{t("creation.director.title")}</strong> {t(director.on ? "creation.director.on" : "creation.director.offer", cost)}
        {director.on && trouble && <span role="alert"> {trouble === "no_plan" ? t("creation.director.no_plan") : t("creation.director.trouble", { detail: trouble })}</span>}
      </span>
      {director.on ? (
        <>
          {!running && <Button size="sm" disabled={busy} onClick={() => void onDirect(true)}>{t("creation.director.again")}</Button>}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onDirect(false)}>{t("creation.director.turn_off")}</Button>
        </>
      ) : (
        <Button size="sm" variant="default" disabled={busy} onClick={() => void turnOn()}>{t("creation.director.turn_on")}</Button>
      )}
      {setup && <VideoWatchDialog direct state={setup} onSaved={(s) => { if (isReady(s)) void onDirect(true); }} onClose={() => setSetup(null)} />}
    </section>
  );
}
