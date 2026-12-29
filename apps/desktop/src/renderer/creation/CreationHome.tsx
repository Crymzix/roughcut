import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ClapperboardIcon } from "lucide-react";
import { open as openDialog } from "@/bridge/dialog";
import { listen } from "@/bridge/events";
import { AppIcon } from "@/components/AppIcon";
import { ProgressRing } from "@/components/ProgressRing";
import { Button } from "@/components/ui/button";
import { CREATION_DROP_EVENT } from "../../shared/creation";
import { creationCancel, creationResume, creationStart } from "../ipc";
import { MEDIA_EXTENSIONS } from "../../shared/mediaExtensions";
import { GeminiSetup } from "./GeminiSetup";
import { errorText, followCreation, useCreationStore } from "./creationStore";

export function CreationHome({ disabled, onOpen }: { disabled: boolean; onOpen: (dir: string) => unknown }) {
  const { t } = useTranslation();
  const { state, error, run } = useCreationStore();
  const [over, setOver] = useState(false);
  const [starting, setStarting] = useState(false);
  const busy = disabled || starting || state?.job?.state === "running";

  useEffect(followCreation, []);
  const start = useCallback(
    async (paths: string[]) => {
      setStarting(true);
      await run(creationStart(paths));
      setStarting(false);
    },
    [run],
  );
  useEffect(() => {
    let live = true;
    let stop: (() => void) | null = null;
    void listen<string[]>(CREATION_DROP_EVENT, (e) => {
      setOver(false);
      if (!busy) void start(e.payload);
    }).then((u) => {
      if (live) stop = u;
      else u();
    });
    return () => {
      live = false;
      stop?.();
    };
  }, [busy, start]);

  const pick = async (directory: boolean) => {
    const picked = await openDialog({
      multiple: true,
      directory,
      ...(directory ? {} : { filters: [{ name: t("creation.files_filter"), extensions: [...MEDIA_EXTENSIONS] }] }),
    });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    if (paths.length) void start(paths);
  };

  return (
    <section className="creation-home" aria-label={t("creation.drop_title")}>
      <GeminiSetup />
      <div
        className="creation-drop"
        data-over={over || undefined}
        onDragEnter={() => setOver(true)}
        onDragOver={() => setOver(true)}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
      >
        {starting || state?.job?.state === "running" ? (
          <>
            <ProgressRing label={t("creation.stage.importing")} percent={undefined} />
            <h2>{t("creation.stage.importing")}</h2>
          </>
        ) : (
          <>
            <AppIcon icon={ClapperboardIcon} size="display" strokeWidth={1.25} aria-hidden />
            <h2>{t("creation.drop_title")}</h2>
            <p>{t("creation.drop_text")}</p>
            <div className="creation-row">
              <Button variant="default" disabled={busy} onClick={() => void pick(false)}>{t("creation.choose_files")}</Button>
              <Button disabled={busy} onClick={() => void pick(true)}>{t("creation.choose_folder")}</Button>
            </div>
          </>
        )}
      </div>
      {error && <p className="startup-error" role="alert">{errorText(t, error)}</p>}
      {state?.unfinished.map((job) => (
        <div key={job.id} className="creation-unfinished">
          <span>
            {t("creation.unfinished", { name: job.dir?.split(/[\\/]/).at(-1) ?? t("creation.new_video") })}
            {job.error && <small>{errorText(t, job.error)}</small>}
          </span>
          <Button disabled={busy} onClick={() => (job.dir ? void onOpen(job.dir) : void run(creationResume(job.id)))}>{t("creation.continue")}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => void run(creationCancel(job.id))}>{t("creation.discard")}</Button>
        </div>
      ))}
    </section>
  );
}
