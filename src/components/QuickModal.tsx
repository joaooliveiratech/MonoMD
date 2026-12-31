import { useEffect, useMemo, useRef, useState } from "react";
import { BookmarkPlus, Clock, Command, FileCode2, FilePlus, FileText, Replace, Search, Sparkles, Star } from "lucide-react";
import { fuzzyFilter } from "../lib/fuzzy";
import { extractSortedFolders } from "../lib/paths";
import { ModalShell } from "./ui/ModalShell";
import { t, useLanguage } from "../i18n";
import type {
  NoteMeta,
  ReplaceResult,
  SearchMatch,
  SearchOptions,
  SemanticSearchResult,
} from "../types";

const MAX_SWITCHER_ITEMS = 120;
const SEARCH_OPERATOR_CHIPS = [
  "tag:#",
  "folder:",
  "status:",
  "has:open-task",
  "is:orphan",
  "title:",
  "-",
] as const;

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
  action: () => void;
}

export type ModalKind =
  | "switcher"
  | "commands"
  | "search"
  | "template-insert"
  | "template-new"
  | null;

interface QuickModalProps {
  kind: ModalKind;
  initialQuery?: string;
  initialSemantic?: boolean;
  notes: NoteMeta[];
  allTags?: string[];
  bookmarks?: string[];
  recentNotes?: string[];
  templateNotes?: NoteMeta[];
  templatesFolder?: string;
  commands: PaletteCommand[];
  onSearchVault: (options: SearchOptions) => Promise<SearchMatch[]>;
  onSemanticSearch: (query: string) => Promise<SemanticSearchResult>;
  onReplaceInVault?: (options: SearchOptions, replacement: string) => Promise<ReplaceResult>;
  onSaveSearch?: (query: string) => void;
  onSelectNote: (relPath: string, line?: number) => void;
  onCreateNoteByName: (name: string) => void;
  onSelectTemplate?: (templateNote: NoteMeta, mode: "insert" | "new") => void;
  onClose: () => void;
}

export function QuickModal({
  kind,
  initialQuery = "",
  initialSemantic = false,
  notes,
  allTags = [],
  bookmarks = [],
  recentNotes = [],
  templateNotes = [],
  templatesFolder = "99 - Templates",
  commands,
  onSearchVault,
  onSemanticSearch,
  onReplaceInVault,
  onSaveSearch,
  onSelectNote,
  onCreateNoteByName,
  onSelectTemplate,
  onClose,
}: QuickModalProps) {
  useLanguage();
  const [query, setQuery] = useState(initialQuery);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [semantic, setSemantic] = useState(initialSemantic);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [folderFilter, setFolderFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [replaceText, setReplaceText] = useState("");
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [isReplacing, setIsReplacing] = useState(false);
  const [replaceStatus, setReplaceStatus] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const replaceVersionRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const folders = useMemo(
    () => (kind === "search" ? extractSortedFolders(notes) : []),
    [kind, notes]
  );

  useEffect(() => {
    replaceVersionRef.current += 1;
    setQuery(initialQuery);
    setSelectedIdx(0);
    setSearchResults([]);
    setSearchError(null);
    setIsSearching(false);
    setConfirmReplace(false);
    setIsReplacing(false);
    setReplaceStatus(null);
  }, [kind, initialQuery]);

  useEffect(() => {
    if (!kind) return;
    const activeEl = resultsRef.current?.querySelector(".quick-row.active");
    if (activeEl && "scrollIntoView" in activeEl) {
      (activeEl as HTMLElement).scrollIntoView({ block: "nearest" });
    }
  }, [selectedIdx, kind]);

  useEffect(() => {
    if (kind !== "search") return;
    const trimmed = query.trim();
    setConfirmReplace(false);
    setIsReplacing(false);
    setReplaceStatus(null);
    if (!trimmed) {
      setSearchResults([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }
    let active = true;
    setIsSearching(true);
    setSearchError(null);
    const runSearch = async () => {
      if (semantic) {
        const found = await onSemanticSearch(trimmed);
        if (!found.available) throw t("semantic.unavailable");
        return found.matches;
      }
      return onSearchVault({
        query: trimmed,
        regex: useRegex,
        case_sensitive: caseSensitive,
        folder: folderFilter || null,
        tag: tagFilter || null,
      });
    };
    const timer = setTimeout(() => {
      runSearch()
        .then((res) => {
          if (active) {
            setSearchResults(res);
            setSelectedIdx(0);
            setIsSearching(false);
          }
        })
        .catch((err) => {
          if (active) {
            setSearchResults([]);
            setSearchError(String(err));
            setIsSearching(false);
          }
        });
    }, semantic ? 220 : 100);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    kind,
    query,
    semantic,
    useRegex,
    caseSensitive,
    folderFilter,
    tagFilter,
    onSearchVault,
    onSemanticSearch,
  ]);

  const bookmarkSet = useMemo(() => new Set(bookmarks), [bookmarks]);
  const recentSet = useMemo(() => new Set(recentNotes), [recentNotes]);

  const switcherItems = useMemo(() => {
    if (kind !== "switcher") return [];
    const trimmed = query.trim();
    if (!trimmed) {
      const byPath = new Map(notes.map((n) => [n.path, n]));
      const ordered: NoteMeta[] = [];
      const seen = new Set<string>();
      for (const p of bookmarks) {
        const hit = byPath.get(p);
        if (hit && !seen.has(hit.path)) {
          ordered.push(hit);
          seen.add(hit.path);
        }
      }
      for (const p of recentNotes) {
        const hit = byPath.get(p);
        if (hit && !seen.has(hit.path)) {
          ordered.push(hit);
          seen.add(hit.path);
        }
      }
      for (const n of notes) {
        if (ordered.length >= MAX_SWITCHER_ITEMS) break;
        if (!seen.has(n.path)) ordered.push(n);
      }
      return ordered.slice(0, MAX_SWITCHER_ITEMS);
    }
    return fuzzyFilter(notes, query, (n) => {
      const aliases = [
        ...(n.frontmatter?.aliases || []),
        ...(n.frontmatter?.alias || []),
      ];
      return aliases.length > 0
        ? `${n.name} ${aliases.join(" ")} ${n.folder}`
        : `${n.name} ${n.folder}`;
    })
      .slice(0, MAX_SWITCHER_ITEMS)
      .map((r) => r.item);
  }, [kind, notes, query, bookmarks, recentNotes]);

  const commandItems = useMemo(() => {
    if (kind !== "commands") return [];
    return fuzzyFilter(commands, query, (c) => c.label).map((r) => r.item);
  }, [kind, commands, query]);

  const filteredTemplates = useMemo(() => {
    if (kind !== "template-insert" && kind !== "template-new") return [];
    return fuzzyFilter(templateNotes, query, (n) => `${n.name} ${n.folder}`).map(
      (r) => r.item
    );
  }, [kind, templateNotes, query]);

  if (!kind) return null;

  const trimmedQuery = query.trim();
  const canCreateNew =
    kind === "switcher" &&
    trimmedQuery.length > 0 &&
    !notes.some((n) => n.name.toLowerCase() === trimmedQuery.toLowerCase());

  const totalCount =
    kind === "switcher"
      ? switcherItems.length + (canCreateNew ? 1 : 0)
      : kind === "commands"
        ? commandItems.length
        : kind === "template-insert" || kind === "template-new"
          ? filteredTemplates.length
          : searchResults.length;

  const executeIndex = (idx: number) => {
    if (kind === "switcher") {
      if (idx < switcherItems.length) {
        onSelectNote(switcherItems[idx].path);
        onClose();
      } else if (canCreateNew) {
        onCreateNoteByName(trimmedQuery);
        onClose();
      }
    } else if (kind === "commands") {
      const cmd = commandItems[idx];
      if (cmd) {
        onClose();
        cmd.action();
      }
    } else if (kind === "template-insert" || kind === "template-new") {
      const tpl = filteredTemplates[idx];
      if (tpl && onSelectTemplate) {
        onClose();
        onSelectTemplate(tpl, kind === "template-insert" ? "insert" : "new");
      }
    } else if (kind === "search") {
      const match = searchResults[idx];
      if (match) {
        onSelectNote(match.path, match.line);
        onClose();
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      e.preventDefault();
      setSelectedIdx((i) => (totalCount === 0 ? 0 : (i + 1) % totalCount));
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      e.preventDefault();
      setSelectedIdx((i) => (totalCount === 0 ? 0 : (i - 1 + totalCount) % totalCount));
    } else if (e.key === "Enter") {
      if (kind === "search" && isSearching) return;
      e.preventDefault();
      executeIndex(selectedIdx);
    }
  };

  const placeholderText =
    kind === "switcher"
      ? t("quick.placeholderSwitcher")
      : kind === "commands"
        ? t("quick.placeholderCommands")
        : kind === "template-insert"
          ? t("quick.placeholderTemplateInsert", { folder: templatesFolder })
          : kind === "template-new"
            ? t("quick.placeholderTemplateNew", { folder: templatesFolder })
            : semantic
              ? t("semantic.placeholder")
              : t("quick.placeholderSearch");

  return (
    <ModalShell
      open={Boolean(kind)}
      onClose={onClose}
      ariaLabel={placeholderText}
      cardClassName="quick-modal"
    >
        <div className="quick-input-row">
          {kind === "commands" ? (
            <Command size={15} />
          ) : kind === "template-insert" || kind === "template-new" ? (
            <FileCode2 size={15} />
          ) : (
            <Search size={15} />
          )}
          <input
            ref={inputRef}
            autoFocus
            className="quick-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholderText}
          />
          {kind === "search" && (
            <div className="quick-search-toggles">
              <button
                type="button"
                className={`quick-toggle-btn ${semantic ? "active" : ""}`}
                aria-pressed={semantic}
                onClick={() => {
                  setSemantic((v) => !v);
                  setShowReplace(false);
                  inputRef.current?.focus();
                }}
                title={t("semantic.toggle")}
                aria-label={t("semantic.toggle")}
              >
                <Sparkles size={12} />
              </button>
              {!semantic && (
                <>
              <button
                type="button"
                className={`quick-toggle-btn ${caseSensitive ? "active" : ""}`}
                onClick={() => setCaseSensitive((v) => !v)}
                title={t("search.caseSensitive")}
              >
                Aa
              </button>
              <button
                type="button"
                className={`quick-toggle-btn ${useRegex ? "active" : ""}`}
                onClick={() => setUseRegex((v) => !v)}
                title={t("search.regex")}
              >
                .*
              </button>
              {onSaveSearch && trimmedQuery && (
                <button
                  type="button"
                  className="quick-toggle-btn"
                  onClick={() => onSaveSearch(trimmedQuery)}
                  title={t("quick.saveSearch")}
                  aria-label={t("quick.saveSearch")}
                >
                  <BookmarkPlus size={12} />
                </button>
              )}
              {onReplaceInVault && (
                <button
                  type="button"
                  className={`quick-toggle-btn ${showReplace ? "active" : ""}`}
                  onClick={() => setShowReplace((v) => !v)}
                  title={t("search.toggleReplace")}
                >
                  <Replace size={12} />
                </button>
              )}
                </>
              )}
            </div>
          )}
          <kbd className="kbd-hint">ESC</kbd>
        </div>

        {kind === "search" && !semantic && (
          <div className="quick-search-bar">
            <select
              className="dataview-select quick-filter-select"
              value={folderFilter}
              onChange={(e) => setFolderFilter(e.target.value)}
              aria-label={t("dataview.filterFolder")}
            >
              <option value="">{t("dataview.allFolders")}</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <select
              className="dataview-select quick-filter-select"
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              aria-label={t("dataview.filterTag")}
            >
              <option value="">{t("dataview.allTags")}</option>
              {allTags.map((tg) => (
                <option key={tg} value={tg}>
                  #{tg}
                </option>
              ))}
            </select>
            {trimmedQuery && !isSearching && !searchError && (
              <span className="quick-match-count">
                {t("search.matchCount", { count: searchResults.length })}
              </span>
            )}
          </div>
        )}

        {kind === "search" && !semantic && !useRegex && (
          <div className="quick-operators-bar">
            <span className="quick-op-label">{t("quick.operatorHint")}</span>
            {SEARCH_OPERATOR_CHIPS.map((op) => (
              <button
                key={op}
                type="button"
                className="quick-op-chip"
                onClick={() => {
                  const sep = query.length > 0 && !/\s$/.test(query) ? " " : "";
                  const trailing = op === "has:open-task" || op === "is:orphan" ? " " : "";
                  setQuery(`${query}${sep}${op}${trailing}`);
                  setSelectedIdx(0);
                  inputRef.current?.focus();
                }}
              >
                {op}
              </button>
            ))}
          </div>
        )}

        {kind === "search" && showReplace && onReplaceInVault && (
          <div className="quick-replace-row">
            <input
              type="text"
              className="quick-replace-input"
              value={replaceText}
              onChange={(e) => {
                setReplaceText(e.target.value);
                setConfirmReplace(false);
              }}
              placeholder={t("search.replacePlaceholder")}
            />
            {!confirmReplace ? (
              <button
                type="button"
                className="btn-secondary history-confirm-btn"
                disabled={!trimmedQuery || searchResults.length === 0}
                onClick={() => setConfirmReplace(true)}
              >
                {t("search.replaceAll")}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn-danger history-confirm-btn"
                  disabled={isReplacing}
                  onClick={async () => {
                    if (isReplacing) return;
                    const reqVersion = ++replaceVersionRef.current;
                    setIsReplacing(true);
                    try {
                      const res = await onReplaceInVault(
                        {
                          query: trimmedQuery,
                          regex: useRegex,
                          case_sensitive: caseSensitive,
                          folder: folderFilter || null,
                          tag: tagFilter || null,
                        },
                        replaceText
                      );
                      if (!mountedRef.current || reqVersion !== replaceVersionRef.current) return;
                      setConfirmReplace(false);
                      setReplaceStatus(
                        t("search.replacedSummary", {
                          count: res.replacements,
                          files: res.files_updated,
                        })
                      );
                      const refreshed = await onSearchVault({
                        query: trimmedQuery,
                        regex: useRegex,
                        case_sensitive: caseSensitive,
                        folder: folderFilter || null,
                        tag: tagFilter || null,
                      });
                      if (!mountedRef.current || reqVersion !== replaceVersionRef.current) return;
                      setSearchResults(refreshed);
                    } catch (err) {
                      if (!mountedRef.current || reqVersion !== replaceVersionRef.current) return;
                      setSearchError(String(err));
                    } finally {
                      if (mountedRef.current && reqVersion === replaceVersionRef.current) {
                        setIsReplacing(false);
                      }
                    }
                  }}
                >
                  {t("search.confirmReplace")}
                </button>
                <button
                  type="button"
                  className="btn-secondary history-confirm-btn"
                  onClick={() => setConfirmReplace(false)}
                >
                  {t("app.dialog.cancel")}
                </button>
              </>
            )}
          </div>
        )}

        {kind === "search" && replaceStatus && (
          <div className="quick-replace-status">{replaceStatus}</div>
        )}

        <div className="quick-results" ref={resultsRef}>
          {kind === "switcher" && (
            <>
              {switcherItems.map((note, idx) => {
                const isBm = bookmarkSet.has(note.path);
                const isRec = !isBm && recentSet.has(note.path);
                return (
                  <button
                    key={note.path}
                    className={`quick-row ${idx === selectedIdx ? "active" : ""}`}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => executeIndex(idx)}
                  >
                    {isBm ? (
                      <Star size={14} className="bookmark-star-filled" />
                    ) : isRec && !trimmedQuery ? (
                      <Clock size={14} className="muted-icon" />
                    ) : (
                      <FileText size={14} />
                    )}
                    <span className="quick-title truncate">{note.name}</span>
                    {note.folder && <span className="quick-meta">{note.folder}</span>}
                  </button>
                );
              })}
              {canCreateNew && (
                <button
                  className={`quick-row ${selectedIdx === switcherItems.length ? "active" : ""}`}
                  onMouseEnter={() => setSelectedIdx(switcherItems.length)}
                  onClick={() => executeIndex(switcherItems.length)}
                >
                  <FilePlus size={14} />
                  <span className="quick-title">{t("quick.createNote", { name: trimmedQuery })}</span>
                  <span className="quick-meta">Enter</span>
                </button>
              )}
            </>
          )}

          {kind === "commands" &&
            commandItems.map((cmd, idx) => (
              <button
                key={cmd.id}
                className={`quick-row ${idx === selectedIdx ? "active" : ""}`}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => executeIndex(idx)}
              >
                <span className="quick-title">{cmd.label}</span>
                {cmd.shortcut && <kbd className="kbd-hint">{cmd.shortcut}</kbd>}
              </button>
            ))}

          {(kind === "template-insert" || kind === "template-new") && (
            <>
              {filteredTemplates.length === 0 ? (
                <div className="empty-hint" style={{ padding: "14px 12px" }}>
                  {t("quick.noTemplatesBefore")}<strong>{templatesFolder}</strong>
                  {t("quick.noTemplatesAfter")}
                </div>
              ) : (
                filteredTemplates.map((tpl, idx) => (
                  <button
                    key={tpl.path}
                    className={`quick-row ${idx === selectedIdx ? "active" : ""}`}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => executeIndex(idx)}
                  >
                    <FileCode2 size={14} />
                    <span className="quick-title truncate">{tpl.name}</span>
                    <span className="quick-meta">
                      {kind === "template-insert" ? t("quick.insert") : t("quick.newNote")}
                    </span>
                  </button>
                ))
              )}
            </>
          )}

          {kind === "search" && (
            <>
              {searchError && (
                <div className="empty-hint" style={{ padding: "14px 12px", color: "var(--danger)" }}>
                  {searchError}
                </div>
              )}
              {trimmedQuery && !isSearching && !searchError && searchResults.length === 0 && (
                <div className="empty-hint" style={{ padding: "14px 12px" }}>
                  {t("quick.noResults", { query: trimmedQuery })}
                </div>
              )}
              {searchResults.map((match, idx) => (
                <button
                  key={`${match.path}-${match.line}-${idx}`}
                  className={`quick-row search-row ${idx === selectedIdx ? "active" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => executeIndex(idx)}
                >
                  <div className="search-row-top">
                    <span className="quick-title">{match.name}</span>
                    <span className="line-pill">L{match.line}</span>
                  </div>
                  <div className="search-row-snippet truncate">{match.snippet}</div>
                </button>
              ))}
            </>
          )}
        </div>
    </ModalShell>
  );
}
