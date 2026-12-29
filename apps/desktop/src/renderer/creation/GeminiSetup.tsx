import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { listen } from "@/bridge/events";
import { VIDEO_CHANGED_EVENT, type VideoState } from "../../shared/video";
import { videoWatchDirect, videoWatchState } from "../ipc";
import { VideoWatchDialog } from "../library/VideoWatch";
import { messageOf } from "./creationStore";

/** The key and the permission for Gemini, before there is any footage. */
export function GeminiSetup() {
  const { t } = useTranslation();
  const [state, setState] = useState<VideoState | null>(null);
  const [setup, setSetup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<VideoState>) => {
    setError(null);
    work().then(setState, (e) => setError(messageOf(e)));
  };

  useEffect(() => {
    let live = true;
    videoWatchState().then((s) => live && setState(s), (e) => live && setError(messageOf(e)));
    const stop = listen<VideoState>(VIDEO_CHANGED_EVENT, (e) => live && setState(e.payload));
    return () => {
      live = false;
      void stop.then((off) => off());
    };
  }, []);

  if (!state) return error && <p role="alert" className="startup-error">{error}</p>;
  return (
    <section className="creation-notice creation-gemini" aria-label={t("creation.gemini.title")}>
      <span>
        <strong>{t("creation.gemini.title")}.</strong> {t(state.directs ? "creation.gemini.on" : state.has_key ? "creation.gemini.off" : "creation.gemini.no_key")}
        {error && <span role="alert"> {error}</span>}
      </span>
      {state.directs && <Button size="sm" variant="ghost" onClick={() => run(() => videoWatchDirect(false))}>{t("creation.director.turn_off")}</Button>}
      <Button size="sm" variant={state.directs ? "outline" : "default"} onClick={() => setSetup(true)}>
        {t(state.directs ? "creation.gemini.change" : state.has_key ? "creation.director.turn_on" : "creation.gemini.add_key")}
      </Button>
      {setup && <VideoWatchDialog direct state={state} onSaved={(s) => (s.permission === "allowed" ? run(() => videoWatchDirect(true)) : setState(s))} onClose={() => setSetup(false)} />}
    </section>
  );
}
