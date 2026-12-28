import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ANTHROPIC_MODELS, PROVIDER_IDS, type AssistantSettings, type AssistantState, type ProviderId } from "../../shared/assistant";
import { AppDialog } from "../components/AppDialog";
import { AppInput } from "../components/AppInput";
import { AppNumberField } from "../components/AppNumberField";
import { AppSelect } from "../components/AppSelect";
import { AppSwitch } from "../components/AppSwitch";
import { Button } from "../components/ui/button";
import { assistantConfigure, assistantPictures, assistantSaveKey } from "../ipc";

const DOLLARS: Intl.NumberFormatOptions = { minimumFractionDigits: 2, maximumFractionDigits: 4, useGrouping: false };

export function AssistantSettingsDialog({ state, onSaved, onClose }: {
  state: AssistantState;
  onSaved: (state: AssistantState) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<AssistantSettings>(state.settings);
  const [key, setKey] = useState("");
  const [hasKey, setHasKey] = useState(state.has_key);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<AssistantSettings>) => setDraft((d) => ({ ...d, ...p }));
  const { provider } = draft;
  const anthropic = provider === "anthropic";
  const local = provider === "local";
  const to = provider === state.settings.provider && draft.url === state.settings.url ? state.destination : null;

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    attempt(async () => {
      if (key.trim()) await assistantSaveKey(provider, key.trim());
      onSaved(await assistantConfigure(draft));
      onClose();
    });
  const allowPictures = (allow: boolean) =>
    attempt(async () => {
      if (to) onSaved(await assistantPictures(to.host, allow));
    });
  const removeKey = () =>
    attempt(async () => {
      const next = await assistantSaveKey(provider, "");
      setHasKey(next.has_key);
      onSaved(next);
    });

  return (
    <AppDialog title={t("assistant.settings")} onClose={onClose} dismissOnPointerOutside={!key} panelClassName="agent-connect-dialog assistant-settings">
      <form
        className="assistant-settings-body"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label={t("assistant.provider")}>
          <AppSelect
            value={provider}
            ariaLabel={t("assistant.provider")}
            options={PROVIDER_IDS.map((id) => ({ value: id, label: t(`assistant.provider_${id}`) }))}
            onValueChange={(value) => {
              setKey("");
              patch({ provider: value as ProviderId, model: value === "anthropic" ? ANTHROPIC_MODELS[0].id : value === "local" ? "local" : "", input_price: null, output_price: null });
            }}
          />
        </Field>
        {provider === "custom" && (
          <Field label={t("assistant.url")}>
            <AppInput value={draft.url} ariaLabel={t("assistant.url")} placeholder="https://example.com/v1" spellCheck={false} onValueChange={(url) => patch({ url })} />
          </Field>
        )}
        <Field label={t("assistant.model")}>
          {local ? (
            <span>{state.local_model ?? t("assistant.local_missing")}</span>
          ) : anthropic ? (
            <AppSelect
              value={draft.model}
              ariaLabel={t("assistant.model")}
              options={ANTHROPIC_MODELS.map((m) => ({ value: m.id, label: m.name, detail: `$${m.input} / $${m.output}` }))}
              onValueChange={(model) => patch({ model })}
            />
          ) : (
            <AppInput value={draft.model} ariaLabel={t("assistant.model")} spellCheck={false} onValueChange={(model) => patch({ model })} />
          )}
        </Field>
        {local && <p>{t("assistant.local_hint")}</p>}
        {provider !== "ollama" && !local && (
          <Field label={t("assistant.key")}>
            <AppInput
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              ariaLabel={t("assistant.key")}
              placeholder={t(hasKey[provider] ? "assistant.key_saved" : provider === "custom" ? "assistant.key_optional" : "assistant.key_missing")}
              onValueChange={setKey}
            />
            {hasKey[provider] && <Button variant="outline" size="sm" type="button" disabled={busy} onClick={() => void removeKey()}>{t("assistant.key_remove")}</Button>}
          </Field>
        )}
        {state.pictures && to && (
          <>
            <Field label={t("assistant.pictures")}>
              <AppSwitch checked={state.pictures === "allowed"} disabled={busy} ariaLabel={t("assistant.pictures")} onCheckedChange={(allow) => void allowPictures(allow)} />
            </Field>
            <p>{t(to.local ? "assistant.pictures_body_local" : "assistant.pictures_body", { host: to.host })}</p>
          </>
        )}
        {!anthropic && provider !== "ollama" && !local && (
          <>
            <Dollars label={t("assistant.input_price")} value={draft.input_price} onChange={(input_price) => patch({ input_price })} />
            <Dollars label={t("assistant.output_price")} value={draft.output_price} onChange={(output_price) => patch({ output_price })} />
          </>
        )}
        {!local && <Dollars label={t("assistant.message_limit")} value={draft.message_limit_usd} min={0.01} max={100} onChange={(v) => v !== null && patch({ message_limit_usd: v })} />}
        {(!local || state.videos) && <Dollars label={t("assistant.month_limit")} value={draft.month_limit_usd} min={0.01} onChange={(v) => v !== null && patch({ month_limit_usd: v })} />}
        {!local && <p>{t("assistant.limits_hint")}</p>}
        {error && <p role="alert" className="assistant-notice is-error">{error}</p>}
        <div className="assistant-settings-actions">
          <Button variant="default" size="lg" type="submit" disabled={busy}>{t("assistant.save")}</Button>
        </div>
      </form>
    </AppDialog>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="assistant-field" role="group" aria-labelledby={id}>
      <span id={id}>{label}</span>
      <div>{children}</div>
    </div>
  );
}

function Dollars({ label, value, min = 0, max = 10_000, onChange }: { label: string; value: number | null; min?: number; max?: number; onChange: (value: number | null) => void }) {
  return (
    <Field label={label}>
      <AppNumberField value={value} min={min} max={max} step={0.5} format={DOLLARS} ariaLabel={label} rangeHint onValueChange={onChange} onClear={() => onChange(null)} />
    </Field>
  );
}
