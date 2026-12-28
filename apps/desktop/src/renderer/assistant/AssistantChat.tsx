import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpIcon, CircleCheckIcon, ListChecksIcon, MusicIcon, SettingsIcon, SparklesIcon, SquareIcon, SquarePenIcon, Undo2Icon } from "lucide-react";
import {
  ASSISTANT_CHANGED_EVENT,
  ASSISTANT_DRAFT_EVENT,
  ASSISTANT_MODES,
  type AssistantMode,
  type AssistantState,
  type ChatItem,
  type ReviewIssue,
  type StoryView,
} from "../../shared/assistant";
import { listen } from "@/bridge/events";
import { AppIcon } from "@/components/AppIcon";
import { Button } from "@/components/ui/button";
import { useAgentActivity } from "../agent/activityStore";
import { AppSelect } from "../components/AppSelect";
import { AppSwitch } from "../components/AppSwitch";
import { seekToClamped } from "../state/navigation";
import { formatMediaDuration } from "../frames";
import {
  assistantConsent,
  assistantPictures,
  assistantDecide,
  assistantNewChat,
  assistantReview,
  assistantSend,
  assistantState,
  assistantStop,
  projectRestoreCheckpoint,
} from "../ipc";
import { Still } from "../library/LibraryPanel";
import { useProjectSummary } from "../state/projectStore";
import { layerIdsOf, useSelectionStore } from "../state/selectionStore";
import { requestSettings } from "../settings/settingsRequest";
import { AssistantSettingsDialog } from "./AssistantSettingsDialog";
import { useComposer } from "./composerStore";
import "./assistant.css";

const SUGGESTIONS = ["try_reel", "try_ideas", "try_opening"] as const;
const NEAR_END_PX = 40;
const dollars = (n: number) => `$${n.toFixed(n > 0 && n < 0.995 ? 3 : 2)}`;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" ? JSON.stringify(e) : String(e));

export function AssistantChat() {
  const { t } = useTranslation();
  const projectId = useProjectSummary()?.project_id ?? null;
  const { text, mode, allowProtected } = useComposer();
  const [state, setState] = useState<AssistantState | null>(null);
  const [draft, setDraft] = useState("");
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const atEnd = useRef(true);

  useEffect(() => {
    let live = true;
    setDraft("");
    assistantState().then((s) => live && setState(s), (e) => live && setError(messageOf(e)));
    const stops = [
      listen<AssistantState>(ASSISTANT_CHANGED_EVENT, ({ payload }) => {
        if (!live) return;
        setState(payload);
        setDraft("");
      }),
      listen<{ project_id: string | null; text: string }>(ASSISTANT_DRAFT_EVENT, ({ payload }) => {
        if (live && payload.project_id === projectId) setDraft(payload.text);
      }),
    ];
    return () => {
      live = false;
      for (const stop of stops) void stop.then((off) => off());
    };
  }, [projectId]);

  useLayoutEffect(() => {
    const el = list.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [state, draft]);

  const run = useCallback(async (work: () => Promise<AssistantState>) => {
    setError(null);
    try {
      setState(await work());
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    }
  }, []);

  if (!state) return <div className="assistant">{error && <p role="alert" className="assistant-notice">{error}</p>}</div>;

  const { busy, problem, destination, items, pictures } = state;
  const ready = !busy && !problem && projectId !== null && text.trim().length > 0;
  const send = () => {
    if (!ready) return;
    atEnd.current = true;
    const selection = [...layerIdsOf(useSelectionStore.getState().selection)].slice(0, 200);
    void run(() => assistantSend({ text: text.trim(), mode, allow_protected: allowProtected, selection })).then(
      (sent) => sent && useComposer.setState({ text: "" }),
    );
  };

  return (
    <div className="assistant">
      <div
        className="assistant-messages"
        ref={list}
        role="log"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < NEAR_END_PX;
        }}
      >
        {items.length === 0 && !problem && (
          <div className="assistant-intro">
            <AppIcon icon={SparklesIcon} size="heading" aria-hidden />
            <h3>{t("assistant.intro_title")}</h3>
            <p>{t("assistant.intro_body")}</p>
            {SUGGESTIONS.map((key) => (
              <button key={key} type="button" className="assistant-suggestion" onClick={() => useComposer.setState({ text: t(`assistant.${key}`) })}>
                {t(`assistant.${key}`)}
              </button>
            ))}
          </div>
        )}
        {items.map((item) => (
          <Item key={item.id} item={item} busy={busy} onDecide={(action) => void run(() => assistantDecide(item.id, action))} onError={setError} onMake={(story) => {
            useComposer.setState((s) => ({
              text: t("assistant.story_request", { title: story.title, seconds: Math.round(story.length_s), idea: story.idea, hook: story.hook }),
              mode: s.mode === "ask" ? "edit" : s.mode,
            }));
            input.current?.focus();
          }} />
        ))}
        {busy && draft && <p className="assistant-reply">{draft}</p>}
        {busy && (!draft || state.step) && (
          <p className="assistant-step" role="status">
            {t(`assistant.step_${state.step ?? "thinking"}`, { defaultValue: t("assistant.step_thinking") })}
          </p>
        )}
        {problem && (
          <div className="assistant-card assistant-setup">
            {problem === "needs_consent" && destination ? (
              <>
                <h3>{t("assistant.consent_title", { host: destination.host })}</h3>
                <p>{t("assistant.consent_body")}</p>
                <Button variant="default" onClick={() => void run(() => assistantConsent(destination.host))}>
                  {t("assistant.consent_allow", { host: destination.host })}
                </Button>
              </>
            ) : (
              <>
                <h3>{t("assistant.setup_title")}</h3>
                <p>{t(`assistant.problem_${problem}`)}</p>
                <Button variant="default" onClick={() => (problem === "no_local_model" ? requestSettings("footage") : setSettings(true))}>{t("assistant.open_settings")}</Button>
                {problem === "no_key" && state.local_model && <p>{t("assistant.local_offer", { model: state.local_model })}</p>}
              </>
            )}
          </div>
        )}
        {pictures === "ask" && destination && !busy && (
          <section className="assistant-card assistant-setup" aria-label={t("assistant.pictures_title")}>
            <h3>{t("assistant.pictures_title")}</h3>
            <p>{t(destination.local ? "assistant.pictures_body_local" : "assistant.pictures_body", { host: destination.host })}</p>
            <div className="assistant-plan-actions">
              <Button variant="default" onClick={() => void run(() => assistantPictures(destination.host, true))}>{t("assistant.pictures_allow")}</Button>
              <Button variant="outline" onClick={() => void run(() => assistantPictures(destination.host, false))}>{t("assistant.pictures_decline")}</Button>
            </div>
          </section>
        )}
        {error && <p role="alert" className="assistant-notice is-error">{error}</p>}
      </div>

      <form
        className="assistant-composer"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          ref={input}
          rows={3}
          value={text}
          maxLength={8000}
          placeholder={t(projectId ? "assistant.input" : "assistant.no_project")}
          aria-label={t("assistant.input")}
          disabled={projectId === null}
          onChange={(e) => useComposer.setState({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        <div className="assistant-composer-row">
          <AppSelect
            value={mode}
            onValueChange={(value) => useComposer.setState({ mode: value as AssistantMode })}
            options={ASSISTANT_MODES.map((m) => ({ value: m, label: t(`assistant.mode_${m}`), detail: t(`assistant.mode_${m}_hint`) }))}
            ariaLabel={t("assistant.mode")}
            className="assistant-mode"
          />
          {(mode === "edit" || mode === "autopilot") && (
            <label className="assistant-protected" title={t("assistant.allow_protected_hint")}>
              <AppSwitch
                checked={allowProtected}
                onCheckedChange={(value) => useComposer.setState({ allowProtected: value })}
                ariaLabel={t("assistant.allow_protected")}
              />
              {t("assistant.allow_protected")}
            </label>
          )}
          {busy ? (
            <button type="button" className="assistant-send" aria-label={t("assistant.stop")} title={t("assistant.stop")} onClick={() => void run(assistantStop)}>
              <AppIcon icon={SquareIcon} size="body" aria-hidden />
            </button>
          ) : (
            <button type="submit" className="assistant-send" aria-label={t("assistant.send")} title={t("assistant.send")} disabled={!ready}>
              <AppIcon icon={ArrowUpIcon} size="title" aria-hidden />
            </button>
          )}
        </div>
      </form>
      <footer className="assistant-footer">
        <small>
          {destination?.local && !state.videos
            ? t("assistant.spent_local")
            : t("assistant.spent", { chat: dollars(state.spent_chat_usd), month: dollars(state.spent_month_usd), limit: dollars(state.settings.month_limit_usd) })}
        </small>
        <button type="button" aria-label={t("assistant.check")} title={t("assistant.check_hint")} disabled={busy || projectId === null} onClick={() => { atEnd.current = true; void run(assistantReview); }}>
          <AppIcon icon={ListChecksIcon} size="body" aria-hidden />
        </button>
        <button type="button" aria-label={t("assistant.new_chat")} title={t("assistant.new_chat")} disabled={busy || items.length === 0} onClick={() => void run(assistantNewChat)}>
          <AppIcon icon={SquarePenIcon} size="body" aria-hidden />
        </button>
        <button type="button" aria-label={t("assistant.settings")} title={t("assistant.settings")} disabled={busy} onClick={() => setSettings(true)}>
          <AppIcon icon={SettingsIcon} size="body" aria-hidden />
        </button>
      </footer>
      {settings && <AssistantSettingsDialog state={state} onSaved={setState} onClose={() => setSettings(false)} />}
    </div>
  );
}

function byFault(issues: readonly ReviewIssue[], nameOf: (issue: ReviewIssue) => string): Map<string, ReviewIssue[]> {
  const groups = new Map<string, ReviewIssue[]>();
  for (const issue of issues) groups.set(nameOf(issue), [...(groups.get(nameOf(issue)) ?? []), issue]);
  return groups;
}

function Item({ item, busy, onDecide, onError, onMake }: {
  item: ChatItem;
  busy: boolean;
  onDecide: (action: "apply" | "decline") => void;
  onError: (message: string) => void;
  onMake: (story: StoryView) => void;
}) {
  const { t } = useTranslation();
  const canRestore = useAgentActivity((s) => item.kind === "edit" && (s.snapshot?.checkpoints.some((c) => c.id === item.checkpoint_id) ?? false));
  const locked = useAgentActivity((s) => s.snapshot?.lock_reason != null);
  switch (item.kind) {
    case "user":
      return <p className="assistant-user" aria-label={t("assistant.you")}>{item.text}</p>;
    case "assistant":
      return <p className="assistant-reply">{item.text}</p>;
    case "notice":
      return <p className={`assistant-notice${item.code === "failed" ? " is-error" : ""}`}>{t(`assistant.notice_${item.code}`, { detail: item.detail })}</p>;
    case "edit": {
      const parts = (["added", "changed", "removed"] as const).filter((k) => item.changes[k] > 0).map((k) => t(`assistant.edit_${k}`, { count: item.changes[k] }));
      return (
        <div className="assistant-edit">
          <span>
            <strong>{item.title}</strong>
            <small>{parts.length ? parts.join(" · ") : t("assistant.edit_none")}</small>
          </span>
          {canRestore && (
            <button type="button" title={t("assistant.restore_hint")} disabled={busy || locked} onClick={() => void projectRestoreCheckpoint(item.checkpoint_id).catch((e) => onError(messageOf(e)))}>
              <AppIcon icon={Undo2Icon} size="body" aria-hidden />
              {t("assistant.restore")}
            </button>
          )}
        </div>
      );
    }
    case "stories":
      return (
        <section className="assistant-stories" aria-label={t("assistant.stories_label")}>
          {item.stories.map((story, i) => (
            <article key={i} className="assistant-card">
              <div className="assistant-story-stills">
                {story.stills.map((still, j) => <span key={j}><Still moment={still} /></span>)}
              </div>
              <h3>{story.title}</h3>
              <p>{story.idea}</p>
              <p className="assistant-story-hook">{story.hook}</p>
              <div className="assistant-plan-actions">
                <Button variant="outline" disabled={busy} onClick={() => onMake(story)}>{t("assistant.story_make")}</Button>
                <small>{t("assistant.story_length", { length: formatMediaDuration(story.length_s * 1e6) })}</small>
              </div>
            </article>
          ))}
        </section>
      );
    case "looked":
      return <p className="assistant-notice">{t("assistant.looked", { count: item.count, host: item.host })}</p>;
    case "watched":
      return <p className="assistant-notice">{t("assistant.watched", { length: formatMediaDuration(item.seconds * 1e6), host: item.host })}</p>;
    case "review":
      return (
        <section className="assistant-card" aria-label={t("assistant.review_label")}>
          {item.issues.length === 0 ? (
            <p className="assistant-review-good"><AppIcon icon={CircleCheckIcon} size="body" aria-hidden />{t("assistant.review_good")}</p>
          ) : (
            <>
              <h3>{t("assistant.review_title")}</h3>
              <ul className="assistant-review">
                {[...byFault(item.issues, (issue) => t(`assistant.review_${issue.code}`, { value: issue.value }))].map(([fault, issues]) => (
                  <li key={fault}>
                    <span>{fault}</span>
                    <span className="assistant-review-times">
                      {issues.map((issue, i) => (
                        <button key={i} type="button" aria-label={t("assistant.review_go", { time: formatMediaDuration(issue.at_us) })} onClick={() => seekToClamped(issue.at_us)}>
                          {formatMediaDuration(issue.at_us)}
                        </button>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      );
    case "plan": {
      const shots = item.scenes.reduce((n, s) => n + s.shots.length, 0);
      return (
        <section className="assistant-card assistant-plan" aria-label={t("assistant.plan_label")}>
          <h3>{item.title}</h3>
          <small>{t("assistant.plan_summary", { count: shots, duration: formatMediaDuration(item.duration_us) })}</small>
          <p>{item.concept}</p>
          {item.music && (
            <p className="assistant-plan-music">
              <AppIcon icon={MusicIcon} size="body" aria-hidden />
              {t(item.music.on_beat ? "assistant.plan_music_beat" : "assistant.plan_music", { name: item.music.label })}
            </p>
          )}
          {item.scenes.map((scene, i) => (
            <div key={i} className="assistant-scene">
              <h4>{scene.purpose}</h4>
              <ul>
                {scene.shots.map((shot, j) => (
                  <li key={j}>
                    <span className="assistant-still">
                      <Still moment={{ media_id: shot.media_id, src_keyframe_us: shot.src_start_us + Math.round(shot.duration_us / 2) }} />
                    </span>
                    <span>
                      <small title={shot.label}>{(shot.duration_us / 1e6).toFixed(1)} s · {shot.label}</small>
                      {shot.text && <strong>“{shot.text}”</strong>}
                      <span>{shot.why}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="assistant-plan-actions">
            {item.state === "proposed" ? (
              <>
                <Button variant="default" disabled={busy} onClick={() => onDecide("apply")}>{t("assistant.plan_apply")}</Button>
                <Button variant="outline" disabled={busy} onClick={() => onDecide("decline")}>{t("assistant.plan_decline")}</Button>
              </>
            ) : (
              <small>{t(`assistant.plan_${item.state}`)}</small>
            )}
          </div>
        </section>
      );
    }
  }
}
