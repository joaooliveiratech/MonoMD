import { detectFenceOpen, findFrontmatterEnd, isFenceClose } from "../markdown/structure";
import { formatLocalYmd as formatYmd } from "./dates";
import { fnv1a32 } from "./ids";

export interface FlashcardItem {
  id: string;
  notePath: string;
  noteName: string;
  line: number;
  front: string;
  back: string;
  tags: string[];
}

export interface FlashcardSchedule {
  interval: number; // days
  repetitions: number;
  easeFactor: number;
  dueDate: string; // YYYY-MM-DD
  lastReviewed?: string;
}

export interface FlashcardsStore {
  version: 1;
  schedules: Record<string, FlashcardSchedule>;
}

export type ReviewRating = "again" | "hard" | "good" | "easy";

export const FLASHCARDS_DATA_FILE = ".monomd-flashcards.json";

export function formatLocalYmd(date = new Date()): string {
  return formatYmd(date);
}

export function addDaysToYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  return formatYmd(dt);
}

function stableCardId(notePath: string, front: string, suffix = ""): string {
  return `fc_${fnv1a32(`${notePath.toLowerCase()}::${front.trim().toLowerCase()}${suffix}`)}`;
}

export function extractFlashcardsFromMarkdown(
  notePath: string,
  noteName: string,
  content: string
): FlashcardItem[] {
  const cards: FlashcardItem[] = [];
  const lines = content.split(/\r?\n/);
  const fmEnd = findFrontmatterEnd(lines);
  let activeFence: { char: "`" | "~"; len: number } | null = null;
  const noteHasFlashcardTag = /(^|[\s,])#flashcards?\b/i.test(content);
  const seenIds = new Map<string, number>();

  const uniqueCardId = (front: string, suffix = ""): string => {
    const base = stableCardId(notePath, front, suffix);
    const count = seenIds.get(base) || 0;
    seenIds.set(base, count + 1);
    return count === 0 ? base : `${base}_${count}`;
  };

  for (let i = 0; i < lines.length; i++) {
    if (fmEnd !== null && i <= fmEnd) continue;
    const raw = lines[i];
    const trimmed = raw.trim();

    if (activeFence) {
      if (isFenceClose(raw, activeFence.char, activeFence.len)) {
        activeFence = null;
      }
      continue;
    }
    const opened = detectFenceOpen(raw);
    if (opened) {
      activeFence = opened;
      continue;
    }

    // 1. Bidirectional inline card: Question ::: Answer
    const bidiIdx = raw.indexOf(":::");
    if (bidiIdx > 0 && !raw.includes("::::")) {
      const left = raw
        .slice(0, bidiIdx)
        .replace(/^[-*+]\s+/, "")
        .replace(/#flashcards?\b/gi, "")
        .trim();
      const right = raw
        .slice(bidiIdx + 3)
        .replace(/#flashcards?\b/gi, "")
        .trim();
      if (left && right) {
        const lineTags = Array.from(raw.matchAll(/#([a-zA-Z0-9/_-]+)/g)).map((m) => m[1]);
        cards.push({
          id: uniqueCardId(left, ":fwd"),
          notePath,
          noteName,
          line: i + 1,
          front: left,
          back: right,
          tags: lineTags,
        });
        cards.push({
          id: uniqueCardId(right, ":rev"),
          notePath,
          noteName,
          line: i + 1,
          front: right,
          back: left,
          tags: lineTags,
        });
        continue;
      }
    }

    // 2. Standard inline card: Question :: Answer (require spaces on both sides so Dataview `key:: value` isn't matched)
    const sepIdx = raw.indexOf("::");
    if (sepIdx > 0 && !raw.includes(":::")) {
      const left = raw
        .slice(0, sepIdx)
        .replace(/^[-*+]\s+/, "")
        .replace(/#flashcards?\b/gi, "")
        .trim();
      const right = raw
        .slice(sepIdx + 2)
        .replace(/#flashcards?\b/gi, "")
        .trim();
      const hasBothSpaces = raw[sepIdx - 1] === " " && raw[sepIdx + 2] === " ";
      if (hasBothSpaces && left && right) {
        const lineTags = Array.from(raw.matchAll(/#([a-zA-Z0-9/_-]+)/g)).map((m) => m[1]);
        cards.push({
          id: uniqueCardId(left),
          notePath,
          noteName,
          line: i + 1,
          front: left,
          back: right,
          tags: lineTags,
        });
        continue;
      }
    }

    // 3. Multi-line #flashcard block: Question line with #flashcard, optional `?`, followed by answer lines until blank line
    if (/#flashcards?\b/i.test(trimmed)) {
      const question = trimmed
        .replace(/^#{1,6}\s+/, "")
        .replace(/^[-*+]\s+/, "")
        .replace(/#flashcards?\b/gi, "")
        .trim();
      if (question) {
        const answerLines: string[] = [];
        let j = i + 1;
        if (j < lines.length && lines[j].trim() === "?") {
          j++;
        }
        while (j < lines.length) {
          const nextTrim = lines[j].trim();
          if (!nextTrim || nextTrim.startsWith("#") || detectFenceOpen(lines[j])) break;
          answerLines.push(lines[j]);
          j++;
        }
        const back = answerLines.join("\n").trim();
        if (back) {
          const lineTags = Array.from(trimmed.matchAll(/#([a-zA-Z0-9/_-]+)/g)).map((m) => m[1]);
          cards.push({
            id: uniqueCardId(question),
            notePath,
            noteName,
            line: i + 1,
            front: question,
            back,
            tags: lineTags,
          });
          i = j - 1;
          continue;
        }
      }
    }

    // 4. Question\n?\nAnswer block when note contains #flashcard tag
    if (
      noteHasFlashcardTag &&
      trimmed === "?" &&
      i > 0 &&
      lines[i - 1].trim().length > 0 &&
      !lines[i - 1].trim().startsWith("#")
    ) {
      const question = lines[i - 1].trim().replace(/^[-*+]\s+/, "");
      const answerLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim().length > 0 && !detectFenceOpen(lines[j])) {
        answerLines.push(lines[j]);
        j++;
      }
      const back = answerLines.join("\n").trim();
      if (question && back) {
        cards.push({
          id: uniqueCardId(question),
          notePath,
          noteName,
          line: i,
          front: question,
          back,
          tags: ["flashcard"],
        });
        i = j - 1;
      }
    }
  }

  return cards;
}

export function reviewCardSm2(
  prev: FlashcardSchedule | undefined,
  rating: ReviewRating,
  todayYmd = formatLocalYmd()
): FlashcardSchedule {
  const qualityMap: Record<ReviewRating, number> = {
    again: 1,
    hard: 3,
    good: 4,
    easy: 5,
  };
  const q = qualityMap[rating];

  let ease = prev?.easeFactor ?? 2.5;
  let reps = prev?.repetitions ?? 0;
  let interval = prev?.interval ?? 0;

  if (q < 3) {
    reps = 0;
    interval = 1;
  } else {
    if (reps === 0) {
      interval = rating === "easy" ? 4 : rating === "hard" ? 1 : 1;
    } else if (reps === 1) {
      interval = rating === "easy" ? 8 : rating === "hard" ? 3 : 6;
    } else {
      const mult = rating === "hard" ? 0.8 : rating === "easy" ? 1.3 : 1.0;
      interval = Math.max(1, Math.round(interval * ease * mult));
    }
    reps += 1;
  }

  ease = Math.max(1.3, Number((ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)));

  return {
    interval,
    repetitions: reps,
    easeFactor: ease,
    dueDate: addDaysToYmd(todayYmd, rating === "again" ? 0 : interval),
    lastReviewed: todayYmd,
  };
}

export function isCardDue(
  schedule: FlashcardSchedule | undefined,
  todayYmd = formatLocalYmd()
): boolean {
  if (!schedule) return true;
  return schedule.dueDate <= todayYmd;
}

export function parseFlashcardsStore(raw: string | null): FlashcardsStore {
  if (!raw) return { version: 1, schedules: {} };
  try {
    const parsed = JSON.parse(raw) as Partial<FlashcardsStore>;
    if (parsed && typeof parsed.schedules === "object" && parsed.schedules !== null) {
      return { version: 1, schedules: parsed.schedules };
    }
  } catch {
    // ignore
  }
  return { version: 1, schedules: {} };
}

export function serializeFlashcardsStore(store: FlashcardsStore): string {
  return `${JSON.stringify(store, null, 2)}\n`;
}
