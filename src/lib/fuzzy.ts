export interface FuzzyResult<T> {
  item: T;
  score: number;
}

/**
 * Lightweight fuzzy scorer tailored for Quick Switcher and Command Palette.
 * Rewards consecutive matches, word-boundary starts, and prefix hits.
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = target.toLowerCase();

  if (t === q) return 1000;
  if (t.startsWith(q)) return Math.max(1, 600 - (t.length - q.length));

  const exactIdx = t.indexOf(q);
  if (exactIdx !== -1) {
    const boundaryBonus = exactIdx === 0 || /[\s/\-_]/.test(t[exactIdx - 1]) ? 120 : 0;
    return Math.max(1, 350 + boundaryBonus - exactIdx);
  }

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  let lastMatch = -2;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      consecutive = ti === lastMatch + 1 ? consecutive + 1 : 1;
      const boundaryBonus = ti === 0 || /[\s/\-_]/.test(t[ti - 1]) ? 18 : 0;
      score += 10 + consecutive * 6 + boundaryBonus;
      lastMatch = ti;
      qi++;
    }
  }

  if (qi < q.length) return -1;
  return Math.max(1, score - (t.length - q.length) * 0.25);
}

export function fuzzyFilter<T>(
  items: T[],
  query: string,
  getText: (item: T) => string
): FuzzyResult<T>[] {
  const results: FuzzyResult<T>[] = [];
  for (const item of items) {
    const score = fuzzyScore(query, getText(item));
    if (score >= 0) {
      results.push({ item, score });
    }
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}
