import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import type { SearchMatch, SearchOptions } from "../types";
import { t, useLanguage } from "../i18n";

const MAX_VISIBLE_NOTES = 50;

interface SavedSearchResultsProps {
  query: string;
  indexRevision: number;
  activePath: string | null;
  onSearch: (options: SearchOptions) => Promise<SearchMatch[]>;
  onSelectNote: (relPath: string, line?: number) => void;
}

function firstMatchPerNote(matches: SearchMatch[]): SearchMatch[] {
  const byPath = new Map<string, SearchMatch>();
  for (const match of matches) {
    if (!byPath.has(match.path)) byPath.set(match.path, match);
  }
  return [...byPath.values()];
}

export function SavedSearchResults({
  query,
  indexRevision,
  activePath,
  onSearch,
  onSelectNote,
}: SavedSearchResultsProps) {
  useLanguage();
  const [matches, setMatches] = useState<SearchMatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    onSearch({ query, max_results: 500 })
      .then((found) => {
        if (!active) return;
        setMatches(firstMatchPerNote(found));
        setError(null);
      })
      .catch((err) => {
        if (active) setError(String(err));
      });
    return () => {
      active = false;
    };
  }, [query, indexRevision, onSearch]);

  if (error) return <div className="bm-empty-group">{error}</div>;
  if (!matches) return <div className="bm-empty-group">{t("wikilink.loading")}</div>;
  if (matches.length === 0) return <div className="bm-empty-group">{t("smartFolder.empty")}</div>;

  return (
    <div className="smart-folder-items">
      {matches.slice(0, MAX_VISIBLE_NOTES).map((match) => (
        <button
          key={match.path}
          type="button"
          className={`smart-folder-item ${match.path === activePath ? "active" : ""}`}
          title={match.path}
          onClick={() => onSelectNote(match.path, match.line)}
        >
          <FileText size={12} />
          <span className="truncate">{match.name}</span>
        </button>
      ))}
      {matches.length > MAX_VISIBLE_NOTES && (
        <div className="bm-empty-group">
          {t("kanban.more", { count: matches.length - MAX_VISIBLE_NOTES })}
        </div>
      )}
    </div>
  );
}
