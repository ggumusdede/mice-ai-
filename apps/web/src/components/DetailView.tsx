import type { ReactNode } from 'react';
import { L, defineDict, getLocale } from '../i18n';
import { date, eur, humanizeKey, num, pct } from '../lib/format';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const FRACTION_KEY = /(margin|markup|rate|advantage|pct|percent|confidence|share)$/i;
const MONEY_KEY = /(eur|amount|price|cost|sale|total|profit|penalty)$/i;

/** Known labels for decision.detail keys; unknown keys are humanized. */
const LABELS_TR: Record<string, string> = {
  // PRD v0.5 §20 kurallar A
  enteredBy: 'Giren', perItemLimitTry: 'Kalem limiti', perProjectLimitTry: 'Proje limiti', projectTotalBeforeTry: 'Projedeki önceki ekstralar',
  type: 'Tür', fx: 'Kur', source: 'Kaynak', date: 'Tarih', rule: 'Kural', penalty: 'Ceza', baseAmount: 'Esas tutar', daysBefore: 'Etkinliğe kalan gün', baseCurrency: 'Para birimi', rateDate: 'Kur tarihi', rateSource: 'Kur kaynağı', items: 'Kalemler',
  markupStatus: 'Markup durumu (renk)', markupReason: 'Hedef altı gerekçesi', fxBufferSuggestion: 'Kur payı önerisi', compliance: 'Müşteri uyum kuralları', complianceWarnings: 'Müşteri kuralı uyarısı',
  currencySelection: 'Para birimi seçimi', parts: 'Para birimi parçaları', band: 'Renk', belowTarget: 'Hedefin altında', target: 'Hedef',
  applied: 'Uygulandı', labels: 'Nedenler', bankSpreadPct: 'Banka farkı', bufferPct: 'Kur payı', estimate: 'Ceza hesabı', supplierPenaltyTotal: 'Tedarikçi cezası',
  chargeAmountRequired: 'Tutarı yönetici yazar', customerHasNoCancellationClause: 'Teklifte iptal maddesi yok', unverified: 'Doğrulanmamış takvim',
  worstMove: 'Kur hareketi', plannedProfit: 'Planlanan kâr', currentProfit: 'Güncel kâr', selfApproverId: 'Kendisi onaylar', projectedMarkup: 'Proje markup', approvalRouting: 'Onay', volumeNote: 'Hacim argümanı',
  costEur: 'Alış', saleEur: 'Satış', profitEur: 'Kâr', margin: 'Marj (Kâr ÷ Satış)', markup: 'Markup (Kâr ÷ Alış)',
  targetMarginMin: 'Hedef min. marj', amountEur: 'Tutar (EUR)', amountTry: 'Tutar (TL)', supplierName: 'Tedarikçi',
  customerName: 'Müşteri', optionUntil: 'Opsiyon', violations: 'Kural dışı maddeler', blockReasons: 'Bloklanma nedenleri',
  reasons: 'Gerekçeler', evidence: 'Dayanak veri', riskEur: 'Risk tutarı', conditionRiskEur: 'Koşul riski',
  prepaymentRate: 'Ön ödeme oranı', depositRate: 'Kapora oranı', dueDate: 'Vade', invoiceNo: 'Fatura no',
  actionType: 'İş türü', consecutiveClean: 'Düzeltmesiz seri', threshold: 'Eşik', question: 'Soru', eventType: 'Etkinlik tipi',
  to: 'Alıcı', subject: 'Konu', body: 'Mesaj', diff: 'Farklar', suppliers: 'Tedarikçiler', userName: 'Kişi', reason: 'Gerekçe',
  advantage: 'Avantaj', pax: 'Kişi', startDate: 'Başlangıç', endDate: 'Bitiş', options: 'Seçenekler', title: 'Başlık', totals: 'Toplamlar', optionNo: 'Seçenek no', lines: 'Kalemler', vatEur: 'KDV', accommodationTaxEur: 'Konaklama vergisi', grandTotal: 'Genel toplam', grandTotalEur: 'Genel toplam',
  confidence: 'Güven', field: 'Alan', label: 'Alan', contractValue: 'Sözleşme', quoteValue: 'Teklif', message: 'Açıklama',
  proposedValue: 'Önerilen değer', currentValue: 'Mevcut değer', sampleSize: 'Veri noktası', scope: 'Kapsam', key: 'Kural',
  suggestionKind: 'Öneri türü', months: 'Aylar', tierIndex: 'Kademe no', minAdvantage: 'Min. avantaj', reminderHours: 'Hatırlatma (saat)',
  callTaskHours: 'Telefon görevi (saat)', supplierSeasonMarkups: 'Tedarikçi/sezon markup', supplierRfqHours: 'Tedarikçi RFQ süreleri',
  severity: 'Önem', status: 'Durum', currency: 'Para birimi', totalAmount: 'Toplam tutar', diffInfo: 'Farklar', supplierPrepaymentRate: 'Tedarikçi ön ödeme', customerDepositRate: 'Müşteri kaporası', note: 'Not', itemId: 'Kalem', lowFields: 'Emin olunmayan alanlar', fieldConfidence: 'Alan güvenleri', extractionConfidence: 'Okuma güveni', lowConfidence: 'Düşük güven', round: 'Tur', arguments: 'Argümanlar', quoteVersion: 'Teklif sürümü', overrideReason: 'Aralık dışı gerekçesi', fullName: 'Ad soyad', duplicates: 'Olası mükerrer', supplierNames: 'Tedarikçiler', deadlineHours: 'Yanıt süresi (saat)', projectExtrasTry: 'Projede ekstra toplamı (TL)', description: 'Açıklama', name: 'Ad', score: 'Skor',
};
const LABELS_EN: Record<string, string> = {
  // PRD v0.5 §20 kurallar A
  enteredBy: 'Entered by', perItemLimitTry: 'Per-item limit', perProjectLimitTry: 'Per-project limit', projectTotalBeforeTry: 'Earlier extras on the project',
  type: 'Type', fx: 'FX rate', source: 'Source', date: 'Date', rule: 'Rule', penalty: 'Penalty', baseAmount: 'Base amount', daysBefore: 'Days before the event', baseCurrency: 'Currency', rateDate: 'Rate date', rateSource: 'Rate source', items: 'Items',
  markupStatus: 'Markup status (colour)', markupReason: 'Below-target reason', fxBufferSuggestion: 'FX buffer suggestion', compliance: 'Customer compliance rules', complianceWarnings: 'Customer rule warning',
  currencySelection: 'Currency selection', parts: 'Currency parts', band: 'Colour', belowTarget: 'Below target', target: 'Target',
  applied: 'Applied', labels: 'Reasons', bankSpreadPct: 'Bank spread', bufferPct: 'FX buffer', estimate: 'Penalty calculation', supplierPenaltyTotal: 'Supplier penalty',
  chargeAmountRequired: 'Admin enters the amount', customerHasNoCancellationClause: 'No cancellation clause in the quote', unverified: 'Unverified schedule',
  worstMove: 'FX movement', plannedProfit: 'Planned profit', currentProfit: 'Current profit', selfApproverId: 'Self-approves', projectedMarkup: 'Project markup', approvalRouting: 'Approval', volumeNote: 'Volume argument',
  costEur: 'Cost', saleEur: 'Sale', profitEur: 'Profit', margin: 'Margin (profit ÷ sale)', markup: 'Markup (profit ÷ cost)',
  targetMarginMin: 'Target min. margin', amountEur: 'Amount (EUR)', amountTry: 'Amount (TRY)', supplierName: 'Supplier',
  customerName: 'Customer', optionUntil: 'Option', violations: 'Out-of-rule clauses', blockReasons: 'Blocking reasons',
  reasons: 'Reasons', evidence: 'Supporting data', riskEur: 'Risk amount', conditionRiskEur: 'Condition risk',
  prepaymentRate: 'Prepayment rate', depositRate: 'Deposit rate', dueDate: 'Due date', invoiceNo: 'Invoice no.',
  actionType: 'Work type', consecutiveClean: 'Streak without corrections', threshold: 'Threshold', question: 'Question', eventType: 'Event type',
  to: 'Recipient', subject: 'Subject', body: 'Message', diff: 'Differences', suppliers: 'Suppliers', userName: 'Pax', reason: 'Reason',
  advantage: 'Advantage', pax: 'Pax', startDate: 'Start', endDate: 'End', options: 'Options', title: 'Title', totals: 'Totals', optionNo: 'Option no.', lines: 'Items', vatEur: 'VAT', accommodationTaxEur: 'Accommodation tax', grandTotal: 'Grand total', grandTotalEur: 'Grand total',
  confidence: 'Confidence', field: 'Field', label: 'Field', contractValue: 'Contract', quoteValue: 'Quote', message: 'Description',
  proposedValue: 'Proposed value', currentValue: 'Current value', sampleSize: 'Data points', scope: 'Scope', key: 'Rule',
  suggestionKind: 'Suggestion type', months: 'Months', tierIndex: 'Tier no.', minAdvantage: 'Min. advantage', reminderHours: 'Reminder (hours)',
  callTaskHours: 'Call task (hours)', supplierSeasonMarkups: 'Supplier / season markup', supplierRfqHours: 'Supplier RFQ times',
  severity: 'Severity', status: 'Status', currency: 'Currency', totalAmount: 'Total amount', diffInfo: 'Differences', supplierPrepaymentRate: 'Supplier prepayment', customerDepositRate: 'Customer deposit', note: 'Note', itemId: 'Item', lowFields: 'Uncertain fields', fieldConfidence: 'Field confidence', extractionConfidence: 'Reading confidence', lowConfidence: 'Low confidence', round: 'Round', arguments: 'Arguments', quoteVersion: 'Quote version', overrideReason: 'Out-of-range reason', fullName: 'Full name', duplicates: 'Possible duplicates', supplierNames: 'Suppliers', deadlineHours: 'Response time (hours)', projectExtrasTry: 'Extras total on the project (TRY)', description: 'Description', name: 'Name', score: 'Score',
};
const LABELS = defineDict(LABELS_TR, LABELS_EN);

/** Common enum values that show up inside decision details. */
const VALUE_LABELS_TR: Record<string, string> = {
  green: 'Yeşil', light_yellow: 'Açık sarı', yellow: 'Sarı', red: 'Kırmızı', split: 'Bölünmüş', single: 'Tek para birimi',
  supplier_season_markup: 'Tedarikçi × sezon markup', markup_tier: 'Markup kademesi', rfq_hours: 'RFQ takip süreleri',
  supplier_rfq_hours: 'Tedarikçiye özel RFQ süreleri', target_margin: 'Hedef marj', customer_option_days: 'Müşteri opsiyon süresi',
  supplierSeasonMarkups: 'Tedarikçi/sezon markup', supplierRfqHours: 'Tedarikçi RFQ süreleri', markupTiers: 'Markup kademeleri',
  targetMarginMin: 'Hedef minimum marj', rfqReminderHours: 'RFQ hatırlatma (saat)', customerOptionBusinessDays: 'Müşteri opsiyonu (iş günü)',
  volume: 'Hacim (grup büyüklüğü / gelecek iş)', relationship: 'Uzun vadeli ilişki', flexible_dates: 'Esnek tarih', payment_ease: 'Ödeme kolaylığı',
  proposed: 'Önerildi', verified: 'Doğrulandı', none: 'Yok', missing: 'Yok', cancellation: 'İptal', pax_drop: 'Kişi sayısı düşüşü',
  accredited: 'Akredite', candidate: 'Aday', passive: 'Pasif', error: 'Hata', warning: 'Uyarı', info: 'Bilgi', critical: 'Kritik',
};
const VALUE_LABELS_EN: Record<string, string> = {
  green: 'Green', light_yellow: 'Light yellow', yellow: 'Yellow', red: 'Red', split: 'Split', single: 'Single currency',
  supplier_season_markup: 'Supplier × season markup', markup_tier: 'Markup tier', rfq_hours: 'RFQ follow-up times',
  supplier_rfq_hours: 'Supplier-specific RFQ times', target_margin: 'Target margin', customer_option_days: 'Customer option period',
  supplierSeasonMarkups: 'Supplier / season markup', supplierRfqHours: 'Supplier RFQ times', markupTiers: 'Markup tiers',
  targetMarginMin: 'Target minimum margin', rfqReminderHours: 'RFQ reminder (hours)', customerOptionBusinessDays: 'Customer option (business days)',
  volume: 'Volume (group size / future business)', relationship: 'Long-term relationship', flexible_dates: 'Flexible dates', payment_ease: 'Payment ease',
  proposed: 'Proposed', verified: 'Verified', none: 'None', missing: 'None', cancellation: 'Cancellation', pax_drop: 'Pax drop',
  accredited: 'Accredited', candidate: 'Candidate', passive: 'Inactive', error: 'Error', warning: 'Warning', info: 'Info', critical: 'Critical',
};
const VALUE_LABELS = defineDict(VALUE_LABELS_TR, VALUE_LABELS_EN);

export function labelFor(key: string): string {
  return LABELS[key] ?? humanizeKey(key);
}

interface EvidenceColumn { key: string; label: string; format?: 'pct' | 'eur' | 'date' | 'hours' | 'days' | 'number' | 'text' }
interface Evidence { columns: EvidenceColumn[]; rows: Record<string, unknown>[]; truncated?: number; summary?: Record<string, unknown> }

export function isEvidence(v: unknown): v is Evidence {
  return !!v && typeof v === 'object' && Array.isArray((v as Evidence).columns) && Array.isArray((v as Evidence).rows);
}

function evidenceCell(c: EvidenceColumn, v: unknown): ReactNode {
  if (v === null || v === undefined || v === '') return <span className="muted">—</span>;
  if (typeof v === 'number') {
    switch (c.format) {
      case 'pct': return pct(v);
      case 'eur': return eur(v);
      case 'hours': return L(`${num(v)} sa`, `${num(v)} h`);
      case 'days': return L(`${num(v)} iş günü`, `${num(v)} business days`);
      default: return num(v);
    }
  }
  if (typeof v === 'boolean') return v ? L('Evet', 'Yes') : L('Hayır', 'No');
  if (c.format === 'date' && typeof v === 'string' && ISO_DATE.test(v)) return date(v);
  return String(v);
}

/** §16.5 "Her öneri dayandığı veriyi gösterir": the data points behind a rule suggestion, as a labelled table. */
export function EvidenceTable({ evidence }: { evidence: Evidence }) {
  const total = evidence.rows.length + (evidence.truncated ?? 0);
  return (
    <div className="evidence">
      <div className="table-wrap">
        <table className="table table--compact">
          <caption className="muted small">{total} {L('veri noktası', 'data points')}{evidence.truncated ? L(` (ilk ${evidence.rows.length} gösteriliyor)`, ` (showing the first ${evidence.rows.length})`) : ''}</caption>
          <thead><tr>{evidence.columns.map((c) => <th key={c.key} scope="col" className={c.format && c.format !== 'text' && c.format !== 'date' ? 'num' : undefined}>{c.label}</th>)}</tr></thead>
          <tbody>
            {evidence.rows.map((row, i) => (
              <tr key={i}>
                {evidence.columns.map((c) => <td key={c.key} className={c.format && c.format !== 'text' && c.format !== 'date' ? 'num' : undefined}>{evidenceCell(c, row[c.key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {evidence.summary && Object.keys(evidence.summary).length ? <DetailView data={evidence.summary} nested /> : null}
    </div>
  );
}

export function formatValue(key: string, v: unknown): ReactNode {
  if (v === null || v === undefined || v === '') return <span className="muted">—</span>;
  if (isEvidence(v)) return <EvidenceTable evidence={v} />;
  if (typeof v === 'boolean') return v ? L('Evet', 'Yes') : L('Hayır', 'No');
  if (typeof v === 'number') {
    if (FRACTION_KEY.test(key) && Math.abs(v) <= 1.5) return pct(v);
    if (/try$/i.test(key)) return new Intl.NumberFormat(getLocale(), { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }).format(v);
    if (MONEY_KEY.test(key)) return eur(v);
    return num(v);
  }
  if (typeof v === 'string') {
    if (VALUE_LABELS[v]) return VALUE_LABELS[v];
    if (ISO_DATE.test(v)) return date(v, v.length > 10 ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' } : undefined);
    return <span className="pre-line">{v}</span>;
  }
  if (Array.isArray(v)) {
    if (!v.length) return <span className="muted">—</span>;
    if (v.every((x) => typeof x !== 'object' || x === null)) {
      return (
        <ul className="bullets">
          {v.map((x, i) => <li key={i}>{formatValue(key, x)}</li>)}
        </ul>
      );
    }
    // Rows that themselves contain objects/arrays (e.g. quote options with nested totals) can't be read as a table on a
    // phone: render them as stacked cards — the item's name as the card title, the rest as aligned label/value rows.
    const complex = v.some((x) => x && typeof x === 'object' && Object.values(x as Record<string, unknown>).some((y) => y !== null && typeof y === 'object'));
    if (complex) {
      return (
        <div className="dv-cards">
          {v.map((row, i) => {
            const r = (row ?? {}) as Record<string, unknown>;
            const titleKey = ['title', 'name', 'description', 'label'].find((k) => typeof r[k] === 'string' && r[k]);
            const rest = Object.fromEntries(Object.entries(r).filter(([k]) => k !== titleKey && !(titleKey && k === 'optionNo')));
            return (
              <section key={i} className="dv-card">
                <h4 className="dv-card__title">{titleKey ? String(r[titleKey]) : `${labelFor(key)} ${i + 1}`}</h4>
                <DetailView data={rest} flat />
              </section>
            );
          })}
        </div>
      );
    }
    const cols = Array.from(new Set(v.flatMap((x) => (x && typeof x === 'object' ? Object.keys(x) : []))))
      .filter((c) => !(/(^id|Id)$/.test(c) && v.every((x) => isUuidish((x as Record<string, unknown>)?.[c]))))
      // names first (who / what), then the figures
      .sort((a, b) => (LEAD_COLS.indexOf(a) + 1 || 99) - (LEAD_COLS.indexOf(b) + 1 || 99))
      .slice(0, 6);
    return (
      <div className="table-wrap">
        <table className="table table--compact">
          <thead><tr>{cols.map((c) => <th key={c} scope="col">{labelFor(c)}</th>)}</tr></thead>
          <tbody>
            {v.map((row, i) => (
              <tr key={i}>
                {cols.map((c) => <td key={c}>{formatValue(c, (row as Record<string, unknown>)?.[c])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (typeof v === 'object') return <DetailView data={v as Record<string, unknown>} nested />;
  return String(v);
}

const LEAD_COLS = ['supplierName', 'customerName', 'userName', 'fullName', 'name', 'title', 'description', 'label', 'field'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuidish(v: unknown): boolean {
  if (typeof v === 'string') return UUID.test(v);
  if (Array.isArray(v)) return v.length > 0 && v.every((x) => typeof x === 'string' && UUID.test(x));
  return v === null;
}

/** Machine flags / codes that only steer the card (e.g. `type: 'cancellation_penalty'`, `impact: true`) — not for the decider. */
function isTechnical(k: string, v: unknown): boolean {
  if (k === 'impact' || k === 'chargeAmountRequired') return typeof v === 'boolean';
  if (k === 'type') return typeof v === 'string' && !VALUE_LABELS[v] && /^[a-z]+(_[a-z]+)+$/.test(v);
  return false;
}

/** Generic, readable rendering of Decision.detail (Record<string, unknown>). */
export function DetailView({ data, nested = false, flat = false }: { data: Record<string, unknown>; nested?: boolean; flat?: boolean }) {
  // internal UUID references (userId, supplierIds, …) mean nothing to the decider
  let entries = Object.entries(data ?? {}).filter(([k, v]) => !(/(^id|Id|Ids)$/.test(k) && isUuidish(v)) && !isTechnical(k, v));
  // `flat`: lift plain nested objects (e.g. totals) into this list so a card reads as one aligned column of figures
  if (flat) {
    entries = entries.flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) && !isEvidence(v) ? Object.entries(v as Record<string, unknown>) : [[k, v]]));
  }
  if (!entries.length) return null;
  return (
    <dl className={`kv ${nested ? 'kv--nested' : ''} ${flat ? 'kv--figures' : ''}`}>
      {entries.map(([k, v]) => {
        const block = (Array.isArray(v) && v.some((x) => x !== null && typeof x === 'object')) || (!!v && typeof v === 'object' && !Array.isArray(v));
        return (
          <div key={k} className={`kv__row ${block ? 'kv__row--block' : ''} ${typeof v === 'number' ? 'kv__row--num' : ''}`}>
            <dt>{labelFor(k)}</dt>
            <dd>{formatValue(k, v)}</dd>
          </div>
        );
      })}
    </dl>
  );
}
