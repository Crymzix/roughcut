import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PlusIcon, ScanSearchIcon } from "lucide-react";
import {
  LIBRARY_CHANGED_EVENT,
  type LibraryMoment,
  type LibraryOrientation,
  type LibrarySpeech,
  type LibrarySearchResult,
  type LibraryStatus,
} from "../../shared/library";
import { listen } from "@/bridge/events";
import { AppIcon } from "@/components/AppIcon";
import { AppInput } from "../components/AppInput";
import { AppSelect } from "../components/AppSelect";
import { Button } from "../components/ui/button";
import { tryMutate } from "../errors/tryMutate";
import { formatMediaDuration } from "../frames";
import {
  addMediaLayer,
  addTrack,
  aiOverview,
  getMediaFrame,
  libraryAnalyze,
  libraryCancel,
  librarySearch,
  libraryStatus,
} from "../ipc";
import { requestSettings } from "../settings/settingsRequest";
import { useProjectSummary } from "../state/projectStore";
import { VideoWatch } from "./VideoWatch";

const ORIENTATIONS: readonly LibraryOrientation[] = ["any", "portrait", "landscape"];
const SPEECH: readonly LibrarySpeech[] = ["any", "with", "without"];
const TYPING_PAUSE_MS = 180;

export function Still({ moment }: { moment: Pick<LibraryMoment, "media_id" | "src_keyframe_us"> }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getMediaFrame(moment.media_id, moment.src_keyframe_us).then(
      (url) => live && setSrc(url),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [moment.media_id, moment.src_keyframe_us]);
  return src ? <img src={src} alt="" draggable={false} /> : null;
}

export function LibraryPanel({ onMutated }: { onMutated: () => Promise<void> }) {
  const { t } = useTranslation();
  const summary = useProjectSummary();
  const mediaKey = summary?.media.map((m) => `${m.id}:${m.content_hash ?? ""}`).join() ?? "";
  const [status, setStatus] = useState<LibraryStatus | null>(null);
  const [text, setText] = useState("");
  const [orientation, setOrientation] = useState<LibraryOrientation>("any");
  const [usableOnly, setUsableOnly] = useState(true);
  const [hideSimilar, setHideSimilar] = useState(false);
  const [speech, setSpeech] = useState<LibrarySpeech>("any");
  const [noModels, setNoModels] = useState(false);
  const [result, setResult] = useState<LibrarySearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unwatched, setUnwatched] = useState(0);
  const adding = useRef(false);
  const analyzed = status?.analyzed ?? 0;
  const steps = status?.steps_done ?? 0;

  useEffect(() => {
    let live = true;
    const read = () => void libraryStatus().then((s) => live && setStatus(s), (e) => live && setError(String(e)));
    read();
    const stop = listen<LibraryStatus>(LIBRARY_CHANGED_EVENT, (e) => live && setStatus(e.payload));
    return () => {
      live = false;
      void stop.then((off) => off());
    };
  }, [mediaKey]);

  useEffect(() => {
    let live = true;
    void aiOverview().then((o) => live && setNoModels(o.recommended.ids.includes("footage-search")), () => {});
    return () => {
      live = false;
    };
  }, [status]);

  useEffect(() => {
    if (analyzed === 0) {
      setResult(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      librarySearch({ text, orientation, usable_only: usableOnly, hide_similar: hideSimilar, speech }).then(
        (found) => {
          if (!live) return;
          setResult(found);
          setError(null);
        },
        (e) => live && setError(String(e)),
      );
    }, TYPING_PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text, orientation, usableOnly, hideSimilar, speech, analyzed, steps, unwatched, mediaKey]);

  const add = useCallback(
    async (moment: LibraryMoment) => {
      const root = summary?.compositions[summary.root_id];
      if (!root || adding.current) return;
      adding.current = true;
      try {
        const done = await tryMutate(async () => {
          const track = root.tracks[0];
          const end = Math.max(0, ...(track?.layers ?? []).map((l) => l.t_end_us));
          await addMediaLayer(
            track?.id ?? (await addTrack()),
            moment.media_id,
            end,
            moment.kind === "Video" ? { srcInUs: moment.src_start_us, srcOutUs: moment.src_end_us } : undefined,
          );
        }, "library_add");
        if (done) await onMutated();
      } finally {
        adding.current = false;
      }
    },
    [summary, onMutated],
  );

  const run = (action: () => Promise<LibraryStatus>) => void action().then(setStatus, (e) => setError(String(e)));

  if (!status) return <div className="library-panel">{error && <p role="alert" className="library-note">{error}</p>}</div>;
  if (status.total === 0) return <div className="library-panel"><p className="placeholder">{t("library.empty_project")}</p></div>;

  const waiting = status.total - status.analyzed - status.queued - status.failed.length;
  const working = status.steps_left > 0;
  const progress = { done: status.steps_done, total: status.steps_done + status.steps_left };

  return (
    <div className="library-panel">
      {analyzed > 0 && (
        <div className="library-controls">
          <AppInput
            type="search"
            clearable
            clearAriaLabel={t("library.clear")}
            placeholder={t("library.search")}
            ariaLabel={t("library.search")}
            value={text}
            onValueChange={setText}
          />
          <div className="library-filters">
            <div role="group" aria-label={t("library.orientation")} className="library-orientation">
              {ORIENTATIONS.map((value) => (
                <button key={value} type="button" aria-pressed={orientation === value} onClick={() => setOrientation(value)}>
                  {t(`library.${value}`)}
                </button>
              ))}
            </div>
            {steps > analyzed && (
              <AppSelect
                value={speech}
                ariaLabel={t("library.speech")}
                options={SPEECH.map((value) => ({ value, label: t(`library.speech_${value}`) }))}
                onValueChange={(value) => setSpeech(value as LibrarySpeech)}
              />
            )}
            <label>
              <input type="checkbox" checked={usableOnly} onChange={(e) => setUsableOnly(e.target.checked)} />
              {t("library.usable_only")}
            </label>
            {status.labels_available && (
              <label title={t("library.hide_similar_hint")}>
                <input type="checkbox" checked={hideSimilar} onChange={(e) => setHideSimilar(e.target.checked)} />
                {t("library.hide_similar")}
              </label>
            )}
          </div>
        </div>
      )}

      {analyzed === 0 && !working && status.failed.length === 0 ? (
        <div className="library-intro">
          <AppIcon icon={ScanSearchIcon} size="heading" aria-hidden />
          <strong>{t("library.intro_title")}</strong>
          <p>{t("library.intro")}</p>
          <Button variant="default" size="lg" onClick={() => run(libraryAnalyze)}>
            {t("library.analyze", { count: waiting })}
          </Button>
        </div>
      ) : (
        (working || waiting > 0 || status.failed.length > 0 || status.improvable > 0) && (
          <div className="library-job">
            {working ? (
              <>
                <progress value={progress.done} max={progress.total} aria-label={t("library.progress", progress)} />
                <span role="status">
                  {status.running
                    ? t("library.progress_running", { ...progress, step: t(`library.step_${status.running.layer ?? "first"}`), name: status.running.label })
                    : t("library.progress", progress)}
                </span>
                <Button variant="outline" size="sm" onClick={() => run(libraryCancel)}>{t("library.cancel")}</Button>
              </>
            ) : (
              <>
                {status.failed.length > 0 && (
                  <span role="alert" title={status.failed.map((f) => `${f.label}: ${f.error}`).join("\n")}>
                    {t("library.failed", { count: status.failed.length })}
                  </span>
                )}
                <Button variant="outline" size="sm" onClick={() => run(libraryAnalyze)}>
                  {waiting > 0 ? t("library.analyze", { count: waiting }) : status.improvable > 0 ? t("library.improve", { count: status.improvable }) : t("library.retry")}
                </Button>
              </>
            )}
          </div>
        )
      )}

      {analyzed > 0 && <VideoWatch changed={status} onUnwatched={setUnwatched} />}
      {noModels && status.labels_available && (
        <p className="library-note">
          {t("library.get_models")} <Button variant="outline" size="sm" onClick={() => requestSettings("footage")}>{t("library.open_settings")}</Button>
        </p>
      )}
      {!status.labels_available && <p className="library-note">{t("library.no_labels")}</p>}
      {error && <p role="alert" className="library-note">{t("library.search_failed", { detail: error })}</p>}

      {result && (
        <>
          <p className="library-count" role="status">
            {result.total === 0
              ? text.trim() ? t("library.no_results", { query: text.trim() }) : t("library.no_results_filter")
              : result.total > result.moments.length
                ? t("library.results_shown", { shown: result.moments.length, count: result.total })
                : t("library.results", { count: result.total })}
            {result.hidden_similar > 0 && ` · ${t("library.similar_hidden", { count: result.hidden_similar })}`}
          </p>
          <ul className="library-results">
            {result.moments.map((m) => (
              <li key={`${m.media_id}:${m.src_start_us}`} data-testid="library-moment">
                <div className="library-still">
                  <Still moment={m} />
                  {m.kind === "Video" && <span>{formatMediaDuration(m.src_end_us - m.src_start_us)}</span>}
                  <button type="button" title={t("library.add")} aria-label={`${t("library.add")}: ${m.label}`} onClick={() => void add(m)}>
                    <AppIcon icon={PlusIcon} size="title" aria-hidden />
                  </button>
                </div>
                <strong title={m.label}>{m.label}</strong>
                {(m.says || m.watched || m.shows) && (
                  <p title={[m.says && t("library.says", { text: m.says }), m.watched?.text ?? m.shows?.text, m.watched?.sound, m.watched?.problem].filter(Boolean).join("\n")}>
                    {m.says && (m.found_by.includes("speech") || !(m.watched ?? m.shows)) ? t("library.says", { text: m.says }) : (m.watched ?? m.shows)?.text}
                  </p>
                )}
                <small title={m.tags.join(", ")}>
                  {[...(m.kind === "Video" ? [formatMediaDuration(m.src_start_us)] : []), ...(m.matched.length ? m.matched : text.trim() && m.found_by.includes("picture") ? [t("library.looks")] : m.tags).slice(0, 3)].join(" · ")}
                </small>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
