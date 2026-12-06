import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { KvkkNotice } from './KvkkNotice';
import type { KvkkPageKind } from '../api/pilotClient';

/** Minimal layout for token pages (supplier / customer / guest) — agency branding, no app chrome. */
/** `kvkk` → the agency's KVKK aydınlatma metni link in the footer (rooming, quote, supplier portal, survey). */
export function PublicLayout({ agencyName, title, subtitle, children, kvkk }: { agencyName?: string | null; title: string; subtitle?: ReactNode; children: ReactNode; kvkk?: { kind: KvkkPageKind; token: string } }) {
  const t = useT();
  return (
    <div className="public">
      <header className="public__head">
        <div className="public__brand">
          <span className="public__logo" aria-hidden>{(agencyName ?? 'A').slice(0, 1).toLocaleUpperCase('tr-TR')}</span>
          <span className="public__agency">{agencyName ?? ''}</span>
        </div>
      </header>
      <main className="public__main" id="main">
        <h1 className="public__title">{title}</h1>
        {subtitle ? <div className="public__sub">{subtitle}</div> : null}
        {children}
      </main>
      <footer className="public__foot">
        {kvkk ? <KvkkNotice kind={kvkk.kind} token={kvkk.token} /> : null}
        {t.publicPages.poweredBy}
      </footer>
    </div>
  );
}
