import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TrashIcon } from "lucide-react";
import { open as openDialog } from "@/bridge/dialog";
import { AppIcon } from "@/components/AppIcon";
import { Button } from "@/components/ui/button";
import type { CreationState, LearnedFact, RefineInput, StyleView } from "../../shared/creation";
import { VIDEO_EXTENSIONS } from "../../shared/mediaExtensions";
import { AppInput } from "../components/AppInput";
import { AppSelect } from "../components/AppSelect";
import { AppSlider } from "../components/AppSlider";
import { AppSwitch } from "../components/AppSwitch";
import { creationLearning, creationLearningReset, creationStyleAdd, creationStyleDelete, creationStyleRename } from "../ipc";
import { useCreationStore } from "./creationStore";

const AUTOMATIC = "automatic";
const secondsOf = (us: number) => Math.round(us / 100_000) / 10;

export function StylePart({ state, disabled, onUse }: { state: CreationState; disabled: boolean; onUse: (change: RefineInput) => Promise<unknown> }) {
  const { t } = useTranslation();
  const { run } = useCreationStore();
  const now = state.options.style;
  const [chosen, setChosen] = useState(now?.id ?? AUTOMATIC);
  const [intensity, setIntensity] = useState(now?.intensity ?? 1);
  const [measuring, setMeasuring] = useState(false);
  useEffect(() => {
    setChosen(now?.id ?? AUTOMATIC);
    setIntensity(now?.intensity ?? 1);
  }, [now?.id, now?.intensity]);
  const style = state.styles.find((s) => s.id === chosen);
  const unchanged = style ? now?.id === style.id && now.intensity === intensity : !state.styled;

  const add = async () => {
    const file = await openDialog({ multiple: false, filters: [{ name: t("creation.files_filter"), extensions: [...VIDEO_EXTENSIONS] }] });
    if (typeof file !== "string") return;
    setMeasuring(true);
    try {
      if (await run(creationStyleAdd(file))) setChosen(useCreationStore.getState().state?.styles[0]?.id ?? AUTOMATIC);
    } finally {
      setMeasuring(false);
    }
  };

  return (
    <section className="creation-style" aria-labelledby="creation-style">
      <h3 id="creation-style">{t("creation.style.title")}</h3>
      {state.styles.length > 0 && (
        <AppSelect ariaLabel={t("creation.style.title")} value={style?.id ?? AUTOMATIC} onValueChange={setChosen} disabled={disabled}
          options={[{ value: AUTOMATIC, label: t("creation.style.automatic") }, ...state.styles.map((s) => ({ value: s.id, label: s.name }))]} />
      )}
      {style && (
        <>
          <StyleName key={style.id} style={style} />
          <p className="creation-note">{t("creation.style.facts", { shots: style.shots, shot: secondsOf(style.shot_us), opening: secondsOf(style.opening_us) })}</p>
          <div className="creation-strength">
            <span>{t("creation.style.intensity")}</span>
            <AppSlider ariaLabel={t("creation.style.intensity")} value={Math.round(intensity * 100)} min={0} max={100} step={5} disabled={disabled} onValueChange={(v) => setIntensity(v / 100)} />
            <span>{t("creation.style.percent", { value: Math.round(intensity * 100) })}</span>
          </div>
        </>
      )}
      {!unchanged && (
        <Button size="sm" disabled={disabled} onClick={() => void onUse({ kind: "style", id: style?.id ?? null, intensity })}>{t(style ? "creation.style.use" : "creation.style.use_automatic")}</Button>
      )}
      <Button size="sm" variant="ghost" disabled={measuring} onClick={() => void add()}>{t(measuring ? "creation.style.measuring" : "creation.style.add")}</Button>
      <p className="creation-note">{t("creation.style.hint")}</p>
    </section>
  );
}

function StyleName({ style }: { style: StyleView }) {
  const { t } = useTranslation();
  const { run } = useCreationStore();
  const [name, setName] = useState(style.name);
  const finish = () => {
    if (name.trim() && name.trim() !== style.name) void run(creationStyleRename(style.id, name.trim()));
    else setName(style.name);
  };
  return (
    <div className="creation-strength">
      <AppInput value={name} ariaLabel={t("creation.style.name")} maxLength={80} onValueChange={setName} onBlur={finish} onKeyDown={(e) => { if (e.key === "Enter") finish(); }} />
      <Button variant="ghost" size="sm" aria-label={t("creation.style.delete")} title={t("creation.style.delete")} onClick={() => void run(creationStyleDelete(style.id))}>
        <AppIcon icon={TrashIcon} size="body" aria-hidden />
      </Button>
    </div>
  );
}

export function LearnedPart({ learning: { on, changes, facts } }: Pick<CreationState, "learning">) {
  const { t } = useTranslation();
  const { run } = useCreationStore();
  const what = ({ topic, more }: LearnedFact) => {
    const [name, ...shape] = topic.split(":");
    return t(`creation.learned.${name}_${more ? "more" : "less"}`, { shape: shape.join(":") });
  };
  const why = ({ times, earlier }: LearnedFact) => [times > 0 && t("creation.learned.times", { count: times }), earlier && t("creation.learned.earlier")].filter(Boolean).join(" ");
  return (
    <section aria-labelledby="creation-learned">
      <h3 id="creation-learned">{t("creation.learned.title")}</h3>
      <label className="creation-row">
        <AppSwitch checked={on} ariaLabel={t("creation.learned.on")} onCheckedChange={(next) => void run(creationLearning(next))} />
        <span>{t("creation.learned.on")}</span>
      </label>
      {facts.length === 0 ? (
        <p className="creation-note">{t(on ? "creation.learned.nothing" : "creation.learned.off")}</p>
      ) : (
        <ul className="creation-notes">
          {facts.map((f) => (
            <li key={`${f.type}${f.topic}`}>{t("creation.learned.line", { type: t(f.type ? `creation.type.${f.type}` : "creation.learned.all_types"), what: what(f), why: why(f) })}</li>
          ))}
        </ul>
      )}
      {changes > 0 && <Button size="sm" variant="ghost" onClick={() => void run(creationLearningReset())}>{t("creation.learned.reset")}</Button>}
    </section>
  );
}
