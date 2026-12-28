import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AI_PROFILES, LAYER_FAMILY, type AiOverview, type AiProfile } from "../../shared/ai";
import { MODEL_EVENTS, type ModelsView, type ModelView } from "../../shared/inference-models";
import { listen } from "@/bridge/events";
import { Button } from "@/components/ui/button";
import { AppSelect } from "../components/AppSelect";
import { aiOverview, aiSetProfile, modelsCancel, modelsClearDownloads, modelsList, modelsUse } from "../ipc";
import { modelSize } from "./ModelSection";
import { requestSettings } from "./settingsRequest";

const STEPS = [
  { family: "search", model: "footage-search" },
  { family: "speech", model: "whisper-large-v3-turbo" },
  { family: "vlm", model: "qwen3-vl-4b" },
] as const;

export function FootageAiSection({ onError }: { onError(msg: string): void }) {
  const { t } = useTranslation();
  const [overview, setOverview] = useState<AiOverview | null>(null);
  const [view, setView] = useState<ModelsView | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [nextOverview, nextView] = await Promise.all([aiOverview(), modelsList()]);
    setOverview(nextOverview);
    setView(nextView);
  }, []);
  const run = useCallback((work: () => Promise<unknown>) => void work().then(refresh).catch((e) => onError(String(e))), [refresh, onError]);

  useEffect(() => {
    run(async () => {});
    const stop = listen(MODEL_EVENTS.changed, () => run(async () => {}));
    return () => void stop.then((off) => off());
  }, [run]);

  if (!overview || !view) return <section className="settings-section"><p className="settings-status">…</p></section>;
  const { computer, recommended } = overview;
  const start = (ids: string[]) => run(() => Promise.all(ids.map((id) => modelsUse({ id }))));

  const row = ({ family, model }: (typeof STEPS)[number]) => {
    const shown: ModelView | undefined = view.models.find((m) => m.id === view.active[family]) ?? view.models.find((m) => m.id === model);
    if (!shown) return null;
    const operation = view.operations.find((o) => o.family === family);
    const working = operation && operation.phase !== "error";
    const layers = overview.layers.filter((l) => LAYER_FAMILY[l.layer] === family);
    const off = shown.active ? layers.find((l) => l.off)?.off : "not_selected";
    const done = Math.max(...layers.map((l) => l.files));
    const seconds = layers.reduce((n, l) => n + (l.average_ms ?? 0), 0) / 1000;
    const state = working
      ? `${t(`models.${operation.phase}`)}${operation.progress === undefined ? "" : ` ${Math.floor(operation.progress * 100)}%`}`
      : off ? t(`footage_ai.off_${off}`) : t("footage_ai.on");
    return (
      <div key={family} className="settings-model-card" data-testid={`footage-ai-${family}`}>
        <div className="settings-model-card-header">
          <strong>{t(`footage_ai.${family}`)}</strong>
          <span className={off ? "settings-badge" : "settings-badge settings-badge-on"} role="status">{state}</span>
        </div>
        <p className="settings-toggle-hint">{t(`footage_ai.${family}_hint`)}</p>
        <p className="settings-model-state">
          {[
            shown.name,
            ...(shown.memoryMiB ? [t("footage_ai.memory", { size: modelSize(shown.memoryMiB * 1024 ** 2) })] : []),
            ...(shown.missingBytes > 0 ? [t("footage_ai.download", { size: modelSize(shown.missingBytes) })] : []),
            ...(done > 0 ? [t("footage_ai.speed", { count: done, seconds: seconds.toFixed(1) })] : []),
          ].join(" · ")}
        </p>
        {operation?.error && <p role="alert" className="settings-test-err">{operation.error}</p>}
        {removing === shown.id ? (
          <div className="settings-model-confirm" role="alert">
            <p>{t("footage_ai.remove_hint")}</p>
            <div className="settings-model-actions">
              <Button size="sm" onClick={() => { setRemoving(null); run(() => modelsClearDownloads(shown.id)); }}>{t("footage_ai.remove")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>{t("models.cancel")}</Button>
            </div>
          </div>
        ) : (
          <div className="settings-model-actions">
            {working && <Button size="sm" variant="outline" onClick={() => run(() => modelsCancel(operation.id))}>{t("models.cancel")}</Button>}
            {!working && !shown.active && shown.supported && (
              <Button size="sm" onClick={() => start([shown.id])}>{t(shown.missingBytes > 0 ? "footage_ai.get" : "footage_ai.use")}</Button>
            )}
            {family !== "search" && <Button size="sm" variant="outline" onClick={() => requestSettings(family)}>{t("footage_ai.other")}</Button>}
            {!working && !shown.custom && (shown.downloadedBytes ?? 0) > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setRemoving(shown.id)}>{t("footage_ai.remove")}</Button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="settings-section settings-model-section">
      <p className="settings-blurb">{t("footage_ai.blurb")}</p>
      <div className="settings-model-selector">
        <span className="settings-slider-label">{t("footage_ai.profile")}</span>
        <AppSelect
          value={overview.profile}
          ariaLabel={t("footage_ai.profile")}
          options={AI_PROFILES.map((value) => ({ value, label: t(`footage_ai.profile_${value}`) }))}
          onValueChange={(value) => void aiSetProfile(value as AiProfile).then(setOverview, (e) => onError(String(e)))}
        />
      </div>
      <p className="settings-toggle-hint">{t(`footage_ai.profile_${overview.profile}_hint`)}</p>
      <p className="settings-toggle-hint">
        {t("footage_ai.computer", { chip: computer.chip, memory: computer.memory_gib })}
        {computer.free_disk_gib !== null && ` · ${t("footage_ai.disk", { free: computer.free_disk_gib })}`}
      </p>
      {recommended.ids.length > 1 && !view.operations.some((o) => o.phase !== "error") && (
        <Button onClick={() => start(recommended.ids)}>
          {recommended.bytes > 0 ? t("footage_ai.get_all", { size: modelSize(recommended.bytes) }) : t("footage_ai.use_all")}
        </Button>
      )}
      {STEPS.map(row)}
    </section>
  );
}
