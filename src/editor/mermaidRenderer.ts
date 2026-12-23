import type mermaidType from "mermaid";
import { t } from "../i18n";

let mermaidPromise: Promise<typeof mermaidType> | null = null;
let initializedTheme: string | null = null;
let renderCounter = 0;
let cacheVersion = 0;
const cacheListeners = new Set<() => void>();
const svgCache = new Map<string, string>();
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

function getCurrentThemeKey(): string {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.getAttribute("data-theme") || "dark";
}

function isDarkThemeKey(theme: string): boolean {
  return theme !== "light" && theme !== "sepia";
}

async function ensureMermaidInit(): Promise<{ mermaid: typeof mermaidType; themeKey: string }> {
  const mermaid = await getMermaid();
  const themeKey = getCurrentThemeKey();
  if (initializedTheme === themeKey) return { mermaid, themeKey };

  const isDark = isDarkThemeKey(themeKey);
  const styles =
    typeof document !== "undefined"
      ? getComputedStyle(document.documentElement)
      : null;
  const accent = styles?.getPropertyValue("--accent").trim() || (isDark ? "#7aa2f7" : "#2f6feb");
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

  initializedTheme = themeKey;
  return { mermaid, themeKey };
}

export function getCachedMermaidSvg(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed) return null;
  const themeKey = getCurrentThemeKey();
  return svgCache.get(`${themeKey}::${trimmed}`) ?? null;
}

export async function renderMermaidSvg(
  code: string
): Promise<{ svg: string } | { error: string }> {
  const trimmed = code.trim();
  if (!trimmed) return { error: t("preview.mermaidEmpty") };

  const themeKey = getCurrentThemeKey();
  const cacheKey = `${themeKey}::${trimmed}`;
  const cached = svgCache.get(cacheKey);
  if (cached) return { svg: cached };

  const { mermaid } = await ensureMermaidInit();

  const id = `monomd-mermaid-${++renderCounter}`;
  try {
    const { svg } = await mermaid.render(id, trimmed);
    if (svgCache.size >= MAX_CACHE) {
      const firstKey = svgCache.keys().next().value;
      if (firstKey) svgCache.delete(firstKey);
    }
    svgCache.set(cacheKey, svg);
    return { svg };
  } catch (err) {
    if (typeof document !== "undefined") {
      document.getElementById(`d${id}`)?.remove();
      document.getElementById(id)?.remove();
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg || t("preview.mermaidSyntaxError") };
  }
}

export function clearMermaidCache(): void {
  svgCache.clear();
  initializedTheme = null;
  cacheVersion += 1;
  cacheListeners.forEach((fn) => fn());
}
