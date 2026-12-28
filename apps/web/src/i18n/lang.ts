// v0.6 L-1 — language state (no React here, so lib/format.ts and plain modules can use it).
// Rules: the app (staff screens, incl. the Capacitor store app) uses the stored choice (localStorage, mirrored on the user's
// server profile) and falls back to Turkish. Public link pages (quote, supplier RFQ, rooming, survey, invite, extra approval)
// use `?lang=`, then the browser language, then Turkish — a customer without an account has no stored choice.
export type Lang = 'tr' | 'en';
export const LANGS: readonly Lang[] = ['tr', 'en'];
export const LANG_LABEL: Record<Lang, string> = { tr: 'Türkçe', en: 'English' };
export const LANG_LOCALE: Record<Lang, string> = { tr: 'tr-TR', en: 'en-GB' };
const KEY = 'mice.lang';

export const isLang = (v: unknown): v is Lang => v === 'tr' || v === 'en';

/** Paths of token pages that have no login — they never read the stored staff choice. */
const PUBLIC_PREFIXES = ['/s/rfq/', '/q/', '/r/', '/e/', '/survey/', '/davet/'];
export const isPublicPath = (pathname: string): boolean => PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));

export function readStored(): Lang | null {
  try {
    const v = localStorage.getItem(KEY);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

export function browserLang(nav: { languages?: readonly string[]; language?: string } | undefined = typeof navigator === 'undefined' ? undefined : navigator): Lang {
  const list = nav?.languages?.length ? nav.languages : nav?.language ? [nav.language] : [];
  for (const l of list) {
    const base = l.toLowerCase().split('-')[0];
    if (base === 'tr') return 'tr';
    if (base === 'en') return 'en';
  }
  return 'tr';
}

/** Initial language for a location. Pure — covered by a unit test. */
export function resolveLang(pathname: string, search: string, stored: Lang | null, browser: Lang): Lang {
  if (isPublicPath(pathname)) {
    const q = new URLSearchParams(search).get('lang');
    return isLang(q) ? q : browser;
  }
  return stored ?? 'tr';
}

let current: Lang = 'tr';
const listeners = new Set<() => void>();

export function initLang(): Lang {
  if (typeof window === 'undefined') return current;
  current = resolveLang(window.location.pathname, window.location.search, readStored(), browserLang());
  return current;
}
export const getLang = (): Lang => current;
export const getLocale = (): string => LANG_LOCALE[current];

/** `persist` is false on public pages (a customer's choice is not a staff preference). */
export function setLang(l: Lang, persist = true): void {
  if (l === current) return;
  current = l;
  if (persist) {
    try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
  }
  if (typeof document !== 'undefined') document.documentElement.lang = l;
  listeners.forEach((f) => f());
}
export function subscribeLang(f: () => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

/**
 * Live dictionary for modules that are not components (v05a `v5`, per-feature dictionaries like the import page's v06import).
 * Reads always resolve against the language that is current at access time; the app remounts on a language change, so
 * every screen re-reads. `en` must have exactly the shape of `tr` (compile error otherwise).
 */
export function defineDict<T extends object>(tr: T, en: T): T {
  return live(() => (current === 'en' ? en : tr)) as T;
}

function live(get: () => unknown): unknown {
  const first = get();
  const target = typeof first === 'function' ? () => undefined : {};
  return new Proxy(target as object, {
    get(_t, p) {
      const v = (get() as Record<string | symbol, unknown>)[p];
      return v !== null && typeof v === 'object' && !Array.isArray(v) ? live(() => (get() as Record<string | symbol, unknown>)[p]) : v;
    },
    apply: (_t, thisArg, args) => (get() as (...a: unknown[]) => unknown).apply(thisArg, args),
    has: (_t, p) => p in (get() as object),
    ownKeys: () => Reflect.ownKeys(get() as object),
    getOwnPropertyDescriptor: (_t, p) => {
      const d = Reflect.getOwnPropertyDescriptor(get() as object, p);
      return d ? { ...d, configurable: true } : undefined;
    },
  });
}

/** Inline bilingual text for small, component-local strings: `L('Kaydet', 'Save')`. Resolves at call time (render), so it follows the active language. */
export const L = (trText: string, enText: string): string => (current === 'en' ? enText : trText);
