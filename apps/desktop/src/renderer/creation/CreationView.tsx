import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, CopyIcon, SparklesIcon, StarIcon } from "lucide-react";
import { open as openDialog } from "@/bridge/dialog";
import { convertFileSrc, invoke } from "@/bridge/ipc";
import { join } from "@/bridge/path";
import { AppIcon } from "@/components/AppIcon";
import { Button } from "@/components/ui/button";
import { AppInput } from "../components/AppInput";
import { WindowControls } from "../components/WindowControls";
import { CREATION_STAGES, REFINEMENTS, SHAPES, type CreationJobView, type CreationState, type CreationVersion, type RefineInput } from "../../shared/creation";
import { MEDIA_EXTENSIONS } from "../../shared/mediaExtensions";
import { formatMediaDuration } from "../frames";
import {
  creationAdd, creationCancel, creationDuplicate, creationFavourite, creationPause, creationPreview, creationRefine, creationRename, creationRestore, creationResume, creationSave,
} from "../ipc";
import { LearnedPart, StylePart } from "./CreationStyle";
import { creationShown, errorText, followCreation, useCreationStore } from "./creationStore";

const LENGTHS = [15, 30, 60] as const;
const shapeOf = (v: { width: number; height: number }) => (v.width === v.height ? "1:1" : v.width > v.height ? "16:9" : "9:16");

export function CreationButton() {
  const { t } = useTranslation();
  const { state, setOpen } = useCreationStore();
  if (!state?.project_id) return null;
  return (
    <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
      <AppIcon icon={SparklesIcon} size="body" aria-hidden />
      {state.job?.state === "running" ? t(`creation.stage.${state.job.stage}`) : t("creation.open")}
    </Button>
  );
}

export function CreationView() {
  const { t } = useTranslation();
  const { state, open, error, setOpen } = useCreationStore();
  const root = useRef<HTMLDivElement>(null);
  const shown = creationShown({ state, open });
  useEffect(followCreation, []);
  useEffect(() => {
    if (shown) root.current?.focus();
  }, [shown]);
  if (!shown || !state) return null;
  const job = state.job && ["running", "paused", "failed"].includes(state.job.state) ? state.job : null;
  return (
    <div ref={root} className="creation-view" role="dialog" aria-modal="true" aria-label={t("creation.open")} tabIndex={-1}>
      <header className="creation-titlebar" data-drag-region>
        <strong data-drag-region>{state.name}</strong>
        <Button onClick={() => setOpen(false)}>{t("creation.open_editor")}</Button>
        <WindowControls />
      </header>
      {error && <p className="startup-error" role="alert">{errorText(t, error)}</p>}
      {job ? <Working job={job} /> : <Results state={state} />}
    </div>
  );
}

function Working({ job }: { job: CreationJobView }) {
  const { t } = useTranslation();
  const { run } = useCreationStore();
  const at = CREATION_STAGES.indexOf(job.stage);
  const { progress } = job;
  return (
    <main className="creation-working">
      <h2>{t(job.state === "running" ? `creation.stage.${job.stage}` : `creation.stopped.${job.state === "paused" ? "paused" : "failed"}`)}</h2>
      {job.state === "failed" && job.error && <p role="alert">{errorText(t, job.error)}</p>}
      <ol className="creation-stages">
        {CREATION_STAGES.map((stage, i) => (
          <li key={stage} data-state={i < at ? "done" : i === at ? "now" : undefined} aria-current={i === at ? "step" : undefined}>
            <span aria-hidden>{i < at && <AppIcon icon={CheckIcon} size="caption" />}</span>
            {t(`creation.stage.${stage}`)}
          </li>
        ))}
      </ol>
      <progress
        aria-label={t(`creation.stage.${job.stage}`)}
        {...(job.state === "running" && !progress?.total ? {} : { max: progress?.total || 1, value: progress?.done ?? 0 })}
      />
      <Skipped files={job.skipped} />
      <div className="creation-row">
        {job.state === "running" ? (
          <Button onClick={() => void run(creationPause())}>{t("creation.pause")}</Button>
        ) : (
          <Button variant="default" onClick={() => void run(creationResume())}>{t(job.state === "failed" ? "creation.try_again" : "creation.continue")}</Button>
        )}
        <Button variant="ghost" onClick={() => void run(creationCancel())}>{t("creation.cancel")}</Button>
      </div>
      <p className="creation-note">{t("creation.originals")}</p>
    </main>
  );
}

function Skipped({ files }: { files: CreationJobView["skipped"] }) {
  const { t } = useTranslation();
  if (!files.length) return null;
  return (
    <details className="creation-note">
      <summary>{t("creation.skipped", { count: files.length })}</summary>
      <ul>{files.map((f) => <li key={f.file}>{f.file.split(/[\\/]/).at(-1)}: {f.reason}</li>)}</ul>
    </details>
  );
}

function Results({ state }: { state: CreationState }) {
  const { t } = useTranslation();
  const { run, setOpen } = useCreationStore();
  const [looked, setLooked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { versions, current } = state;
  useEffect(() => setLooked(null), [current]);
  const version = versions.find((v) => v.id === (looked ?? current)) ?? null;

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const refine = (change: RefineInput) => act(() => run(creationRefine(change)));
  const add = () =>
    act(async () => {
      const picked = await openDialog({ multiple: true, filters: [{ name: t("creation.files_filter"), extensions: [...MEDIA_EXTENSIONS] }] });
      if (Array.isArray(picked) && picked.length) await run(creationAdd(picked));
    });
  const exportVideo = () =>
    act(async () => {
      if (looked && looked !== current && !(await run(creationRestore(looked)))) return;
      if (!state.dir) return;
      try {
        await invoke("export_job_start", { preset_id: "builtin:match", output_path: await join(state.dir, "output", `${state.name ?? "video"}.mp4`), on_conflict: "rename" });
      } catch (e) {
        await run(Promise.reject(e));
      }
    });

  if (!versions.length) {
    return (
      <main className="creation-working">
        <h2>{t("creation.make_title")}</h2>
        <p>{t("creation.make_text")}</p>
        <div className="creation-row">
          <Button variant="default" disabled={busy} onClick={() => void act(() => run(creationAdd([])))}>{t("creation.make")}</Button>
          <Button disabled={busy} onClick={() => void add()}>{t("creation.add_files")}</Button>
        </div>
      </main>
    );
  }
  const isCurrent = version !== null && version.id === current;
  return (
    <main className="creation-results">
      <section className="creation-stage" aria-label={t("creation.preview")}>
        {version?.preview ? (
          <video key={version.preview} src={convertFileSrc(version.preview)} controls playsInline preload="auto" />
        ) : (
          <div className="creation-empty">
            <p>{t(version && !isCurrent ? "creation.no_preview_other" : state.edited ? "creation.edited" : "creation.no_preview")}</p>
            {(!version || isCurrent) && <Button disabled={busy} onClick={() => void act(() => run(creationPreview()))}>{t(busy ? "creation.preview_busy" : "creation.make_preview")}</Button>}
          </div>
        )}
      </section>
      <aside className="creation-side">
        {version && (
          <div>
            <h2>{version.name ?? t(`creation.version_name.${version.kind}`, { number: version.number })}</h2>
            <p className="creation-facts">
              {[formatMediaDuration(version.length_us), shapeOf(version), t("creation.clips", { count: version.clips })].join(" · ")}
            </p>
          </div>
        )}
        <div className="creation-row">
          <Button variant="default" disabled={busy} onClick={() => void exportVideo()}>{t("creation.export")}</Button>
          {version && !isCurrent && <Button disabled={busy} onClick={() => void act(() => run(creationRestore(version.id)))}>{t("creation.use_version")}</Button>}
          {state.edited && !version && <Button disabled={busy} onClick={() => void act(() => run(creationSave()))}>{t("creation.save_version")}</Button>}
          <Button disabled={busy} onClick={() => setOpen(false)}>{t("creation.edit_timeline")}</Button>
        </div>
        {state.notes.filter((n) => n.code === "no_better_shot" || n.code === "no_long_shot").map((n) => (
          <p key={n.code} className="creation-notice" role="status">{t(`creation.note.${n.code}`, { value: n.value })}</p>
        ))}
        {version && <Notes version={version} />}
        {state.job && <Skipped files={state.job.skipped} />}
        {state.new_media > 0 && (
          <div className="creation-notice">
            <span>{t("creation.new_media", { count: state.new_media })}</span>
            <Button size="sm" disabled={busy} onClick={() => void act(() => run(creationAdd([])))}>{t("creation.use_new_media")}</Button>
          </div>
        )}
        {(isCurrent || state.edited) && !looked && (
          <section aria-labelledby="creation-change">
            <h3 id="creation-change">{t("creation.change")}</h3>
            <div className="creation-chips">
              {REFINEMENTS.map((kind) => (
                <Button key={kind} size="sm" disabled={busy || (kind === "people" && state.options.people)} onClick={() => void refine({ kind })}>{t(`creation.refine.${kind}`)}</Button>
              ))}
              {(state.has_speech || state.options.captions) && (
                <Button size="sm" disabled={busy} onClick={() => void refine({ kind: "captions", on: !state.options.captions })}>{t(state.options.captions ? "creation.refine.captions_off" : "creation.refine.captions_on")}</Button>
              )}
              {state.has_music && (
                <Button size="sm" disabled={busy} onClick={() => void refine({ kind: "music", on: !state.options.music })}>{t(state.options.music ? "creation.refine.music_off" : "creation.refine.music_on")}</Button>
              )}
            </div>
            <div className="creation-chips">
              {LENGTHS.map((length_s) => (
                <Button key={length_s} size="sm" disabled={busy} onClick={() => void refine({ kind: "length", length_s })}>{t("creation.seconds", { value: length_s })}</Button>
              ))}
              {SHAPES.map((shape) => (
                <Button key={shape} size="sm" disabled={busy || (version !== null && shapeOf(version) === shape)} onClick={() => void refine({ kind: "shape", shape })}>{shape}</Button>
              ))}
            </div>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void add()}>{t("creation.add_files")}</Button>
          </section>
        )}
        {(isCurrent || state.edited) && !looked && <StylePart state={state} disabled={busy} onUse={refine} />}
        {(isCurrent || state.edited) && !looked && state.shots.length > 0 && (
          <details className="creation-shots">
            <summary>{t("creation.shots", { count: state.shots.length })}</summary>
            <ul>
              {state.shots.map((shot) => (
                <li key={shot.id}>
                  <span title={shot.label}>{formatMediaDuration(shot.t_start_us)} · {shot.label}</span>
                  <Button size="sm" variant="ghost" disabled={busy || shot.locked} aria-label={t("creation.replace_shot", { name: shot.label })} onClick={() => void refine({ kind: "replace", clip: shot.id })}>{t("creation.replace")}</Button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <section aria-labelledby="creation-versions">
          <h3 id="creation-versions">{t("creation.versions")}</h3>
          <ul className="creation-versions">
            {versions.map((v) => (
              <VersionRow key={v.id} version={v} current={v.id === current} looked={v.id === version?.id} disabled={busy} onLook={() => setLooked(v.id === current ? null : v.id)} />
            ))}
          </ul>
        </section>
        <LearnedPart learning={state.learning} />
      </aside>
    </main>
  );
}

function VersionRow({ version, current, looked, disabled, onLook }: { version: CreationVersion; current: boolean; looked: boolean; disabled: boolean; onLook: () => void }) {
  const { t } = useTranslation();
  const { run } = useCreationStore();
  const [name, setName] = useState<string | null>(null);
  const title = version.name ?? t(`creation.version_name.${version.kind}`, { number: version.number });
  const finish = () => {
    if (name?.trim() && name.trim() !== title) void run(creationRename(version.id, name.trim()));
    setName(null);
  };
  return (
    <li data-looked={looked || undefined}>
      {name === null ? (
        <button type="button" disabled={disabled} aria-pressed={looked} onClick={onLook} onDoubleClick={() => setName(title)} title={t("creation.rename_hint")}>
          <span>{title}</span>
          <small>{formatMediaDuration(version.length_us)} · {shapeOf(version)}{current ? ` · ${t("creation.in_timeline")}` : ""}</small>
        </button>
      ) : (
        <AppInput value={name} ariaLabel={t("creation.rename")} autoFocus onValueChange={setName} onBlur={finish} onKeyDown={(e) => {
          if (e.key === "Enter") finish();
          if (e.key === "Escape") setName(null);
        }} />
      )}
      <Button variant="ghost" size="sm" disabled={disabled} aria-label={t("creation.duplicate")} title={t("creation.duplicate")} onClick={() => void run(creationDuplicate(version.id))}>
        <AppIcon icon={CopyIcon} size="body" aria-hidden />
      </Button>
      <Button variant="ghost" size="sm" aria-pressed={version.favourite} aria-label={t(version.favourite ? "creation.unfavourite" : "creation.favourite")} title={t(version.favourite ? "creation.unfavourite" : "creation.favourite")}
        onClick={() => void run(creationFavourite(version.id, !version.favourite))}>
        <AppIcon icon={StarIcon} size="body" fill={version.favourite ? "currentColor" : "none"} aria-hidden />
      </Button>
    </li>
  );
}

function Notes({ version }: { version: CreationVersion }) {
  const { t } = useTranslation();
  const { review, notes } = version;
  if (!review && !notes.length) return null;
  return (
    <ul className="creation-notes">
      {notes.map((n) => (
        <li key={n.code}>{t(`creation.note.${n.code}`, { value: Math.abs(n.value), count: Math.abs(n.value) })}</li>
      ))}
      {version.story && version.story.parts > 1 && <li>{t("creation.story", { count: version.story.parts, shown: version.story.parts - version.story.missing })}</li>}
      {review && (review.issues.length === 0 ? <li>{t("creation.checked")}</li> : review.issues.slice(0, 5).map((i, n) => (
        <li key={`${i.code}${i.at_us}${n}`}>{formatMediaDuration(i.at_us)}: {t(`assistant.review_${i.code}`, { value: i.value })}</li>
      )))}
      {review && review.repairs > 0 && <li>{t("creation.repairs", { count: review.repairs })}</li>}
    </ul>
  );
}
