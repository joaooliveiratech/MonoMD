import { useEffect, useMemo, useRef, useState } from "react";
import { Command, FileCode2, FilePlus, FileText, Search } from "lucide-react";
import { fuzzyFilter } from "../lib/fuzzy";
import { t, useLanguage } from "../i18n";
import type { NoteMeta, SearchMatch } from "../types";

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
  notes: NoteMeta[];
  templateNotes?: NoteMeta[];
  templatesFolder?: string;
  commands: PaletteCommand[];
  onSearchVault: (query: string) => Promise<SearchMatch[]>;
  onSelectNote: (relPath: string, line?: number) => void;
  onCreateNoteByName: (name: string) => void;
  onSelectTemplate?: (templateNote: NoteMeta, mode: "insert" | "new") => void;
  onClose: () => void;
}

export function QuickModal({
  kind,
  notes,
  templateNotes = [],
  templatesFolder = "99 - Templates",
  commands,
  onSearchVault,
  onSelectNote,
  onCreateNoteByName,
  onSelectTemplate,
  onClose,
}: QuickModalProps) {
  useLanguage();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setQuery("");
    setSelectedIdx(0);
    setSearchResults([]);
    setIsSearching(false);
  }, [kind]);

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
    if (!trimmed) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    let active = true;
    setIsSearching(true);
    const timer = setTimeout(() => {
      onSearchVault(trimmed)
        .then((res) => {
          if (active) {
            setSearchResults(res);
            setSelectedIdx(0);
            setIsSearching(false);
          }
        })
        .catch(() => {
          if (active) {
            setSearchResults([]);
            setIsSearching(false);
          }
        });
    }, 100);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [kind, query, onSearchVault]);

  const switcherItems = useMemo(() => {
    if (kind !== "switcher") return [];
    const filtered = fuzzyFilter(notes, query, (n) => `${n.name} ${n.folder}`).map(
      (r) => r.item
    );
    return filtered;
  }, [kind, notes, query]);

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
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      e.preventDefault();
      setSelectedIdx((i) => (totalCount === 0 ? 0 : (i + 1) % totalCount));
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      e.preventDefault();
      setSelectedIdx((i) => (totalCount === 0 ? 0 : (i - 1 + totalCount) % totalCount));
    } else if (e.key === "Enter") {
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
            : t("quick.placeholderSearch");

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onMouseDown={onClose}>
      <div className="quick-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="quick-input-row">
          {kind === "commands" ? (
            <Command size={15} />
          ) : kind === "template-insert" || kind === "template-new" ? (
            <FileCode2 size={15} />
          ) : (
            <Search size={15} />
          )}
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholderText}
          />
          <kbd className="kbd-hint">ESC</kbd>
        </div>

        <div className="quick-results" ref={resultsRef}>
          {kind === "switcher" && (
            <>
              {switcherItems.map((note, idx) => (
                <button
                  key={note.path}
                  className={`quick-row ${idx === selectedIdx ? "active" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => executeIndex(idx)}
                >
                  <FileText size={14} />
                  <span className="quick-title truncate">{note.name}</span>
                  {note.folder && <span className="quick-meta">{note.folder}</span>}
                </button>
              ))}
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
              {trimmedQuery && !isSearching && searchResults.length === 0 && (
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
      </div>
    </div>
  );
}
