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
import { CREATION_STAGES, LONGEST_TITLE, LOOK_IDS, REFINEMENTS, SHAPES, type CreationJobView, type CreationState, type CreationVersion, type RefineInput, type Readiness, SoundReview, type StudyView } from "../../shared/creation";
import { MEDIA_EXTENSIONS } from "../../shared/mediaExtensions";
import { formatMediaDuration } from "../frames";
import {
  creationAdd, creationCancel, creationDirect, creationDuplicate, creationFavourite, creationMusicFolder, creationPause, creationPreview, creationRefine, creationRename, creationRestore, creationResume, creationSave, creationScreen, creationWatch,
} from "../ipc";
import { LearnedPart, StylePart } from "./CreationStyle";
import { DirectorPart } from "./DirectorPart";
import { StoryPart } from "./StoryPart";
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
      {state.job?.state === "running" && !state.job.background ? t(`creation.stage.${state.job.stage}`) : t("creation.open")}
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
  useEffect(() => {
    void creationScreen(shown);
  }, [shown]);
  if (!shown || !state) return null;
  const job = state.job && !state.job.background && ["running", "paused", "failed"].includes(state.job.state) ? state.job : null;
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
      if (state.job?.background && state.job.state === "running" && !(await run(creationCancel()))) return;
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
        {state.study && <Study study={state.study} first={versions.length === 1} looked={looked} current={current} onLook={setLooked} />}
        <DirectorPart director={state.director} running={state.study?.state === "running"} trouble={state.study?.trouble ?? null} busy={busy} onDirect={(on) => act(() => run(creationDirect(on)))} />
        {version?.directed && <p className="creation-note">{t("creation.director.idea", { idea: version.directed })}</p>}
        {version?.adjusted && version.adjusted.length > 0 && (
          <details className="creation-note">
            <summary>{t("creation.director.adjusted", { count: version.adjusted.reduce((n, c) => n + c.count, 0) })}</summary>
            <ul>{version.adjusted.map((c) => <li key={c.code}>{t(`creation.director.change.${c.code}`, { count: c.count })}</li>)}</ul>
          </details>
        )}
        {(isCurrent || state.edited) && !looked && <StoryPart key={state.project_id} lines={state.story_lines} told={!!state.options.told} disabled={busy} act={act} onUse={(lines) => refine({ kind: "told", lines })} />}
        {version?.review?.readiness && <ReadinessView readiness={version.review.readiness} />}
        {version && <Notes version={version} />}
        {version && <Watched version={version} usd={isCurrent ? state.watch_usd : null} busy={busy || state.watching} watching={state.watching} onWatch={() => void act(() => run(creationWatch(version.id)))} />}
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
              {(state.steadied || !state.options.steady) && (
                <Button size="sm" disabled={busy} onClick={() => void refine({ kind: "steady", on: !state.options.steady })}>{t(state.options.steady ? "creation.refine.steady_off" : "creation.refine.steady_on")}</Button>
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
            {state.directions.length > 1 && (
              <>
                <h3 id="creation-telling">{t("creation.telling")}</h3>
                <div className="creation-chips" role="group" aria-labelledby="creation-telling">
                  {state.directions.map((direction) => (
                    <Button key={direction} size="sm" disabled={busy || version?.direction === direction} title={t(`creation.direction_hint.${direction}`)} onClick={() => void refine({ kind: "direction", direction })}>{t(`creation.direction.${direction}`)}</Button>
                  ))}
                </div>
              </>
            )}
            <h3 id="creation-look">{t("creation.look_title")}</h3>
            <div className="creation-chips" role="group" aria-labelledby="creation-look">
              {LOOK_IDS.map((look) => (
                <Button key={look} size="sm" disabled={busy || (state.options.look ?? "natural") === look} title={t(`creation.look_hint.${look}`)} onClick={() => void refine({ kind: "look", look })}>{t(`creation.look.${look}`)}</Button>
              ))}
            </div>
            <TitleField key={state.options.title ?? ""} title={state.options.title ?? ""} disabled={busy} onUse={(text) => void refine({ kind: "title", text })} />
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void add()}>{t("creation.add_files")}</Button>
          </section>
        )}
        {(isCurrent || state.edited) && !looked && <MusicPart folder={state.music_folder} disabled={busy} onUse={refine} act={act} />}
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

function MusicPart({ folder, disabled, onUse, act }: { folder: string | null; disabled: boolean; onUse: (change: RefineInput) => Promise<unknown>; act: (work: () => Promise<unknown>) => Promise<unknown> }) {
  const { t } = useTranslation();
  const { run } = useCreationStore();
  const choose = () =>
    act(async () => {
      const picked = await openDialog({ directory: true });
      if (typeof picked === "string" && await run(creationMusicFolder(picked))) await onUse({ kind: "music", on: true });
    });
  return (
    <section aria-labelledby="creation-music">
      <h3 id="creation-music">{t("creation.music.title")}</h3>
      <p className="creation-note">{folder ? t("creation.music.uses", { folder }) : t("creation.music.hint")}</p>
      <div className="creation-chips">
        <Button size="sm" disabled={disabled} onClick={() => void choose()}>{t(folder ? "creation.music.change" : "creation.music.choose")}</Button>
        {folder && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void act(() => run(creationMusicFolder(null)))}>{t("creation.music.stop")}</Button>}
      </div>
    </section>
  );
}

function TitleField({ title, disabled, onUse }: { title: string; disabled: boolean; onUse: (text: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(title);
  return (
    <form className="creation-title" onSubmit={(e) => { e.preventDefault(); onUse(text.trim()); }}>
      <AppInput value={text} maxLength={LONGEST_TITLE} ariaLabel={t("creation.title.label")} placeholder={t("creation.title.placeholder")} onValueChange={setText} />
      <Button size="sm" type="submit" disabled={disabled || text.trim() === title}>{t(title && !text.trim() ? "creation.title.remove" : "creation.title.use")}</Button>
    </form>
  );
}

function Study({ study, first, looked, current, onLook }: { study: StudyView; first: boolean; looked: string | null; current: string | null; onLook: (id: string | null) => void }) {
  const { t } = useTranslation();
  const { run } = useCreationStore();
  if (study.state === "running") {
    return (
      <div className="creation-notice" role="status">
        <span>
          {first && <strong>{t("creation.study.first_ready")} </strong>}
          {t(`creation.study.${study.step ?? "looking"}`)}
          {study.progress && study.progress.total > 0 && <progress aria-label={t(`creation.study.${study.step ?? "looking"}`)} max={study.progress.total} value={study.progress.done} />}
        </span>
        <Button size="sm" variant="ghost" onClick={() => void run(creationCancel())}>{t("creation.study.stop")}</Button>
      </div>
    );
  }
  if (study.state === "ready" && study.version && study.version !== current) {
    const id = study.version;
    const { comparison } = study;
    const verdict = !comparison || comparison.recommended === id ? "ready" : comparison.recommended === null ? "either" : "first";
    return (
      <div className="creation-notice" role="status">
        <span>
          {t(`creation.study.${verdict}`)}
          {comparison?.reasons.slice(0, 4).map((r) => ` ${t(`creation.study.why.${r}`)}`)}
        </span>
        {looked !== id ? <Button size="sm" onClick={() => onLook(id)}>{t("creation.study.look")}</Button> : <Button size="sm" onClick={() => onLook(null)}>{t("creation.study.look_first")}</Button>}
      </div>
    );
  }
  return study.state === "nothing_better" || study.state === "failed" ? <p className="creation-note">{t(`creation.study.${study.state}`)}</p> : null;
}

function Watched({ version, usd, busy, watching, onWatch }: { version: CreationVersion; usd: number | null; busy: boolean; watching: boolean; onWatch: () => void }) {
  const { t } = useTranslation();
  const { watched } = version;
  if (!watched && usd === null) return null;
  return (
    <details className="creation-shots">
      <summary>{t("creation.watched.title")}</summary>
      {watched ? (
        <ul>
          {watched.sections.flatMap((s) => [
            <li key={`s${s.start_us}`}><p>{formatMediaDuration(s.start_us)}: {s.summary} {s.opening} {s.pace} {s.sound}</p></li>,
            ...s.faults.map((f, n) => <li key={`f${s.start_us}-${n}`}><p>{formatMediaDuration(f.at_us)}: {f.fault} {f.advice}</p></li>),
          ])}
        </ul>
      ) : (
        <>
          <p className="creation-note">{t("creation.watched.what", { usd: (usd ?? 0).toFixed(2) })}</p>
          <Button size="sm" disabled={busy} onClick={onWatch}>{t(watching ? "creation.watched.busy" : "creation.watched.start")}</Button>
        </>
      )}
    </details>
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

/** The share of the silence says the same as each silent part, so then only the share shows. */
const soundLines = (sound: SoundReview | undefined) => {
  const all = sound?.findings ?? [];
  return all.filter((f) => f.code !== "unexpected_silence" || !all.some((o) => o.code === "excessive_silence")).slice(0, 4);
};

/** Findings about the whole video that the readiness already names. A finding at one place stays, because its time helps. */
const NAMED_BY: Partial<Record<Readiness["parts"][number]["reasons"][number]["code"], string>> = { weak_opening: "weak_opening", weak_ending: "weak_ending", silent_parts: "excessive_silence" };
const namedIn = (readiness: Readiness | undefined) => new Set(readiness?.parts.flatMap((p) => p.reasons.flatMap((r) => NAMED_BY[r.code] ?? [])));

const WORST_FIRST = { poor: 0, fair: 1, unknown: 2, good: 3 } as const;

function ReadinessView({ readiness }: { readiness: Readiness }) {
  const { t } = useTranslation();
  const parts = readiness.parts.filter((p) => p.state !== "good").sort((a, b) => WORST_FIRST[a.state] - WORST_FIRST[b.state]);
  return (
    <section aria-labelledby="creation-readiness">
      <h3 id="creation-readiness">{t(`creation.readiness.status.${readiness.status}`)}</h3>
      <p className="creation-note">{t(`creation.readiness.about.${readiness.status}`)}</p>
      {parts.length > 0 && (
        <ul className="creation-notes">
          {parts.flatMap((p) => p.reasons.length
            ? p.reasons.map((r) => <li key={`${p.id}${r.code}`}>{t(`creation.readiness.reason.${r.code}`, { value: Math.round(Math.abs(r.value)), count: Math.round(Math.abs(r.value)) })}</li>)
            : [<li key={p.id}>{t("creation.readiness.not_known", { part: t(`creation.readiness.part.${p.id}`) })}</li>])}
        </ul>
      )}
    </section>
  );
}

function Notes({ version }: { version: CreationVersion }) {
  const { t } = useTranslation();
  const { review, notes } = version;
  if (!review && !notes.length) return null;
  const named = namedIn(review?.readiness);
  return (
    <ul className="creation-notes">
      {notes.filter((n) => n.code !== "events_missing" || !version.story).map((n) => (
        <li key={n.code}>{t(`creation.note.${n.code}`, { value: Math.abs(n.value), count: Math.abs(n.value) })}</li>
      ))}
      {version.story && version.story.parts > 1 && <li>{t("creation.story", { count: version.story.parts, shown: version.story.parts - version.story.missing })}</li>}
      {review && (review.issues.length === 0 ? !review.editorial?.length && !review.sound?.findings.length && <li>{t("creation.checked")}</li> : review.issues.slice(0, 5).map((i, n) => (
        <li key={`${i.code}${i.at_us}${n}`}>{formatMediaDuration(i.at_us)}: {t(`assistant.review_${i.code}`, { value: i.value })}</li>
      )))}
      {review?.editorial?.filter((f) => f.code !== "missing_event" && !named.has(f.code)).slice(0, 5).map((f, n) => (
        <li key={`${f.code}${f.start_us}${n}`}>{formatMediaDuration(f.start_us)}: {t(`creation.finding.${f.code}`, { value: f.value, count: f.value })}</li>
      ))}
      {soundLines(review?.sound).filter((f) => !named.has(f.code)).map((f) => (
        <li key={`${f.code}${f.start_us}`}>{formatMediaDuration(f.start_us)}: {t(`creation.sound.${f.code}`, { value: Math.abs(f.value), count: Math.abs(f.value) })}</li>
      ))}
      {review && review.repairs > 0 && <li>{t("creation.repairs", { count: review.repairs })}</li>}
    </ul>
  );
}
