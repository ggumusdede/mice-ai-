// PRD v0.5 §20.10 etkinlik sonrası + §20.11 kapsam (program, yurt dışı, IATA) — pure rules.
import type { ForeignServiceTaxRule, IataStatus } from '@mice/shared';

const DAY = 86_400_000;
const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Calendar months added to an ISO date; the day is clamped to the month's length (31 Jan + 1 ay = 28/29 Şubat). */
export function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// ------------------------------------------------------------------ §20.10 teşekkür + anket (event end + N days)
/** Due date of the thank-you + survey card; null when the event has no date or the rule is off (0). */
export function postEventThanksDueOn(endDate: string | null, delayDays: number): string | null {
  if (!endDate || !(delayDays > 0)) return null;
  return addDays(endDate, Math.round(delayDays));
}
export function postEventThanksDue(i: { endDate: string | null; delayDays: number; today: string; alreadyCreated: boolean; outcome: string }): boolean {
  if (i.alreadyCreated || !['won', 'closed'].includes(i.outcome)) return false;
  const due = postEventThanksDueOn(i.endDate, i.delayDays);
  return !!due && i.today >= due;
}

// ------------------------------------------------------------------ §20.10 tekrar eden etkinlik
/** Next period start after `today` for an event repeating every `recurrenceMonths` months from `startDate`. */
export function nextPeriodStart(startDate: string, recurrenceMonths: number, today: string): string | null {
  if (!(recurrenceMonths > 0)) return null;
  let k = 1;
  let next = addMonthsIso(startDate, recurrenceMonths);
  while (next <= today && k < 400) next = addMonthsIso(startDate, recurrenceMonths * ++k);
  return next;
}
export interface RecurringReminder { nextStart: string; dueOn: string; due: boolean }
/** Reminder `leadMonths` before the next period (rule recurringEventReminderMonths, 3–4 ay). Once per period (remindedFor). */
export function recurringReminder(i: { recurring: boolean; startDate: string | null; recurrenceMonths: number | null; leadMonths: number; today: string; remindedFor: string | null }): RecurringReminder | null {
  if (!i.recurring || !i.startDate || !i.recurrenceMonths) return null;
  const nextStart = nextPeriodStart(i.startDate, i.recurrenceMonths, i.today);
  if (!nextStart) return null;
  const dueOn = addMonthsIso(nextStart, -Math.max(0, Math.round(i.leadMonths)));
  return { nextStart, dueOn, due: i.today >= dueOn && i.remindedFor !== nextStart };
}

// ------------------------------------------------------------------ §20.10 müşteri harcama özeti — sızıntı koruması
/** Key fragments that must NEVER appear in anything the customer receives (alış / kâr / marj / markup / komisyon). */
export const CUSTOMER_FORBIDDEN_KEY = /(cost|profit|margin|markup|purchase|commission|supplier|alis|alış|kar\b|kâr|buffer|fx)/i;

/** Every object key in a value (deep). */
export function deepKeys(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) deepKeys(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); deepKeys(x, out); }
  return out;
}
/** Keys outside the whitelist or matching the forbidden pattern (empty = safe to show the customer). */
export function leakedKeys(v: unknown, allowed: readonly string[]): string[] {
  const ok = new Set(allowed);
  return [...new Set(deepKeys(v).filter((k) => !ok.has(k) || CUSTOMER_FORBIDDEN_KEY.test(k)))];
}

// ------------------------------------------------------------------ §20.11 program
export interface SessionLike { id: string; day: string; start: string; end: string; room: string | null; personIds: string[]; status?: string; title?: string }
export interface PersonLike { id: string; fullName: string; role: string; travelItemId: string | null; accommodationItemId: string | null; status?: string }
const toMin = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const overlaps = (a: SessionLike, b: SessionLike) => a.day === b.day && toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);

/** Gentle warnings (never blocks): room double-booked, person in two sessions at once, session outside event dates,
 *  speaker / moderator without travel or accommodation item linked. */
export function programWarnings(sessions: SessionLike[], people: PersonLike[], event: { startDate: string | null; endDate: string | null }): { code: string; message: string; sessionId?: string; personId?: string }[] {
  const out: { code: string; message: string; sessionId?: string; personId?: string }[] = [];
  const live = sessions.filter((s) => (s.status ?? 'active') === 'active').sort((a, b) => (a.day + a.start).localeCompare(b.day + b.start));
  const name = new Map(people.map((p) => [p.id, p.fullName]));
  for (let i = 0; i < live.length; i++) {
    const s = live[i];
    if (event.startDate && (s.day < event.startDate || s.day > (event.endDate ?? event.startDate))) {
      out.push({ code: 'SESSION_OUTSIDE_EVENT', message: `"${s.title ?? s.start}" etkinlik tarihleri dışında (${s.day})`, sessionId: s.id });
    }
    for (let j = i + 1; j < live.length; j++) {
      const t = live[j];
      if (!overlaps(s, t)) continue;
      if (s.room && t.room && s.room.trim().toLowerCase() === t.room.trim().toLowerCase()) {
        out.push({ code: 'ROOM_OVERLAP', message: `${s.day} ${s.start}: "${s.room}" salonunda iki oturum çakışıyor`, sessionId: t.id });
      }
      for (const pid of s.personIds.filter((x) => t.personIds.includes(x))) {
        out.push({ code: 'PERSON_OVERLAP', message: `${name.get(pid) ?? 'Konuşmacı'} aynı saatte iki oturumda (${s.day} ${t.start})`, sessionId: t.id, personId: pid });
      }
    }
  }
  for (const p of people.filter((x) => (x.status ?? 'active') === 'active' && (x.role === 'speaker' || x.role === 'moderator'))) {
    if (!p.travelItemId && !p.accommodationItemId) out.push({ code: 'SPEAKER_LOGISTICS_MISSING', message: `${p.fullName}: ulaşım / konaklama kalemi bağlı değil`, personId: p.id });
  }
  return out;
}

export function validSessionTimes(start: string, end: string): boolean {
  return /^\d{2}:\d{2}$/.test(start) && /^\d{2}:\d{2}$/.test(end) && toMin(start) < toMin(end) && toMin(end) <= 24 * 60;
}

// ------------------------------------------------------------------ §20.11 yurt dışı
export const isForeignCountry = (country: string | null | undefined): boolean => !!country && country.toUpperCase() !== 'TR';

/** Which tax identifier a supplier needs: TR → VKN/TCKN (taxNumber), foreign → foreign tax id (no VKN required). */
export function supplierTaxIdRequirement(country: string | null | undefined): 'tr_vkn' | 'foreign_tax_id' {
  return isForeignCountry(country) ? 'foreign_tax_id' : 'tr_vkn';
}

/** The first configured tax rule that matches the service (place, supplier residence, kind). Info only — [Doğrulanmalı]. */
export function foreignTaxTreatment(rules: ForeignServiceTaxRule[], i: { supplierCountry: string | null; eventCountry: string | null; serviceKind: string }): ForeignServiceTaxRule | null {
  const abroad = isForeignCountry(i.eventCountry);
  const foreign = isForeignCountry(i.supplierCountry);
  if (!abroad && !foreign) return null;
  return rules.find((r) =>
    (r.servicePlace === 'any' || (r.servicePlace === 'abroad') === abroad)
    && (r.supplier === 'any' || (r.supplier === 'foreign') === foreign)
    && (!r.serviceKinds.length || r.serviceKinds.includes(i.serviceKind))) ?? null;
}

// ------------------------------------------------------------------ §20.11 uçak bileti / IATA
export interface TicketFlow { mode: 'partner_supplier' | 'ask'; title: string; note: string }
export function ticketFlow(status: IataStatus): TicketFlow {
  if (status === 'non_iata') return { mode: 'partner_supplier', title: 'Bilet IATA\'lı iş ortağından', note: 'Bilet bir tedarikçi kalemi olarak IATA\'lı iş ortağınızdan alınır: talep, takip ve fatura bu kalem üzerinden.' };
  if (status === 'iata') return { mode: 'partner_supplier', title: 'IATA\'lı acenta', note: 'Sistemden GDS / NDC ile bilet kesimi Faz 3\'te gelecek; şimdilik bilet tedarikçi kalemi olarak izlenir.' };
  return { mode: 'ask', title: 'IATA\'nız var mı?', note: 'Kurallar → Kapsam bölümünden seçin; uçak bileti akışı buna göre gösterilir.' };
}
