import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { AppDialog } from "../components/AppDialog";
import { AppInput } from "../components/AppInput";
import { AppSelect } from "../components/AppSelect";
import { AppCheckbox } from "../components/AppCheckbox";
import { refusalText } from "../errors/tryMutate";
import { cloneVoice, type CloneFacts, type Voice } from "../ipc";
import { VoiceSample } from "./VoiceSample";

const CONSENT_MAX_SECS = 15;

const primary = (locale: string) => locale.split("-")[0]!;

interface Props {
  facts: CloneFacts;
  onClose: () => void;
  onCloned: (voice: Voice) => void;
}

/// Makes a voice from a recording, on the account of the selected provider.
/// Nothing leaves the computer before the user confirms whose voice it is.
export function CloneVoiceDialog({ facts, onClose, onCloned }: Props) {
  const { t, i18n } = useTranslation();
  const needsConsent = facts.consent_statements.length > 0;
  const locales = needsConsent ? facts.consent_statements.map(([locale]) => locale) : facts.languages;
  const [name, setName] = useState("");
  const [language, setLanguage] = useState(
    locales.find((l) => primary(l) === primary(i18n.language)) ?? locales[0] ?? "",
  );
  const [sample, setSample] = useState<Blob | null>(null);
  const [consent, setConsent] = useState<Blob | null>(null);
  const [allowed, setAllowed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const languageOptions = useMemo(() => {
    const names = new Intl.DisplayNames([i18n.language], { type: "language" });
    return locales.map((l) => ({ value: l, label: names.of(l) ?? l }));
  }, [locales, i18n.language]);
  const statement = facts.consent_statements.find(([locale]) => locale === language)?.[1];
  const ready = name.trim() !== "" && sample !== null && (!needsConsent || consent !== null) && allowed && !busy;

  const submit = async () => {
    if (!ready || !sample) return;
    setError("");
    setBusy(true);
    try {
      const voice = await cloneVoice({
        name: name.trim(),
        ...(language ? { language: primary(language) } : {}),
        sample: new Uint8Array(await sample.arrayBuffer()),
        ...(needsConsent && consent ? { consent: new Uint8Array(await consent.arrayBuffer()) } : {}),
      });
      onCloned(voice);
    } catch (err) {
      setError(refusalText(err));
      setBusy(false);
    }
  };

  return (
    <AppDialog
      title={t("voice_clone.title")}
      onClose={busy ? undefined : onClose}
      dismissOnPointerOutside={false}
      panelClassName="new-project-panel"
    >
      <label className="new-project-row">
        <span>{t("voice_clone.name")}</span>
        <AppInput value={name} ariaLabel={t("voice_clone.name")} disabled={busy} onValueChange={setName} />
      </label>
      {locales.length > 0 && (
        <label className="new-project-row">
          <span>{t("voice_clone.language")}</span>
          <AppSelect
            value={language}
            onValueChange={(next) => {
              setLanguage(next);
              setConsent(null);
            }}
            disabled={busy}
            ariaLabel={t("voice_clone.language")}
            options={languageOptions}
          />
        </label>
      )}
      <VoiceSample
        label={t("voice_clone.sample")}
        maxSecs={facts.max_secs}
        value={sample}
        onChange={setSample}
        disabled={busy}
        allowFile
      />
      <p className="settings-toggle-hint">
        {t("voice_clone.sample_hint", { min: facts.min_secs, max: facts.max_secs })}
      </p>
      {statement && (
        <>
          <VoiceSample
            label={t("voice_clone.consent")}
            maxSecs={CONSENT_MAX_SECS}
            value={consent}
            onChange={setConsent}
            disabled={busy}
          />
          <p className="settings-toggle-hint">{t("voice_clone.consent_hint", { host: facts.host })}</p>
          <blockquote className="voice-consent" lang={language}>{statement}</blockquote>
        </>
      )}
      <label className="voice-allowed">
        <AppCheckbox checked={allowed} onCheckedChange={setAllowed} disabled={busy} ariaLabel={t("voice_clone.allowed")} />
        <span>{t("voice_clone.allowed")}</span>
      </label>
      <p className="settings-toggle-hint">{t("voice_clone.upload", { host: facts.host })}</p>
      {error && <p className="new-project-error" role="alert">{error}</p>}
      <footer className="new-project-actions">
        <Button size="lg" disabled={busy} onClick={onClose}>{t("voiceover.cancel")}</Button>
        <Button variant="default" size="lg" disabled={!ready} onClick={() => void submit()}>
          {busy ? t("voice_clone.running") : t("voice_clone.confirm")}
        </Button>
      </footer>
    </AppDialog>
  );
}
