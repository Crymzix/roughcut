import { useMemo, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { FilmIcon, FolderXIcon, SearchIcon, XIcon } from "lucide-react";

import { convertFileSrc } from "@/bridge/ipc";
import { AppIcon } from "@/components/AppIcon";
import type { RecentEntry, RecentSummary } from "../ipc";
import { canvasRatioLabel } from "./canvasPresets";

interface Props {
  /// Null while the list loads.
  recents: RecentEntry[] | null;
  summaries: ReadonlyMap<string, RecentSummary>;
  disabled: boolean;
  onOpen: (entry: RecentEntry) => void;
  onRemove: (entry: RecentEntry) => void;
}

export function ProjectGrid({ recents, summaries, disabled, onOpen, onRemove }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (recents ?? []).filter((r) => r.name.toLowerCase().includes(needle));
  }, [recents, query]);

  return (
    <section className="startup-recent" aria-labelledby="startup-recent-heading">
      <div className="startup-recent-header">
        <h2 id="startup-recent-heading" className="startup-section-heading">
          {t("startup.recent_heading")}
        </h2>
        {recents !== null && recents.length > 0 && (
          <label className="startup-recent-search">
            <AppIcon icon={SearchIcon} size="body" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("startup.recent_search")}
              aria-label={t("startup.recent_search")}
            />
          </label>
        )}
      </div>
      {recents === null ? (
        <p className="startup-recent-empty">{t("startup.recent_loading")}</p>
      ) : recents.length === 0 ? (
        <div className="startup-recent-empty is-first-run">
          <AppIcon icon={FilmIcon} size="display" strokeWidth={1.25} aria-hidden />
          <p>{t("startup.recent_empty")}</p>
          <p className="startup-recent-empty-hint">{t("startup.recent_empty_hint")}</p>
        </div>
      ) : shown.length === 0 ? (
        <p className="startup-recent-empty">{t("startup.recent_no_match", { query: query.trim() })}</p>
      ) : (
        <ul className="startup-recent-list">
          {shown.map((entry) => {
            const summary = summaries.get(entry.path);
            return (
              <li key={entry.path}>
                <button
                  type="button"
                  className="startup-recent-item"
                  onClick={() => onOpen(entry)}
                  disabled={disabled}
                  title={entry.path}
                >
                  <span className="startup-recent-poster" aria-hidden="true">
                    {summary?.poster ? (
                      <img src={convertFileSrc(summary.poster)} alt="" draggable={false} />
                    ) : (
                      <AppIcon
                        icon={summary?.available === false ? FolderXIcon : FilmIcon}
                        size="display"
                        strokeWidth={1.25}
                      />
                    )}
                    {summary?.width && summary.height ? (
                      <span className="startup-recent-ratio">
                        {canvasRatioLabel(summary.width, summary.height)}
                      </span>
                    ) : null}
                  </span>
                  <span className="startup-recent-name">{entry.name}</span>
                  <span className="startup-recent-meta">{metaLine(entry, summary, t)}</span>
                </button>
                <button
                  type="button"
                  className="startup-recent-remove"
                  onClick={() => onRemove(entry)}
                  title={t("startup.recent_remove_hint")}
                  aria-label={t("startup.recent_remove_hint")}
                >
                  <AppIcon icon={XIcon} size="body" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function metaLine(entry: RecentEntry, summary: RecentSummary | undefined, t: TFunction): string {
  if (summary?.available === false) return t("startup.recent_missing");
  const opened = formatLastOpened(entry.last_opened, t);
  return summary ? `${t("startup.recent_clips", { count: summary.clips })} · ${opened}` : opened;
}

function formatLastOpened(iso: string, t: TFunction): string {
  const opened = new Date(iso);
  if (isNaN(opened.getTime())) return iso;
  const minutes = Math.floor((Date.now() - opened.getTime()) / 60_000);
  if (minutes < 1) return t("startup.time_just_now");
  if (minutes < 60) return t("startup.time_minutes_ago", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("startup.time_hours_ago", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("startup.time_days_ago", { count: days });
  return opened.toLocaleDateString();
}
