import { useKeybindings } from "../shortcuts/useKeybindings";
import { open as openDialog } from "@/bridge/dialog";
import { documentDir } from "@/bridge/path";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import {
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  type Locale,
} from "../i18n";
import { setLocale, useLinkOriginals } from "../settings/appSettingsStore";
import { useNativeMenu } from "../menu/nativeMenu";
import {
  useShortcuts,
  type HandlerMap,
  type OverrideMap,
} from "../shortcuts/useShortcuts";
import { wireDecodeComponent } from "../settings/decodeComponentStore";
import { SettingsPanel } from "../settings/SettingsPanel";
import { AppDialog } from "../components/AppDialog";
import { AppInput } from "../components/AppInput";
import { AppNumberField } from "../components/AppNumberField";
import { AppSelect } from "../components/AppSelect";
import { WindowControls } from "../components/WindowControls";
import { DiagnosticReport } from '../app/DiagnosticReport';
import { cancelPackJob, packBytes, packPercent } from "../pack/packJobs";
import { openProject, openProjectFile } from "./openProject";
import { CreationHome } from "../creation/CreationHome";
import { useFileOpenRequests } from "./fileOpenRequests";
import { listenForPackJobs, usePackJobStore } from "../pack/packJobStore";
import { UpdateButton } from '../app/UpdateButton';
import { ProgressRing } from "@/components/ProgressRing";
import { Button } from "@/components/ui/button";
import {
  BugIcon,
  FolderOpenIcon,
  GlobeIcon,
  PlusIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import {
  projectNewWorkspace,
  projectOpen,
  recentsLastNewProjectParent,
  recentsList,
  recentsRemove,
  recentsSummaries,
  type PackJobProgress,
  type RecentEntry,
  type RecentSummary,
} from "../ipc";
import {
  CANVAS_FORMATS,
  DEFAULT_CANVAS,
  FPS_OPTIONS,
  resolutionsFor,
  type CanvasFormatId,
  canvasSizeError,
  fpsLabel,
  resolutionLabel,
} from "./canvasPresets";
import { ProjectGrid } from "./ProjectGrid";
import { validateProjectName } from "../../shared/newProject";
import {
  cleanIpcDetail,
  describeCreateError,
  describeOpenError,
  isDeadRecentError,
} from "./openError";
import { AppIcon } from "@/components/AppIcon";

interface Props {
  /// Called once the user has successfully picked or created a workspace.
  /// The host (`main.tsx`) flips the rendered tree to `<App />`.
  onWorkspaceReady: () => void;
}

/// Top-level entry surface per workspace-redesign Q7. Every editor session
/// starts here; the user must pick Create / Open / Recent to advance into
/// the editor.
export function StartupScreen({ onWorkspaceReady }: Props) {
  const { t, i18n } = useTranslation();
  const [recents, setRecents] = useState<RecentEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [summaries, setSummaries] = useState<ReadonlyMap<string, RecentSummary>>(new Map());
  const [newProject, setNewProject] = useState<CanvasFormatId | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [keybindings, setKeybindings] = useKeybindings();
  // A first-launch user on a foreign locale needs a way to switch *before*
  // they can read any of the buttons. Mirrors the editor's header toggle.
  const cycleLocale = useCallback(() => {
    const current = i18n.language as Locale;
    const idx = SUPPORTED_LOCALES.indexOf(current);
    const next =
      SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length] ?? "en-US";
    // Persists to app_settings.json AND switches i18next (see setLocale).
    setLocale(next);
  }, [i18n]);

  const refreshRecents = useCallback(async () => {
    try {
      setRecents(await recentsList());
    } catch (e) {
      // Reading the list has no refusal vocabulary of its own — a failure here
      // is the store's fs or JSON, which stays English (see cleanIpcDetail).
      setError(t("startup.recents_load_failed", { detail: cleanIpcDetail(e) }));
      return;
    }
    // Cards stand on the list alone; posters and facts join when they are read.
    try {
      setSummaries(new Map((await recentsSummaries()).map((s) => [s.path, s])));
    } catch (e) {
      console.warn("[startup] project summaries unavailable:", e);
    }
  }, [t]);

  useEffect(() => {
    void refreshRecents();
  }, [refreshRecents]);

  useEffect(() => {
    if (settingsOpen) void wireDecodeComponent();
  }, [settingsOpen]);

  const runProtected = useCallback(
    async (
      action: () => Promise<void>,
      formatError?: (err: unknown) => string,
    ) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      try {
        await action();
      } catch (e) {
        setError(formatError ? formatError(e) : String(e));
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  // A pack's unpack brings the editor along itself (`project:opened`).
  const openPicked = useCallback(
    () => runProtected(async () => {
      const problem = await openProject(t, onWorkspaceReady);
      if (problem !== null) throw problem;
    }, (e) => String(e)),
    [t, runProtected, onWorkspaceReady],
  );
  // A file the OS handed the app opens as a picked one does, once nothing
  // else on this screen runs.
  useFileOpenRequests(
    (file) => void runProtected(async () => {
      const problem = await openProjectFile(t, file, onWorkspaceReady);
      if (problem !== null) throw problem;
    }, (e) => String(e)),
    !busy,
  );
  const unpacking = usePackJobStore((s) => s.job);
  useEffect(listenForPackJobs, []);
  // Main clears the run before it opens the unpacked folder, so the run this
  // screen started is kept until its open settles: the card reads "Opening"
  // instead of flicking back to Open project before the editor arrives.
  // LANDMINE: read from the store's own transition, not a render. Main sends
  // the full total and the clear back to back, and no render need land between.
  const [endedRun, setEndedRun] = useState<PackJobProgress | null>(null);
  const busyRef = useRef(busy);
  useEffect(() => usePackJobStore.subscribe((now, before) => {
    if (now.job === before.job) return;
    setEndedRun(now.job === null && before.job !== null && busyRef.current ? before.job : null);
  }), []);
  useEffect(() => {
    busyRef.current = busy;
    if (!busy) setEndedRun(null);
  }, [busy]);
  const openWork: OpenWork | null = unpacking
    ? { job: unpacking, opening: false }
    : busy && endedRun !== null && ranToEnd(endedRun)
      ? { job: endedRun, opening: true }
      : null;

  const handlers: HandlerMap = {
    openSettings: () => setSettingsOpen(true),
  };
  const overrides = keybindings as OverrideMap;
  useShortcuts({ handlers, overrides });
  useNativeMenu({ handlers, overrides });

  const openRecent = useCallback(
    async (entry: Pick<RecentEntry, "path">) => {
      await runProtected(
        async () => {
          try {
            await projectOpen(entry.path);
            onWorkspaceReady();
          } catch (e) {
            // Folder was moved/deleted (PROJECT_FOLDER_MISSING) or stopped
            // being a project (NOT_PROJECT_FOLDER). Either way the entry is
            // permanently dead — drop it so the list doesn't keep offering
            // it. Transient errors keep the entry for a retry.
            if (isDeadRecentError(e)) {
              await recentsRemove(entry.path).catch(() => {});
              await refreshRecents();
            }
            throw e;
          }
        },
        (e) => describeOpenError(e, entry.path, t),
      );
    },
    [t, runProtected, onWorkspaceReady, refreshRecents],
  );

  return (
    <div className="startup-screen">
      {/* Frameless window: the startup screen has no app header, so a
          slim strip along the top carries the drag region + caption
          buttons. */}
      <div className="startup-titlebar" data-drag-region>
        {/* Top-left app-level affordances: settings apply below-project
            scope, so they're reachable before a workspace exists. The
            locale toggle + caption buttons stay on the right. */}
        <div className="startup-titlebar-actions">
          <button
            type="button"
            className="startup-settings-toggle"
            onClick={() => setSettingsOpen(true)}
            title={t("settings.heading")}
            aria-label={t("settings.heading")}
          >
            <AppIcon icon={SettingsIcon} size="heading" strokeWidth={1.5} aria-hidden />
          </button>
          <button type="button" className="startup-report-toggle"
            onClick={() => setReportOpen(true)} title={t('help.report_issue')} aria-label={t('help.report_issue')}>
            <AppIcon icon={BugIcon} size="heading" strokeWidth={1.5} aria-hidden />
          </button>
          <UpdateButton />
        </div>
        <button
          type="button"
          className="startup-locale-toggle"
          onClick={cycleLocale}
          title={t("language.switch_label")}
          aria-label={t("language.switch_label")}
        >
          <AppIcon icon={GlobeIcon} className="globe-icon" size="title" aria-hidden />
          <span className="locale-toggle-label">
            {LOCALE_LABELS[(i18n.resolvedLanguage ?? "en-US") as Locale] ??
              "English"}
          </span>
        </button>
        <WindowControls />
      </div>
      <div className="startup-panel">
        <header className="startup-header">
          <img className="startup-logo" src="./icons/icon.svg" alt="" aria-hidden />
          <div className="startup-heading-text">
            <h1>{t("app.title")}</h1>
            <p className="startup-subtitle">{t("startup.subtitle")}</p>
          </div>
          <div className="startup-actions">
            {openWork ? (
              <UnpackCard work={openWork} />
            ) : (
              <button
                type="button"
                className="startup-action"
                onClick={() => void openPicked()}
                disabled={busy}
              >
                <AppIcon icon={FolderOpenIcon} size="title" aria-hidden />
                <span className="startup-action-label">{t("startup.open_project")}</span>
              </button>
            )}
            <button
              type="button"
              className="startup-action primary"
              onClick={() => setNewProject("landscape")}
              disabled={busy}
            >
              <AppIcon icon={PlusIcon} size="title" aria-hidden />
              <span className="startup-action-label">{t("startup.new_project")}</span>
            </button>
          </div>
        </header>

        {error && <p className="startup-error" role="alert">{error}</p>}

        <CreationHome disabled={busy} onOpen={(dir) => openRecent({ path: dir })} />

        <section aria-labelledby="startup-formats-heading">
          <h2 id="startup-formats-heading" className="startup-section-heading">
            {t("startup.formats_heading")}
          </h2>
          <div className="startup-formats">
            {CANVAS_FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                className="startup-format"
                onClick={() => setNewProject(f.id)}
                disabled={busy}
              >
                <span className="startup-format-shape" aria-hidden="true">
                  <span style={{ aspectRatio: `${f.w} / ${f.h}` }} data-wide={f.w > f.h || undefined} />
                </span>
                <span className="startup-format-text">
                  <span className="startup-format-name">
                    {t(`canvas.format.${f.id}`)}
                    <span className="startup-format-ratio">{f.w}:{f.h}</span>
                  </span>
                  <span className="startup-format-use">{t(`canvas.format_use.${f.id}`)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <ProjectGrid
          recents={recents}
          summaries={summaries}
          disabled={busy}
          onOpen={(entry) => void openRecent(entry)}
          onRemove={async (entry) => {
            await recentsRemove(entry.path).catch(() => {});
            await refreshRecents();
          }}
        />
      </div>

      {newProject !== null && (
        <NewProjectForm
          initialFormat={newProject}
          onCancel={() => setNewProject(null)}
          onCreated={() => {
            setNewProject(null);
            onWorkspaceReady();
          }}
        />
      )}
      {settingsOpen && (
        // No composition props: there is no open project here, so the
        // project-scoped "Project" category hides itself (see SettingsPanel).
        <SettingsPanel
          onClose={() => setSettingsOpen(false)}
          keybindings={keybindings}
          onKeybindingsChanged={setKeybindings}
        />
      )}
      {reportOpen && <DiagnosticReport onClose={() => setReportOpen(false)} />}
    </div>
  );
}

/// The unpack in the Open project card, or the open that follows it.
type OpenWork = { job: PackJobProgress; opening: boolean };

/// A run that wrote every byte and was not cancelled goes on to open the folder
/// (`unpack` in main/state/projectPack.ts reports the full total first).
function ranToEnd(job: PackJobProgress): boolean {
  return !job.cancelling && job.total > 0 && job.done >= job.total;
}

/// The unpack this screen started, in place of the Open project card it came
/// from: the ring where the icon was and one line where the label was, so the
/// panel keeps its height. This screen has no work pill, so Cancel is here.
/// Percent and bytes only, never a remaining-time estimate.
function UnpackCard({ work: { job, opening } }: { work: OpenWork }) {
  const { t } = useTranslation();
  const percent = opening ? 100 : packPercent(job);
  const phase = opening
    ? t("startup.opening")
    : job.cancelling
      ? t("status_bar.work.pack_cancelling")
      : percent === undefined
        ? t("status_bar.work.unpacking")
        : t("status_bar.work.unpacking_percent", { percent });
  const line = !opening && !job.cancelling && job.total > 0 ? `${phase} · ${packBytes(t, job)}` : phase;
  const name = t("startup.unpacking", { file: job.file });
  return (
    <div className="startup-action startup-action-working" role="status" aria-label={name} title={name}>
      <ProgressRing label={phase} percent={percent} />
      <span className="startup-action-label">{line}</span>
      {!opening && !job.cancelling && (
        <button
          type="button"
          className="startup-action-cancel"
          onClick={cancelPackJob}
          aria-label={t("compute.ui.cancel")}
          title={t("compute.ui.cancel")}
        >
          <AppIcon icon={XIcon} size="body" aria-hidden />
        </button>
      )}
    </div>
  );
}

/// Join a parent folder + project name into a full path. Picks the
/// separator from whatever the parent uses (`\` if it contains one,
/// else `/`); defaults to `\` since the primary target is Windows.
function joinPath(parent: string, name: string): string {
  const sep = parent.includes("\\") ? "\\" : parent.includes("/") ? "/" : "\\";
  const trimmed = parent.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${name}`;
}

/// Where the default canvas sits on the size ladder, so every format opens on
/// the same step.
const DEFAULT_SIZE_INDEX = resolutionsFor("landscape").findIndex(
  (r) => r.width === DEFAULT_CANVAS.width && r.height === DEFAULT_CANVAS.height,
);

/// Exported for NewProjectForm.test.tsx (same arrangement as CanvasSection).
export function NewProjectForm({
  initialFormat = "landscape",
  onCancel,
  onCreated,
}: {
  initialFormat?: CanvasFormatId;
  onCancel: () => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation();
  const linkOriginals = useLinkOriginals();
  const [name, setName] = useState("");
  const [parentFolder, setParentFolder] = useState<string>("");
  /// Size and rate are authored separately, exactly as Settings › Canvas does it:
  /// they are independent decisions (a 4K project is not automatically a 60 fps
  /// one), and the cross product of the two ladders is 48 entries nobody wants to
  /// scroll. `DEFAULT_CANVAS` is the opening pair both surfaces agree on.
  const [format, setFormat] = useState<CanvasFormatId>(initialFormat);
  const [size, setSize] = useState<{ width: number; height: number }>(
    () => resolutionsFor(initialFormat)[DEFAULT_SIZE_INDEX]!,
  );
  const [customSize, setCustomSize] = useState(false);
  const [fps, setFps] = useState<{ num: number; den: number }>({
    num: DEFAULT_CANVAS.fpsNum,
    den: DEFAULT_CANVAS.fpsDen,
  });
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // First-launch: ask the backend for the last-used parent. If the
  // user never created a project before, fall back to the OS Documents
  // directory so they don't start at `C:\Users\<name>\`.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const last = await recentsLastNewProjectParent();
        if (cancelled) return;
        if (last) {
          setParentFolder(last);
          return;
        }
        const docs = await documentDir();
        if (cancelled) return;
        if (docs) setParentFolder(docs);
      } catch {
        // Leave parentFolder empty; the picker still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const pickParent = useCallback(async () => {
    const picked = await openDialog({
      title: t("new_project.pick_parent_title"),
      directory: true,
      multiple: false,
      ...(parentFolder ? { defaultPath: parentFolder } : {}),
    });
    if (typeof picked === "string") {
      setParentFolder(picked);
      setSubmitError(null);
    }
  }, [t, parentFolder]);

  const nameValidationKey = validateProjectName(name);
  /// Same rule as Settings › Canvas, from the same validator. There is no Apply
  /// button here to hold a bad size back — nothing exists until Create — so an
  /// invalid size gates Create instead.
  const sizeFault = customSize ? canvasSizeError(size.width, size.height) : null;
  const sizeError =
    sizeFault === null ? null : t(sizeFault.key, sizeFault.params ?? {});
  const resolutionValue = customSize
    ? "custom"
    : `${size.width}x${size.height}`;
  const canCreate =
    !busy && !nameValidationKey && parentFolder.length > 0 && sizeError === null;
  const previewPath = name.trim() && parentFolder
    ? joinPath(parentFolder, name.trim())
    : null;

  const submit = useCallback(async () => {
    if (!canCreate) return;
    setBusy(true);
    setSubmitError(null);
    try {
      await projectNewWorkspace({
        parentFolder,
        name: name.trim(),
        canvas: {
          width: size.width,
          height: size.height,
          fpsNum: fps.num,
          fpsDen: fps.den,
        },
      });
      onCreated();
    } catch (e) {
      // The refusal carries no path — main composed the same target this dialog
      // is already previewing — so hand the copy map that, not a parsed-back one.
      setSubmitError(describeCreateError(e, previewPath ?? "", t));
      setBusy(false);
    }
  }, [canCreate, parentFolder, name, size, fps, previewPath, t, onCreated]);

  return (
    <AppDialog
      title={t("new_project.title")}
      onClose={busy ? undefined : onCancel}
      panelClassName="new-project-panel"
    >
        <label className="new-project-row">
          <span>{t("new_project.name")}</span>
          <AppInput
            value={name}
            placeholder={t("new_project.name_placeholder")}
            ariaLabel={t("new_project.name")}
            onValueChange={setName}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canCreate) {
                e.preventDefault();
                void submit();
              }
            }}
            spellCheck={false}
            disabled={busy}
            autoFocus
          />
          {nameValidationKey && name.length > 0 && (
            <span className="new-project-validation">
              {t(nameValidationKey)}
            </span>
          )}
        </label>

        <div className="new-project-row">
          <span>{t("new_project.parent_folder")}</span>
          <div className="new-project-folder">
            <span
              className="new-project-folder-path"
              title={parentFolder}
            >
              {parentFolder || t("new_project.parent_folder_placeholder")}
            </span>
            <Button onClick={pickParent} disabled={busy}>
              {t("new_project.choose_folder")}
            </Button>
          </div>
        </div>

        {previewPath && (
          <p className="new-project-preview" title={previewPath}>
            <span aria-hidden="true">→ </span>
            {previewPath}
          </p>
        )}
        <p className="new-project-hint">{t(linkOriginals ? "new_project.collects_hint_linked" : "new_project.collects_hint")}</p>

        <div className="new-project-row">
          <span>{t("new_project.format")}</span>
          <div className="new-project-formats" role="radiogroup" aria-label={t("new_project.format")}>
            {CANVAS_FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={!customSize && format === f.id}
                disabled={busy}
                onClick={() => {
                  const step = resolutionsFor(format).findIndex(
                    (r) => r.width === size.width && r.height === size.height,
                  );
                  setCustomSize(false);
                  setFormat(f.id);
                  setSize(resolutionsFor(f.id)[step < 0 ? DEFAULT_SIZE_INDEX : step]!);
                }}
              >
                {t(`canvas.format.${f.id}`)}
                <span>{f.w}:{f.h}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="new-project-row">
          <span>{t("new_project.resolution")}</span>
          <AppSelect
            value={resolutionValue}
            onValueChange={(v) => {
              // Custom is a MODE, not a size: it reveals the fields and keeps
              // whatever size was last shown as their starting point.
              if (v === "custom") {
                setCustomSize(true);
                return;
              }
              setCustomSize(false);
              const [w, h] = v.split("x");
              setSize({ width: Number(w), height: Number(h) });
            }}
            disabled={busy}
            ariaLabel={t("new_project.resolution")}
            options={[
              ...resolutionsFor(format).map((r) => ({
                value: `${r.width}x${r.height}`,
                label: resolutionLabel(r),
              })),
              { value: "custom", label: t("new_project.resolution_custom") },
            ]}
          />
        </div>

        {customSize && (
          <div className="new-project-row">
            <span>{t("new_project.custom_size")}</span>
            <div className="new-project-size-fields">
              {/* Deliberately NO min/max on the fields, for the reason Settings ›
                  Canvas gives: Base UI clamps the value it reports while leaving the
                  typed text alone, so a typed 9000 would read 9000 and create 7680.
                  One authority (the validator), one visible message. */}
              <AppNumberField
                value={size.width}
                disabled={busy}
                step={2}
                align="center"
                ariaLabel={t("new_project.width")}
                onValueChange={(v) => setSize((s) => ({ ...s, width: v }))}
              />
              <span aria-hidden="true">×</span>
              <AppNumberField
                value={size.height}
                disabled={busy}
                step={2}
                align="center"
                ariaLabel={t("new_project.height")}
                onValueChange={(v) => setSize((s) => ({ ...s, height: v }))}
              />
            </div>
            {sizeError !== null && (
              <span className="new-project-validation" role="alert">
                {sizeError}
              </span>
            )}
          </div>
        )}

        <div className="new-project-row">
          <span>{t("new_project.frame_rate")}</span>
          <AppSelect
            value={`${fps.num}/${fps.den}`}
            onValueChange={(v) => {
              const [num, den] = v.split("/");
              setFps({ num: Number(num), den: Number(den) });
            }}
            disabled={busy}
            ariaLabel={t("new_project.frame_rate")}
            options={FPS_OPTIONS.map((f) => ({
              value: `${f.num}/${f.den}`,
              label: fpsLabel(f, t),
            }))}
          />
        </div>

        {submitError && (
          <p className="new-project-error">{submitError}</p>
        )}

        <footer className="new-project-actions">
          <Button size="lg" onClick={onCancel} disabled={busy}>
            {t("new_project.cancel")}
          </Button>
          <Button
            variant="default"
            size="lg"
            onClick={submit}
            disabled={!canCreate}
          >
            {busy ? t("new_project.creating") : t("new_project.create")}
          </Button>
        </footer>
    </AppDialog>
  );
}
