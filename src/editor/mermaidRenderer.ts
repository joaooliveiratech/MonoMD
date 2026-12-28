import type mermaidType from "mermaid";
import { t } from "../i18n";

let mermaidPromise: Promise<typeof mermaidType> | null = null;
let initializedStyleSig: string | null = null;
let renderCounter = 0;
let mountCounter = 0;
let cacheVersion = 0;
const cacheListeners = new Set<() => void>();
const svgCache = new Map<string, string>();
const inFlightRenders = new Map<string, Promise<{ svg: string } | { error: string }>>();
const MAX_CACHE = 80;

export function getMermaidCacheVersion(): number {
  return cacheVersion;
}

export function subscribeMermaidCache(listener: () => void): () => void {
  cacheListeners.add(listener);
  return () => {
    cacheListeners.delete(listener);
  };
}

async function getMermaid(): Promise<typeof mermaidType> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid")
      .then((m) => m.default)
      .catch((err) => {
        mermaidPromise = null;
        throw err;
      });
  }
  return mermaidPromise;
}

function getCurrentStyleSignature(): { themeKey: string; accent: string; sig: string } {
  if (typeof document === "undefined") {
    return { themeKey: "dark", accent: "#7aa2f7", sig: "dark::#7aa2f7" };
  }
  const themeKey = document.documentElement.getAttribute("data-theme") || "dark";
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  return { themeKey, accent, sig: `${themeKey}::${accent}` };
}

function isDarkThemeKey(theme: string): boolean {
  return theme !== "light" && theme !== "sepia";
}

/**
 * Rewrites internal SVG `id` attributes and `url(#...)` / `href="#..."` references
 * with a unique mount suffix so rendering the same diagram in multiple panes
 * (e.g. Split View Editor + Preview) never causes duplicate DOM ID collisions.
 */
export function makeUniqueMermaidSvg(svg: string): string {
  const suffix = `m${++mountCounter}`;
  const idMap = new Map<string, string>();
  svg.replace(/\bid="([^"]+)"/g, (_m, id: string) => {
    if (!idMap.has(id)) idMap.set(id, `${id}-${suffix}`);
    return _m;
  });
  if (idMap.size === 0) return svg;
  let out = svg.replace(/\bid="([^"]+)"/g, (m, id: string) => {
    const next = idMap.get(id);
    return next ? `id="${next}"` : m;
  });
  out = out.replace(/url\((['"]?)#([^)'"]+)\1\)/g, (m, q: string, id: string) => {
    const next = idMap.get(id);
    return next ? `url(${q}#${next}${q})` : m;
  });
  out = out.replace(/(xlink:href|href)="#([^"]+)"/g, (m, attr: string, id: string) => {
    const next = idMap.get(id);
    return next ? `${attr}="#${next}"` : m;
  });
  return out;
}

async function ensureMermaidInit(): Promise<{ mermaid: typeof mermaidType; styleSig: string }> {
  const mermaid = await getMermaid();
  const { themeKey, accent: rawAccent, sig } = getCurrentStyleSignature();
  if (initializedStyleSig === sig) return { mermaid, styleSig: sig };

  const isDark = isDarkThemeKey(themeKey);
  const styles =
    typeof document !== "undefined"
      ? getComputedStyle(document.documentElement)
      : null;
  const accent = rawAccent || (isDark ? "#7aa2f7" : "#2f6feb");
  const bg = styles?.getPropertyValue("--bg-elevated").trim() || (isDark ? "#191d27" : "#f5f6f8");
  const text = styles?.getPropertyValue("--text-primary").trim() || (isDark ? "#eef2f8" : "#111827");
  const muted = styles?.getPropertyValue("--text-secondary").trim() || (isDark ? "#adb7c9" : "#475467");
  const border = styles?.getPropertyValue("--border-strong").trim() || (isDark ? "#333a48" : "#cbd5e1");

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: isDark ? "dark" : "default",
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif',
    themeVariables: {
      darkMode: isDark,
      primaryColor: bg,
      primaryTextColor: text,
      primaryBorderColor: accent,
      lineColor: muted,
      secondaryColor: bg,
      tertiaryColor: bg,
      mainBkg: bg,
      nodeBorder: accent,
      clusterBkg: isDark ? "rgba(255,255,255,0.03)" : "rgba(15,23,42,0.03)",
      clusterBorder: border,
      titleColor: text,
      edgeLabelBackground: bg,
      actorBkg: bg,
      actorBorder: accent,
      actorTextColor: text,
      signalColor: muted,
      signalTextColor: text,
    },
  });

  initializedStyleSig = sig;
  return { mermaid, styleSig: sig };
}

export function getCachedMermaidSvg(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed) return null;
  const { sig } = getCurrentStyleSignature();
  const cacheKey = `${sig}::${trimmed}`;
  const hit = svgCache.get(cacheKey);
  if (hit === undefined) return null;
  // LRU promotion
  svgCache.delete(cacheKey);
  svgCache.set(cacheKey, hit);
  return hit;
}

export async function renderMermaidSvg(
  code: string
): Promise<{ svg: string } | { error: string }> {
  const trimmed = code.trim();
  if (!trimmed) return { error: t("preview.mermaidEmpty") };

  const renderVersion = cacheVersion;
  const { sig } = getCurrentStyleSignature();
  const cacheKey = `${sig}::${trimmed}`;
  const cached = svgCache.get(cacheKey);
  if (cached) {
    svgCache.delete(cacheKey);
    svgCache.set(cacheKey, cached);
    return { svg: cached };
  }

  const inflightKey = `${renderVersion}::${cacheKey}`;
  const existing = inFlightRenders.get(inflightKey);
  if (existing) return existing;

  const task = (async (): Promise<{ svg: string } | { error: string }> => {
    const { mermaid } = await ensureMermaidInit();
    const id = `monomd-mermaid-${++renderCounter}`;
    try {
      const { svg } = await mermaid.render(id, trimmed);
      // Do not poison cache if theme/accent changed while rendering
      if (cacheVersion === renderVersion) {
        if (svgCache.size >= MAX_CACHE) {
          const firstKey = svgCache.keys().next().value;
          if (firstKey) svgCache.delete(firstKey);
        }
        svgCache.set(cacheKey, svg);
      }
      return { svg };
    } catch (err) {
      if (typeof document !== "undefined") {
        document.getElementById(`d${id}`)?.remove();
        document.getElementById(id)?.remove();
      }
      const msg = err instanceof Error ? err.message : String(err);
      return { error: msg || t("preview.mermaidSyntaxError") };
    } finally {
      inFlightRenders.delete(inflightKey);
    }
  })();

  inFlightRenders.set(inflightKey, task);
  return task;
}

export function clearMermaidCache(): void {
  svgCache.clear();
  inFlightRenders.clear();
  initializedStyleSig = null;
  cacheVersion += 1;
  cacheListeners.forEach((fn) => fn());
}
