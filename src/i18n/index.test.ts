import { afterEach, describe, expect, it } from "vitest";
import { dateLocale, DEFAULT_LANGUAGE, getLanguage, setLanguage, t } from "./index";
import { locales } from "./locales";
import { DEFAULT_SETTINGS, mergeSettings } from "../lib/settings";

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
});
