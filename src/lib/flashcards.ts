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
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysToYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  return formatLocalYmd(dt);
}

function stableCardId(notePath: string, front: string, suffix = ""): string {
  const input = `${notePath.toLowerCase()}::${front.trim().toLowerCase()}${suffix}`;
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fc_${(h >>> 0).toString(36)}`;
}

export function extractFlashcardsFromMarkdown(
  notePath: string,
  noteName: string,
  content: string
): FlashcardItem[] {
  const cards: FlashcardItem[] = [];
  const lines = content.split(/\r?\n/);
  let inCodeFence = false;
  let inFrontmatter = false;
  let noteHasFlashcardTag = false;

  // Quick check if note has #flashcard or #flashcards
  const lowerAll = content.toLowerCase();
  if (/(^|[\s,])#?flashcards?\b/.test(lowerAll)) {
    noteHasFlashcardTag = true;
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (i === 0 && trimmed === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === "---") inFrontmatter = false;
      continue;
    }
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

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
          id: stableCardId(notePath, left, ":fwd"),
          notePath,
          noteName,
          line: i + 1,
          front: left,
          back: right,
          tags: lineTags,
        });
        cards.push({
          id: stableCardId(notePath, right, ":rev"),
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

    // 2. Standard inline card: Question :: Answer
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
      // Avoid matching CSS/Rust paths like foo::bar without spaces
      const hasSpacing = raw[sepIdx - 1] === " " || raw[sepIdx + 2] === " ";
      if (hasSpacing && left && right) {
        const lineTags = Array.from(raw.matchAll(/#([a-zA-Z0-9/_-]+)/g)).map((m) => m[1]);
        cards.push({
          id: stableCardId(notePath, left),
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
          if (!nextTrim || nextTrim.startsWith("#") || nextTrim.startsWith("```")) break;
          answerLines.push(lines[j]);
          j++;
        }
        const back = answerLines.join("\n").trim();
        if (back) {
          const lineTags = Array.from(trimmed.matchAll(/#([a-zA-Z0-9/_-]+)/g)).map((m) => m[1]);
          cards.push({
            id: stableCardId(notePath, question),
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
      while (j < lines.length && lines[j].trim().length > 0 && !lines[j].trim().startsWith("```")) {
        answerLines.push(lines[j]);
        j++;
      }
      const back = answerLines.join("\n").trim();
      if (question && back) {
        cards.push({
          id: stableCardId(notePath, question),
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
