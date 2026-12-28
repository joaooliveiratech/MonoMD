import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, CheckCircle2, ExternalLink, Layers, RotateCw, X } from "lucide-react";
import { t, useLanguage } from "../i18n";
import { ModalShell } from "./ui/ModalShell";
import {
  extractFlashcardsFromMarkdown,
  FLASHCARDS_DATA_FILE,
  formatLocalYmd,
  isCardDue,
  parseFlashcardsStore,
  reviewCardSm2,
  serializeFlashcardsStore,
  type FlashcardItem,
  type FlashcardsStore,
  type ReviewRating,
} from "../lib/flashcards";
import {
  listVaultMarkdownContents,
  readVaultDataFile,
  writeVaultDataFile,
} from "../lib/vaultApi";

interface FlashcardsModalProps {
  open: boolean;
  vaultPath: string;
  activeNotePath: string | null;
  onOpenNote: (relPath: string, line?: number) => void;
  onClose: () => void;
}

export function FlashcardsModal({
  open,
  vaultPath,
  activeNotePath,
  onOpenNote,
  onClose,
}: FlashcardsModalProps) {
  useLanguage();
  const [loading, setLoading] = useState(false);
  const [allCards, setAllCards] = useState<FlashcardItem[]>([]);
  const [store, setStore] = useState<FlashcardsStore>({ version: 1, schedules: {} });
  const [scope, setScope] = useState<"all" | "current">("all");
  const [revealed, setRevealed] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [sessionQueue, setSessionQueue] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const today = useMemo(() => formatLocalYmd(), [open]);

  useEffect(() => {
    if (!activeNotePath && scope === "current") {
      setScope("all");
    }
  }, [activeNotePath, scope]);

  useEffect(() => {
    if (!open || !vaultPath) return;
    let active = true;
    setLoading(true);
    setRevealed(false);
    setReviewedCount(0);
    setError(null);
    Promise.all([
      listVaultMarkdownContents(vaultPath),
      readVaultDataFile(vaultPath, FLASHCARDS_DATA_FILE),
    ])
      .then(([notes, rawStore]) => {
        if (!active) return;
        const parsedStore = parseFlashcardsStore(rawStore);
        const extracted: FlashcardItem[] = [];
        for (const n of notes) {
          extracted.push(...extractFlashcardsFromMarkdown(n.path, n.name, n.content));
        }
        setAllCards(extracted);
        setStore(parsedStore);
        setLoading(false);
      })
      .catch((err) => {
        if (active) {
          setError(String(err));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [open, vaultPath]);

  const scopedCards = useMemo(() => {
    if (scope === "current" && activeNotePath) {
      return allCards.filter((c) => c.notePath === activeNotePath);
    }
    return allCards;
  }, [allCards, scope, activeNotePath]);

  useEffect(() => {
    const dueIds = scopedCards
      .filter((c) => isCardDue(store.schedules[c.id], today))
      .map((c) => c.id);
    setSessionQueue(dueIds);
    setRevealed(false);
  }, [scopedCards, today]);

  const cardById = useMemo(
    () => new Map(allCards.map((c) => [c.id, c])),
    [allCards]
  );

  const currentCard = sessionQueue.length > 0 ? cardById.get(sessionQueue[0]) || null : null;

  const handleRate = useCallback(
    async (rating: ReviewRating) => {
      if (!currentCard) return;
      const prevSched = store.schedules[currentCard.id];
      const nextSched = reviewCardSm2(prevSched, rating, today);
      const nextStore: FlashcardsStore = {
        version: 1,
        schedules: {
          ...store.schedules,
          [currentCard.id]: nextSched,
        },
      };
      setStore(nextStore);
      setRevealed(false);
      setReviewedCount((c) => c + 1);
      setError(null);

      setSessionQueue((q) => {
        const rest = q.slice(1);
        // If "again", re-queue at the end of current session
        return rating === "again" ? [...rest, currentCard.id] : rest;
      });

      try {
        await writeVaultDataFile(
          vaultPath,
          FLASHCARDS_DATA_FILE,
          serializeFlashcardsStore(nextStore)
        );
      } catch (err) {
        setError(String(err));
      }
    },
    [currentCard, store, today, vaultPath]
  );

  const handleRateRef = useRef(handleRate);
  handleRateRef.current = handleRate;
  const onOpenNoteRef = useRef(onOpenNote);
  onOpenNoteRef.current = onOpenNote;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (!currentCard) return;
      if (e.key === " " || e.key === "Enter") {
        if (!revealed) {
          e.preventDefault();
          setRevealed(true);
        }
      } else if (revealed && e.key === "1") {
        e.preventDefault();
        void handleRateRef.current("again");
      } else if (revealed && e.key === "2") {
        e.preventDefault();
        void handleRateRef.current("hard");
      } else if (revealed && e.key === "3") {
        e.preventDefault();
        void handleRateRef.current("good");
      } else if (revealed && e.key === "4") {
        e.preventDefault();
        void handleRateRef.current("easy");
      } else if (e.key.toLowerCase() === "o" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        onOpenNoteRef.current(currentCard.notePath, currentCard.line);
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, currentCard, revealed]);

  if (!open) return null;

  const currentSched = currentCard ? store.schedules[currentCard.id] : undefined;
  const preview = (r: ReviewRating) => {
    const s = reviewCardSm2(currentSched, r, today);
    if (r === "again") return t("flashcards.againHint");
    return t("flashcards.daysInterval", { days: s.interval });
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabel={t("flashcards.title")}
      cardClassName="modal-card flashcards-modal"
    >
        <div className="dataview-modal-header">
          <div className="dataview-modal-title">
            <Layers size={16} />
            <span>{t("flashcards.title")}</span>
            <span className="dataview-count-badge">
              {t("flashcards.dueBadge", { due: sessionQueue.length, total: scopedCards.length })}
            </span>
          </div>
          <div className="dataview-modal-actions">
            <div className="fc-scope-pills">
              <button
                type="button"
                className={`qc-pill ${scope === "all" ? "active" : ""}`}
                onClick={() => setScope("all")}
              >
                {t("flashcards.scopeVault")}
              </button>
              {activeNotePath && (
                <button
                  type="button"
                  className={`qc-pill ${scope === "current" ? "active" : ""}`}
                  onClick={() => setScope("current")}
                >
                  {t("flashcards.scopeNote")}
                </button>
              )}
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label={t("app.modal.close")}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="fc-body">
          {error && (
            <div className="sync-banner err" style={{ marginBottom: 10 }}>
              <span>{error}</span>
            </div>
          )}
          {loading ? (
            <div className="dataview-empty">{t("wikilink.loading")}</div>
          ) : scopedCards.length === 0 ? (
            <div className="fc-empty">
              <BookOpen size={28} />
              <h4>{t("flashcards.noCardsTitle")}</h4>
              <p>{t("flashcards.noCardsDesc")}</p>
              <code className="fc-syntax-hint">Question :: Answer</code>
            </div>
          ) : !currentCard ? (
            <div className="fc-empty">
              <CheckCircle2 size={32} className="fc-done-icon" />
              <h4>{t("flashcards.allDoneTitle")}</h4>
              <p>{t("flashcards.allDoneDesc", { count: reviewedCount })}</p>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setSessionQueue(scopedCards.map((c) => c.id));
                  setRevealed(false);
                }}
              >
                <RotateCw size={13} />
                <span>{t("flashcards.practiceAll")}</span>
              </button>
            </div>
          ) : (
            <div className="fc-stage">
              <div className="fc-meta-row">
                <span className="fc-source-label truncate">
                  {currentCard.noteName} · L{currentCard.line}
                </span>
                <button
                  type="button"
                  className="fc-open-source-btn"
                  onClick={() => {
                    onOpenNote(currentCard.notePath, currentCard.line);
                    onClose();
                  }}
                >
                  <ExternalLink size={12} />
                  <span>{t("flashcards.openNote")} (O)</span>
                </button>
              </div>

              <div
                className={`fc-card ${revealed ? "revealed" : ""}`}
                onClick={() => !revealed && setRevealed(true)}
              >
                <div className="fc-question">{currentCard.front}</div>
                {revealed ? (
                  <div className="fc-answer">{currentCard.back}</div>
                ) : (
                  <div className="fc-reveal-hint">{t("flashcards.revealHint")}</div>
                )}
              </div>

              {!revealed ? (
                <button
                  type="button"
                  className="btn-primary fc-reveal-btn"
                  onClick={() => setRevealed(true)}
                >
                  {t("flashcards.showAnswer")} (Space)
                </button>
              ) : (
                <div className="fc-rating-row">
                  <button
                    type="button"
                    className="fc-rate-btn rate-again"
                    onClick={() => void handleRate("again")}
                  >
                    <span className="fc-rate-label">1 · {t("flashcards.rateAgain")}</span>
                    <span className="fc-rate-sub">{preview("again")}</span>
                  </button>
                  <button
                    type="button"
                    className="fc-rate-btn rate-hard"
                    onClick={() => void handleRate("hard")}
                  >
                    <span className="fc-rate-label">2 · {t("flashcards.rateHard")}</span>
                    <span className="fc-rate-sub">{preview("hard")}</span>
                  </button>
                  <button
                    type="button"
                    className="fc-rate-btn rate-good"
                    onClick={() => void handleRate("good")}
                  >
                    <span className="fc-rate-label">3 · {t("flashcards.rateGood")}</span>
                    <span className="fc-rate-sub">{preview("good")}</span>
                  </button>
                  <button
                    type="button"
                    className="fc-rate-btn rate-easy"
                    onClick={() => void handleRate("easy")}
                  >
                    <span className="fc-rate-label">4 · {t("flashcards.rateEasy")}</span>
                    <span className="fc-rate-sub">{preview("easy")}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
    </ModalShell>
  );
}
