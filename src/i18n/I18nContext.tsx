import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { dictionary, DEFAULT_UI_LANGUAGE, type TranslationKey, type UiLanguage } from "./dictionary";

interface I18nContextValue {
  language: UiLanguage;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function normalizeLanguage(value: string | undefined | null): UiLanguage {
  if (value === "en" || value === "en-US") return "en";
  return "zh-CN";
}

function formatTemplate(template: string, vars?: Record<string, string | number>) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = vars[key];
    return value == null ? match : String(value);
  });
}

interface I18nProviderProps {
  language: string;
  children: ReactNode;
}

export function I18nProvider({ language, children }: I18nProviderProps) {
  const resolved = normalizeLanguage(language);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => {
      const entry = dictionary[key];
      const template = (entry && entry[resolved]) || (entry && entry[DEFAULT_UI_LANGUAGE]) || key;
      return formatTemplate(template, vars);
    },
    [resolved]
  );

  const value = useMemo<I18nContextValue>(() => ({ language: resolved, t }), [resolved, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      language: DEFAULT_UI_LANGUAGE,
      t: (key, vars) => {
        const entry = dictionary[key];
        const template = (entry && entry[DEFAULT_UI_LANGUAGE]) || key;
        return formatTemplate(template, vars);
      }
    };
  }
  return ctx;
}

export function useT() {
  return useI18n().t;
}
