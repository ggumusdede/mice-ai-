import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { tr, type Dict } from './tr';
import { en } from './en';
import { L, defineDict, getLang, getLocale, initLang, isPublicPath, setLang as setLangState, subscribeLang, LANGS, LANG_LABEL, LANG_LOCALE, type Lang } from './lang';

/**
 * Typed dictionaries: `en: Dict` (see en.ts) has exactly the keys of `tr`, so a missing English key is a compile error.
 *
 * Adding a feature dictionary (like v05a `v5`, v06ui, or the import page's v06import): write `xTr` and `xEn: typeof xTr` and export
 * `x = defineDict(xTr, xEn)` — it follows the active language everywhere, no change to this file is needed. Component-only
 * strings that belong to the shared dictionary go into tr.ts / en.ts.
 */
export const dictionaries: Record<Lang, Dict> = { tr, en };

const I18nContext = createContext<Dict>(tr);
const LangContext = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: 'tr', setLang: () => undefined });

/**
 * Provides the active dictionary. The initial language comes from `initLang()` (stored choice / ?lang= / browser, see lang.ts);
 * the `lang` prop forces one (tests). App.tsx keys the routed tree by language, so every screen — including ones that read
 * module-level live dictionaries — re-renders on a switch without remounting the auth / router providers.
 */
export function I18nProvider({ lang: forced, children }: { lang?: Lang; children: ReactNode }) {
  useState(() => { if (forced) setLangState(forced, false); else initLang(); });
  const lang = useSyncExternalStore(subscribeLang, getLang, getLang);
  const setLang = useCallback((l: Lang) => {
    setLangState(l, !isPublicPath(window.location.pathname));
    void import('./sync').then((m) => m.syncServerLanguage(l)).catch(() => undefined);
  }, []);
  const ctx = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return (
    <LangContext.Provider value={ctx}>
      <I18nContext.Provider value={dictionaries[lang] ?? tr}>{children}</I18nContext.Provider>
    </LangContext.Provider>
  );
}

export function useT(): Dict {
  return useContext(I18nContext);
}

/** Active language + switcher (the header / settings language switch). */
export function useLang(): { lang: Lang; setLang: (l: Lang) => void } {
  return useContext(LangContext);
}

export { L, tr, en, defineDict, LANGS, LANG_LABEL, LANG_LOCALE, getLang, getLocale };
export type { Dict, Lang };
