import { useSyncExternalStore } from "react";
import { locales } from "./locales";

export type Language = "en" | "pt";
export const LANGUAGES: { id: Language; label: string }[] = [
  { id: "en", label: "English" },
  { id: "pt", label: "Português" },
];
export const DEFAULT_LANGUAGE: Language = "en";

const LANG_STORAGE_KEY = "monomd-language";

export function isLanguage(v: unknown): v is Language {
  return v === "en" || v === "pt";
}

function initialLanguage(): Language {
  try {
    const v = localStorage.getItem(LANG_STORAGE_KEY);
    if (isLanguage(v)) return v;
  } catch {
    /* ignore */
  }
  return DEFAULT_LANGUAGE;
}

let current: Language = initialLanguage();
const listeners = new Set<() => void>();

export function getLanguage(): Language {
  return current;
}

export function setLanguage(lang: Language): void {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* ignore */
  }
  if (typeof document !== "undefined") document.documentElement.lang = lang === "pt" ? "pt-BR" : "en";
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Subscribe a component to language changes; returns the current language. */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribe, getLanguage, getLanguage);
}

/** Translate `key`. `{name}` placeholders are replaced from `params`. Falls back to English, then to the key. */
export function t(key: string, params?: Record<string, string | number>): string {
  const str = locales[current][key] ?? locales.en[key] ?? key;
  if (!params) return str;
  return str.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

/** BCP-47 locale for Intl / toLocale*String. */
export function dateLocale(): string {
  return current === "pt" ? "pt-BR" : "en-US";
}
