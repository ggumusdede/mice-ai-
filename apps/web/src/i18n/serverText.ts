// v0.6 L-2: English rendering of texts the SERVER builds from templates (decision-inbox card titles, project alerts, card button
// labels). The server keeps sending the Turkish sentence (`summary` / `message` / `primaryActionLabel`, unchanged) and, additively, a
// stable `titleKey` + `titleParams`; in English the web renders by key. Unknown keys fall back to the server text. Model-written
// free text (AI notes, drafted messages) is never translated here.
import { getLang, getLocale } from './lang';
import type { StaleReasonInfo } from '@mice/shared';

type P = Record<string, string | number>;
const s = (p: P, k: string) => String(p[k] ?? '');
const n = (v: unknown) => Number(v ?? 0).toLocaleString(getLocale());
const BAND_EN: Record<string, string> = { green: 'green', light_yellow: 'light yellow', yellow: 'yellow', red: 'red' };
const ordinal = (k: number) => (k === 2 ? '2nd' : k === 3 ? '3rd' : '1st');

const TITLES: Record<string, (p: P) => string> = {
  'automation.demoted': (p) => `Automation rolled back: ${s(p, 'action')} is back in approval mode`,
  'automation.promote': (p) => `"${s(p, 'action')}" was approved ${s(p, 'count')} times without edits. Should I do it automatically from now on?`,
  'audit.sample': (p) => `Sample audit: ${p.innerKey ? decisionTitleByKey(String(p.innerKey), p) ?? '' : ''}`,
  'closing.low_supplier_score': (p) => `${s(p, 'name')}: performance score ${s(p, 'score')} (threshold ${s(p, 'threshold')}) — the accreditation decision is yours`,
  'closing.checklist_question': (p) => `New checklist question: "${s(p, 'question')}"`,
  'closing.overdue': (p) => `${s(p, 'code')}: 30 days have passed since the event ended and the financial closing is not done`,
  'contract.diffs': (p) => `${s(p, 'code')}: ${s(p, 'count')} differences in the ${s(p, 'supplier')} contract — signing is blocked until the contract is clean`,
  'contract.condition_risk': (p) => `${s(p, 'code')}: mutual condition risk ${n(p.amount)} ${s(p, 'currency')}`,
  'contract.approve': (p) => `${s(p, 'code')}: ${s(p, 'supplier')} contract is clean — approve for signing`,
  'contract.amendment_margin': (p) => `${s(p, 'code')}: margin fell below target after the amendment (${s(p, 'margin')}%)`,
  'finance.payment_approval': (p) => `${p.deposit ? 'DEPOSIT-FIRST EXCEPTION — ' : ''}${s(p, 'code')}: payment approval — ${s(p, 'supplier')} ${n(p.amount)} ${s(p, 'currency')}${p.due ? ` (due ${s(p, 'due')})` : ''}`,
  'finance.bank_match': (p) => `Bank transaction ${s(p, 'date')} ${n(p.amount)} ${s(p, 'currency')} → ${s(p, 'ref')} (confidence ${s(p, 'confidence')}%)`,
  'finance.unbilled': (p) => `Unbilled payment open for 7 days: ${s(p, 'amount')} ${s(p, 'currency')} — ${s(p, 'description')}`,
  'import.accredit': (p) => `Accredit ${s(p, 'name')}? (initial data load)`,
  'supplier.accredit': (p) => `Accredit ${s(p, 'name')}?`,
  'intake.assign': (p) => `${s(p, 'code')}: assign ${s(p, 'name')}?`,
  'offer.low_confidence': (p) => `${s(p, 'supplier') || 'Supplier'} offer was read with low confidence (${s(p, 'confidence')}%) — please verify`,
  'offer.negotiation': (p) => `${s(p, 'code')}: ${s(p, 'supplier')} — negotiation message, round ${s(p, 'round')}`,
  'ops.field_extra_limit': (p) => `${s(p, 'code')}: field extra ${n(p.amount)} TRY — limit exceeded (${s(p, 'description')})`,
  'ops.margin_below': (p) => `${s(p, 'code')}: margin after the change to "${s(p, 'description')}" is ${s(p, 'margin')}% — below target`,
  'settings.base_currency': (p) => `Main currency ${s(p, 'from')} → ${s(p, 'to')} (new projects only)`,
  'rfq.send': (p) => `${s(p, 'code')}: RFQ to ${s(p, 'count')} suppliers for ${s(p, 'item')}`,
  'rfq.reminder': (p) => `${s(p, 'code')}: ${s(p, 'supplier')} has not replied for 24 hours — reminder`,
  'proc.release_notice': (p) => `${s(p, 'ref')}: ${s(p, 'supplier')} release notice (${s(p, 'rooms')} rooms)`,
  'proc.option_extension': (p) => `${s(p, 'code')}: ${s(p, 'supplier')} option ${s(p, 'date')} — extension request`,
  'proc.release_due': (p) => `${s(p, 'code') || 'Block'}: ${s(p, 'supplier')} release ${s(p, 'date')} (T-${s(p, 'days')}) — ${s(p, 'rooms')} unsold rooms; estimated penalty if you hold ${n(p.penalty)} ${s(p, 'currency')}`,
  'proc.option_expiring': (p) => `${s(p, 'code')}: ${s(p, 'supplier')} ${ordinal(Number(p.rank))} option ends on ${s(p, 'date')} (T-${s(p, 'days')}) — extend / release / confirm`,
  'team.template': (p) => `${s(p, 'code')}: ${s(p, 'label')}`,
  'team.payment_reminder': (p) => (p.stage === 'admin'
    ? `${s(p, 'code')}: payment overdue for ${s(p, 'days')} days — admin reminder (${s(p, 'amount')}, due ${s(p, 'dueDate')})`
    : `${s(p, 'code')}: payment reminder (${s(p, 'amount')}, due ${s(p, 'dueDate')})`),
  'rules.penalty': (p) => `${s(p, 'code')}: ${p.type === 'cancellation' ? `customer cancellation (${s(p, 'days')} days before)` : `guest count ${s(p, 'oldPax')} → ${s(p, 'newPax')}`} — supplier penalty ${n(p.amount)} ${s(p, 'currency')}. You enter the amount to pass on to the customer.`,
  'rules.negotiation_autonomy': (p) => `${s(p, 'name')}: ${s(p, 'clean')} negotiation drafts approved without edits — may they approve negotiation messages themselves?`,
  'fx.drift': (p) => `${s(p, 'code')}: rate ${s(p, 'pair')} is ${s(p, 'move')}% above the quote rate — project profit ${n(p.planned)} → ${n(p.current)} ${s(p, 'currency')}`,
  'quote.validity': (p) => `${s(p, 'customer')}: "${s(p, 'title')}" ${p.stage === 'expired' ? 'has expired' : `expires on ${s(p, 'date')}`} — send a new one`,
  'followup.quote': (p) => `${s(p, 'code')}: quote follow-up (${p.reason === 'option_expiring' ? 'option expiring' : 'no reply'})`,
  'message.approval': (p) => `Message approval: ${s(p, 'subject')}`,
  'post.spend_summary': (p) => `${s(p, 'code')}: spend summary for the customer`,
  'post.post_event_thanks': (p) => `${s(p, 'code')}: post-event thank-you + 3-question survey`,
  'post.recurring_event': (p) => `${s(p, 'code')}: recurring event (${s(p, 'date')}) — first-conversation draft for the customer`,
  'quote.approval': (p) => {
    let opts: { title: string; sale: number; markup: number; band: string; parts: string }[] = [];
    try { opts = JSON.parse(s(p, 'options')); } catch { /* keep empty */ }
    const money = (v: number) => { try { return new Intl.NumberFormat(getLocale(), { style: 'currency', currency: s(p, 'currency') || 'EUR', maximumFractionDigits: 0 }).format(v); } catch { return n(v); } };
    return `${s(p, 'code')} v${s(p, 'version')}${p.revision ? ' (revision of an accepted quote — the customer will approve again)' : ''}: ${opts.map((o) => `${o.title} ${money(o.sale)} (markup ${o.markup}% ${BAND_EN[o.band] ?? o.band}${o.parts ? `; ${o.parts}` : ''})`).join(' · ')}`;
  },
};

function decisionTitleByKey(key: string, p: P): string | null {
  const f = TITLES[key];
  if (!f) return null;
  try { return f(p); } catch { return null; }
}

/** Template keys the server may send (guard: serverText.test.ts scans apps/api/src for every `titleKey`). */
export const DECISION_TITLE_KEYS_EN: string[] = Object.keys(TITLES);

/** The card title in the UI language: English by `titleKey` + `titleParams`, otherwise the server's Turkish `summary`. */
export function decisionSummary(d: { summary: string; titleKey?: string; titleParams?: P }): string {
  if (getLang() !== 'en' || !d.titleKey) return d.summary;
  return decisionTitleByKey(d.titleKey, d.titleParams ?? {}) ?? d.summary;
}

/** Card button labels the server sets (Turkish `primaryActionLabel`); unknown / dynamic labels pass through. */
const ACTION_LABEL_EN: Record<string, string> = {
  'Face ID ile onayla': 'Approve with Face ID', 'Gerekçeyle aç': 'Open with a reason', 'Revizyon talebini gönder': 'Send revision request',
  'Riski kabul et': 'Accept the risk', 'Akredite et': 'Accredit', 'Otomatiğe al': 'Automate', 'RFQ gönder': 'Send RFQ',
  'Pazarlık mesajını onayla': 'Approve negotiation message', 'Mesajı onayla': 'Approve message', 'Atamayı onayla': 'Approve assignment',
  'Listeye ekle': 'Add to list', 'Kuralı uygula': 'Apply rule', 'Doğrula': 'Verify', 'Anladım': 'Got it', 'Bildirimi gönder': 'Send notice',
  'Doğru': 'Correct', 'Eşleştir': 'Match', 'Gördüm': 'Seen', 'Hatırlatmayı gönder': 'Send reminder', 'Kapanışa git': 'Go to closing',
  'Onayla ve gönder': 'Approve and send', 'Takip mesajını gönder': 'Send follow-up message', 'Uzatma talebi hazırla': 'Prepare extension request',
  'Uzatma talebini gönder': 'Send extension request', 'Yazdığım tutarı yansıt': 'Pass on the amount I entered', 'Yetkiyi ver': 'Grant authority',
  'İncele': 'Review', 'Taslağı gönder': 'Send draft', 'Teşekkürü gönder': 'Send thank-you', 'Özeti gönder': 'Send summary',
};
export function decisionActionLabel(label: string): string {
  if (getLang() !== 'en') return label;
  const rooms = /^(\d+) odayı release et$/.exec(label);
  if (rooms) return `Release ${rooms[1]} rooms`;
  return ACTION_LABEL_EN[label] ?? label;
}

export interface AlertLike { code: string; message: string; params?: P }
/** Project alerts built by the server (code + params, additive). `staleText` renders the structured staleness reason. */
export function projectAlertEn(a: AlertLike): string | null {
  const p = a.params;
  if (!p) return null;
  switch (a.code) {
    case 'CANDIDATE_SUPPLIER': return `${s(p, 'name')} is a candidate supplier — accreditation is required before presenting to the customer`;
    case 'OFFER_NEEDS_REVIEW': return `${s(p, 'item')}: low-confidence offer reading needs verification`;
    case 'OPTION_EXPIRING': return `${s(p, 'item')}: supplier option ${s(p, 'date')}`;
    default: return null;
  }
}

/** DOCUMENT_STALE alert params → the structured staleness reason. */
export function staleInfoFromParams(p: P | undefined): StaleReasonInfo | null {
  if (!p || !p.staleKind) return null;
  return {
    kind: p.staleKind as StaleReasonInfo['kind'], entity: s(p, 'entity'), fields: s(p, 'fields').split(',').filter(Boolean),
    ...(p.from != null ? { from: s(p, 'from') } : {}), ...(p.to != null ? { to: s(p, 'to') } : {}), ...(p.part ? { part: s(p, 'part') } : {}),
  };
}
