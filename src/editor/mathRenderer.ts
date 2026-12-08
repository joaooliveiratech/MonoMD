import katex from "katex";

const MATH_CACHE_LIMIT = 400;
const mathHtmlCache = new Map<string, string>();

function renderMathCached(tex: string, displayMode: boolean): string {
  const trimmed = tex.trim();
  if (!trimmed) return "";
  const cacheKey = `${displayMode ? "D" : "I"}:${trimmed}`;
  const hit = mathHtmlCache.get(cacheKey);
  if (hit !== undefined) return hit;

  let html: string;
  try {
    html = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: false,
      output: "htmlAndMathml",
      trust: false,
    });
  } catch {
    html = trimmed
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  if (mathHtmlCache.size >= MATH_CACHE_LIMIT) {
    const oldest = mathHtmlCache.keys().next().value;
    if (oldest !== undefined) mathHtmlCache.delete(oldest);
  }
  mathHtmlCache.set(cacheKey, html);
  return html;
}

export function renderMathInline(tex: string): string {
  return renderMathCached(tex, false);
}

export function renderMathBlock(tex: string): string {
  return renderMathCached(tex, true);
}

/**
 * Matches inline LaTeX `$...$` while avoiding `$$...$$`, escaped `\$`,
 * and currency amounts like `$ 100` or `$50 and $60` with leading/trailing spaces.
 */
export const INLINE_MATH_RE = /(?<!\\|\$)\$(?!\s|\$)([^\n$]+?)(?<!\s|\\)\$(?!\$)/g;
