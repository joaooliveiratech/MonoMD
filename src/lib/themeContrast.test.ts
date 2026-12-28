// @ts-ignore node builtin; @types/node is not installed
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function themeVars(name: string): Record<string, string> {
  const css: string = readFileSync("src/styles/tokens.css", "utf8");
  const re = new RegExp(`\\[data-theme="${name}"\\]\\s*\\{([^}]*)\\}`);
  const m = css.match(re);
  if (!m) throw new Error(`theme ${name} not found`);
  const vars: Record<string, string> = {};
  for (const v of m[1].matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[v[1]] = v[2].trim();
  return vars;
}

function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
function ratio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const themes = ["dark", "oled", "nord", "catppuccin", "dracula", "solarized-dark", "light", "sepia"];
const surfaces = ["bg-app", "bg-panel", "bg-elevated"];

describe.each(themes)("theme %s readability", (name) => {
  const v = themeVars(name);
  const checks: [string, number][] = [
    ["text-primary", 7],
    ["text-secondary", 7],
    ["text-muted", 4.5],
    ["syn-comment", 4.5],
    ["accent", 4.5],
    ["tag-fg", 4.5],
    ["h1-color", 7],
    ["h3-color", 4.5],
    ["h4-color", 4.5],
    ["status-success", 4.5],
    ["status-warn", 4.5],
    ["status-info", 4.5],
    ["status-purple", 4.5],
  ];
  for (const [token, min] of checks) {
    it(`${token} >= ${min}:1 on all surfaces`, () => {
      for (const s of surfaces) {
        expect(ratio(v[token], v[s]), `${token} on ${s}`).toBeGreaterThanOrEqual(min);
      }
    });
  }
});
