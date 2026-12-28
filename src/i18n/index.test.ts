// @ts-ignore node builtins; @types/node is not installed
import { readdirSync, readFileSync } from "node:fs";
// @ts-ignore node builtins; @types/node is not installed
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dateLocale, DEFAULT_LANGUAGE, getLanguage, setLanguage, t } from "./index";
import { locales } from "./locales";
import { DEFAULT_SETTINGS, mergeSettings } from "../lib/settings";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full.includes("i18n/locales")) continue;
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("i18n", () => {
  afterEach(() => {
    setLanguage(DEFAULT_LANGUAGE);
  });

  it("defaults to English", () => {
    expect(DEFAULT_LANGUAGE).toBe("en");
    expect(DEFAULT_SETTINGS.language).toBe("en");
    expect(getLanguage()).toBe("en");
    expect(dateLocale()).toBe("en-US");
  });

  it("switches between English and Portuguese and interpolates params", () => {
    setLanguage("en");
    expect(t("settings.lang.title")).toBe("Language");
    expect(t("app.status.notes_other", { count: 3 })).toBe("3 notes");

    setLanguage("pt");
    expect(getLanguage()).toBe("pt");
    expect(dateLocale()).toBe("pt-BR");
    expect(t("settings.lang.title")).toBe("Idioma");
    expect(t("app.status.notes_other", { count: 3 })).toBe("3 notas");
  });

  it("keeps full key parity between en and pt", () => {
    const enKeys = Object.keys(locales.en).sort();
    const ptKeys = Object.keys(locales.pt).sort();
    expect(enKeys).toEqual(ptKeys);
  });

  it("validates language in mergeSettings with English fallback", () => {
    expect(mergeSettings(null).language).toBe("en");
    expect(mergeSettings({ language: "pt" }).language).toBe("pt");
    expect(mergeSettings({ language: "fr" as never }).language).toBe("en");
  });

  it("resolves every static t() call in src/ and has zero unused locale keys", () => {
    const files = collectSourceFiles("src");
    const allSrc = files.map((f) => readFileSync(f, "utf8")).join("\n");

    const missingKeys: string[] = [];
    for (const m of allSrc.matchAll(/\bt\(\s*"([^"]+)"/g)) {
      const key = m[1];
      if (!(key in locales.en) || !(key in locales.pt)) {
        missingKeys.push(key);
      }
    }
    expect(missingKeys).toEqual([]);

    const dynamicPrefixes = [
      "git.provider.",
      "git.schedule.",
      "git.history.action.",
      "lib.weekday.",
      "dock.module.",
      "theme.",
      "accent.",
      "shortcut.",
      "editorShortcut.",
      "settings.theme.",
      "settings.accent.",
      "settings.font.",
    ];
    const unusedKeys = Object.keys(locales.en).filter((key) => {
      if (allSrc.includes(`"${key}"`) || allSrc.includes(`'${key}'`)) return false;
      if (dynamicPrefixes.some((p) => key.startsWith(p))) return false;
      return true;
    });
    expect(unusedKeys).toEqual([]);
  });
});
