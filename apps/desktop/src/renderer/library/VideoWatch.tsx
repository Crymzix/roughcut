import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsIcon } from "lucide-react";
import { VIDEO_CHANGED_EVENT, VIDEO_MODELS, type VideoModel, type VideoState } from "../../shared/video";
import { listen } from "@/bridge/events";
import { AppIcon } from "@/components/AppIcon";
import { AppDialog } from "../components/AppDialog";
import { AppInput } from "../components/AppInput";
import { AppSelect } from "../components/AppSelect";
import { Button } from "../components/ui/button";
import { messageOf } from "../creation/creationStore";
import { formatMediaDuration } from "../frames";
import { videoWatchAllow, videoWatchKey, videoWatchModel, videoWatchStart, videoWatchState, videoWatchStop } from "../ipc";

const dollars = (n: number) => `$${Math.max(0.01, n).toFixed(2)}`;

/** `changed` is new after each change of the analysis. `onUnwatched` gets the seconds without notes, so the results can refresh. */
export function VideoWatch({ changed, onUnwatched }: { changed: unknown; onUnwatched: (seconds: number) => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<VideoState | null>(null);
  const [setup, setSetup] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    videoWatchState().then((s) => live && setState(s), (e) => live && setError(messageOf(e)));
    const stop = listen<VideoState>(VIDEO_CHANGED_EVENT, (e) => live && setState(e.payload));
    return () => {
      live = false;
      void stop.then((off) => off());
    };
  }, [changed]);

  const unwatched = state?.left.seconds;
  useEffect(() => {
    if (unwatched !== undefined) onUnwatched(unwatched);
  }, [unwatched, onUnwatched]);

  if (!state) return error && <p role="alert" className="library-note">{error}</p>;
  const { left, running, ended, failed } = state;
  if (!running && left.clips + state.watched_clips === 0) return null;
  const part = running ? Math.min(running.done + 1, running.total) : 0;
  const ready = state.permission === "allowed" && state.has_key;
  const run = (work: () => Promise<VideoState>) => {
    setError(null);
    work().then(setState, (e) => setError(messageOf(e)));
  };
  const amount = { count: left.clips, length: formatMediaDuration(left.seconds * 1e6), about: dollars(left.about_usd), most: dollars(left.most_usd) };

  return (
    <section className="library-watch" aria-label={t("video_watch.title")}>
      <div className={running ? "library-job" : "library-job is-ready"}>
        {running ? (
          <>
            <progress value={running.done} max={running.total} aria-label={t("video_watch.progress", { ...running, done: part })} />
            <span role="status">{t("video_watch.progress_running", { ...running, done: part, name: running.label })}</span>
            <Button variant="outline" size="sm" onClick={() => run(videoWatchStop)}>{t("video_watch.stop")}</Button>
          </>
        ) : (
          <>
            <p>{t(!ready ? "video_watch.offer" : left.clips ? "video_watch.left" : "video_watch.all_done", amount)}</p>
            {!ready ? (
              <Button variant="outline" size="sm" onClick={() => setSetup(true)}>{t("video_watch.set_up")}</Button>
            ) : (
              <>
                {left.clips > 0 && <Button variant="outline" size="sm" onClick={() => run(videoWatchStart)}>{t("video_watch.start")}</Button>}
                <button type="button" className="library-watch-settings" aria-label={t("video_watch.settings")} title={t("video_watch.settings")} onClick={() => setSetup(true)}>
                  <AppIcon icon={SettingsIcon} size="body" aria-hidden />
                </button>
              </>
            )}
          </>
        )}
      </div>
      {!running && ended && <p role="alert" className="library-note">{t(`video_watch.ended_${ended.code}`, { detail: ended.detail })}</p>}
      {!running && failed.length > 0 && (
        <p role="alert" className="library-note" title={failed.map((f) => `${f.label}: ${f.error}`).join("\n")}>
          {t("video_watch.failed", { count: failed.length, detail: failed[0]!.error })}
        </p>
      )}
      {error && <p role="alert" className="library-note">{error}</p>}
      {setup && <VideoWatchDialog state={state} onSaved={setState} onClose={() => setSetup(false)} />}
    </section>
  );
}

export function VideoWatchDialog({ state, direct = false, onSaved, onClose }: { state: VideoState; direct?: boolean; onSaved: (state: VideoState) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [key, setKey] = useState("");
  const [model, setModel] = useState(state.model);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allowed = state.permission === "allowed";
  const attempt = async (work: () => Promise<VideoState>) => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await work());
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const save = async () => {
    if (key.trim()) await videoWatchKey(key.trim());
    if (model !== state.model) await videoWatchModel(model);
    return videoWatchAllow(true);
  };

  return (
    <AppDialog title={t(direct ? "creation.gemini.title" : "video_watch.title")} onClose={onClose} dismissOnPointerOutside={!key} panelClassName="agent-connect-dialog assistant-settings">
      <form
        className="assistant-settings-body"
        onSubmit={(e) => {
          e.preventDefault();
          void attempt(save);
        }}
      >
        <div className="assistant-field">
          <span>{t("video_watch.key")}</span>
          <div>
            <AppInput type="password" autoFocus autoComplete="off" spellCheck={false} value={key} ariaLabel={t("video_watch.key")} placeholder={t(state.has_key ? "assistant.key_saved" : "assistant.key_missing")} onValueChange={(value) => { setKey(value); setError(null); }} />
          </div>
        </div>
        {direct ? (
          <p>{t("creation.gemini.what", { about: dollars(state.example.about_usd), most: dollars(state.example.most_usd) })}</p>
        ) : (
          <p>{t("video_watch.what")}</p>
        )}
        <p>{t(direct ? "creation.gemini.consent" : "video_watch.consent", { host: state.host })}</p>
        <p>{t("video_watch.paid_account")}</p>
        <div className="assistant-field">
          <span>{t("assistant.model")}</span>
          <div>
            <AppSelect
              value={model}
              ariaLabel={t("assistant.model")}
              disabled={state.running !== null}
              options={VIDEO_MODELS.map((m) => ({ value: m.id, label: m.name, detail: `$${m.input} / $${m.output}` }))}
              onValueChange={(value) => setModel(value as VideoModel["id"])}
            />
          </div>
        </div>
        <p>{t("video_watch.limits")}</p>
        {error && <p role="alert" className="assistant-notice is-error">{error}</p>}
        <div className="assistant-settings-actions">
          {allowed && <Button variant="outline" size="lg" type="button" disabled={busy} onClick={() => void attempt(() => videoWatchAllow(false))}>{t("video_watch.turn_off")}</Button>}
          <Button variant="default" size="lg" type="submit" disabled={busy || (!state.has_key && !key.trim())}>{t(allowed && (!direct || state.directs) ? "assistant.save" : direct ? "creation.director.turn_on" : "video_watch.allow")}</Button>
        </div>
      </form>
    </AppDialog>
  );
}
