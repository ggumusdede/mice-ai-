import { LANGS, LANG_LABEL, useLang, useT } from '../i18n';

/** Two-button language switch (v0.6 L-1): header of public pages, login, sidebar and the profile sheet. */
export function LanguageSwitch({ className = '' }: { className?: string }) {
  const { lang, setLang } = useLang();
  const t = useT();
  return (
    <div className={`segmented lang-switch ${className}`} role="group" aria-label={t.lang.label} data-testid="lang-switch">
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          className={`segmented__opt ${lang === l ? 'is-active' : ''}`}
          aria-pressed={lang === l}
          lang={l}
          title={LANG_LABEL[l]}
          data-lang={l}
          onClick={() => setLang(l)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
