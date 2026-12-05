import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { GeneratedDocument } from '@mice/shared';
import { api, API_BASE, ApiClientError, errorMessage, openBinary } from '../../api/client';
import { useT } from '../../i18n';
import { relative, staleReason } from '../../lib/format';
import { useToast } from '../../components/Toast';
import { Button, DocStatusPill, ProfitBlock } from '../../components/ui';
import { useProject } from './ProjectContext';
import { useCanSeeFinancials } from '../../lib/visibility';
import { RealizedFxBlock } from '../../components/RealizedFxBlock';

const ENTITY_LABEL: Record<string, string> = {
  projects: 'Proje', service_items: 'Hizmet kalemi', supplier_offers: 'Tedarikçi teklifi', price_history: 'Fiyat geçmişi', rfqs: 'RFQ',
  quotes: 'Müşteri teklifi', quote_lines: 'Teklif satırı', contracts: 'Sözleşme', decisions: 'Karar', message_drafts: 'Mesaj taslağı',
  documents: 'Belge', finance_entries: 'Finans kaydı', tasks: 'Görev', guests: 'Misafir', field_extras: 'Saha ekstra',
  offer_evaluations: 'Değerlendirme', negotiation_rounds: 'Pazarlık turu', inbound_messages: 'Gelen mesaj', public_tokens: 'Paylaşım linki', notifications: 'Bildirim', reservations: 'Rezervasyon', ai_actions: 'Yapay zekâ işlemi',
  surveys: 'Anket', field_issues: 'Saha sorunu', bank_transactions: 'Banka hareketi', consent_events: 'Rıza kaydı', checklist_questions: 'Kontrol listesi sorusu', delegations: 'Vekâlet', rules: 'Kural', suppliers: 'Tedarikçi', customers: 'Müşteri',
};
const ACTION_LABEL: Record<string, string> = { insert: 'eklendi', update: 'güncellendi', delete: 'silindi' };
/** Older audit rows carry the raw user-agent; keep it short. */
function shortDevice(d: string): string {
  if (d.length <= 24) return d;
  if (/iPhone/.test(d)) return 'iPhone';
  if (/iPad/.test(d)) return 'iPad';
  if (/Android/.test(d)) return 'Android';
  if (/Macintosh/.test(d)) return 'Mac';
  if (/Windows/.test(d)) return 'Windows';
  if (/Linux/.test(d)) return 'Linux';
  return d.slice(0, 24) + '…';
}
const ACTOR_LABEL: Record<string, string> = { user: 'Ekip', ai: 'Yapay zekâ', supplier: 'Tedarikçi', customer: 'Müşteri', system: 'Sistem' };

/** Right panel (§15): expected vs realized profit (margin & markup separate), document statuses, recent activity. */
export function SidePanel() {
  const t = useT();
  const { detail, reload } = useProject();
  const toast = useToast();
  const [busyDoc, setBusyDoc] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // Q9: a pricing change cannot be "regenerated" — the quote is revised instead (doc id → quote id)
  const [reviseFor, setReviseFor] = useState<Record<string, string>>({});
  const navigate = useNavigate();
  const [genKind, setGenKind] = useState<'program' | 'rooming_list' | 'pnl'>('program');
  const [genBusy, setGenBusy] = useState(false);
  const canSeeFinancials = useCanSeeFinancials();
  const generate = async () => {
    setGenBusy(true);
    try {
      const doc = await api.projects.generateDocument(detail.project.id, genKind);
      await reload();
      toast(t.project.docGenerated(t.docKind[doc.kind] ?? doc.kind, doc.version));
    } catch (e) {
      toast(errorMessage(e), 'danger');
    } finally {
      setGenBusy(false);
    }
  };

  const regenerate = async (doc: GeneratedDocument) => {
    setBusyDoc(doc.id);
    try {
      await api.documents.regenerate(doc.id);
      await reload();
      toast(t.common.saved);
    } catch (e) {
      const quoteId = e instanceof ApiClientError && e.code === 'QUOTE_REBUILD_REQUIRED' ? (e.details as { quoteId?: string } | undefined)?.quoteId : undefined;
      if (quoteId) {
        setReviseFor((m) => ({ ...m, [doc.id]: quoteId }));
        toast(t.quote.rebuildNeeded);
      } else toast(errorMessage(e), 'danger');
    } finally {
      setBusyDoc(null);
    }
  };

  return (
    <aside className="project__side" aria-label="Proje özeti">
      {canSeeFinancials ? (
        <section className="card card--padded">
          <ProfitBlock title={t.profit.expected} value={detail.profit.expected} />
          <hr className="divider" />
          {/* Q5: evidence-based realized EUR + TL ("—" until a real money movement); legacy EUR block when the API has no realizedFx */}
          {detail.profit.realizedFx !== undefined
            ? <RealizedFxBlock title={t.profit.realized} value={detail.profit.realizedFx} />
            : <ProfitBlock title={t.profit.realized} value={detail.profit.realized} />}
        </section>
      ) : null}

      <section className="card card--padded">
        <h2 className="card__title">{t.project.documents}</h2>
        {detail.documents.length ? (
          <ul className="list">
            {detail.documents.map((d) => (
              <li key={d.id} className="list__row">
                <div>
                  <div>{t.docKind[d.kind] ?? d.kind} <span className="muted small">v{d.version}</span></div>
                  {d.staleReason ? <div className="muted small">{staleReason(d.staleReason)}</div> : <div className="muted small">{relative(d.generatedAt)}</div>}
                </div>
                <div className="list__end">
                  <DocStatusPill status={d.status} />
                  {d.status === 'stale' && reviseFor[d.id] ? (
                    <Button size="sm" variant="secondary" icon="refresh" onClick={() => navigate(`/projeler/${detail.project.id}/quote?revize=${reviseFor[d.id]}`)} aria-label={`${t.quote.revise}: ${t.docKind[d.kind]}`}>
                      {t.quote.revise}
                    </Button>
                  ) : d.status === 'stale' ? (
                    <Button size="sm" variant="ghost" icon="refresh" busy={busyDoc === d.id} onClick={() => void regenerate(d)} aria-label={`${t.project.regenerate}: ${t.docKind[d.kind]}`}>
                      {t.project.regenerate}
                    </Button>
                  ) : d.kind === 'rooming_list' ? (
                    <Button size="sm" variant="ghost" onClick={() => void api.projects.roomingListXlsx(detail.project.id, detail.project.code).catch((e) => toast(errorMessage(e), 'danger'))}>Excel</Button>
                  ) : d.downloadUrl ? (
                    <Button size="sm" variant="ghost" onClick={() => void openBinary(d.downloadUrl!.replace(API_BASE, ''), `${d.kind}-v${d.version}.pdf`).catch((e) => toast(errorMessage(e), 'danger'))}>PDF</Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="muted">—</p>}
        <div className="docgen">
          <label className="sr-only" htmlFor="docgen-kind">{t.project.generateDoc}</label>
          <select id="docgen-kind" className="input input--sm select" value={genKind} onChange={(e) => setGenKind(e.target.value as typeof genKind)}>
            <option value="program">{t.docKind.program}</option>
            <option value="rooming_list">{t.docKind.rooming_list}</option>
            {canSeeFinancials ? <option value="pnl">{t.docKind.pnl}</option> : null}
          </select>
          <Button size="sm" variant="secondary" icon="doc" busy={genBusy} onClick={() => void generate()}>{t.project.generateDoc}</Button>
        </div>
      </section>

      <section className="card card--padded">
        <h2 className="card__title">{t.project.activity}</h2>
        {detail.recentActivity.length ? (
          <ol className="timeline">
            {detail.recentActivity.slice(0, showAll ? 12 : 4).map((a) => (
              <li key={a.id} className={`timeline__item timeline__item--${a.actorType}`}>
                <span className="timeline__dot" aria-hidden />
                <div>
                  <div className="small">
                    <strong>{ACTOR_LABEL[a.actorType] ?? a.actorType}</strong> · {ENTITY_LABEL[a.entity] ?? a.entity} {ACTION_LABEL[a.action] ?? a.action}
                  </div>
                  <div className="muted small">{relative(a.at)}{a.device ? ` · ${shortDevice(a.device)}` : ''}</div>
                </div>
              </li>
            ))}
          </ol>
        ) : <p className="muted">—</p>}
        {!showAll && detail.recentActivity.length > 4 ? (
          <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>Daha fazla göster</Button>
        ) : null}
      </section>
    </aside>
  );
}
