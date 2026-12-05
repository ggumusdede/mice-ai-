// PRD v0.5 §20.11 / §23-14: Türkiye resmi tatilleri (arife yarım günleri dahil) — every year, automatically, no network call.
//
//  - Fixed-date holidays: 2429 sayılı Ulusal Bayram ve Genel Tatiller Hakkında Kanun (1 Ocak, 23 Nisan, 1 Mayıs, 19 Mayıs,
//    15 Temmuz, 30 Ağustos, 28 Ekim öğleden sonra (yarım gün), 29 Ekim).
//  - Ramazan Bayramı (arife yarım gün + 3 gün) and Kurban Bayramı (arife yarım gün + 4 gün): dates come from the Diyanet İşleri
//    Başkanlığı Hicri takvimi — kept in RELIGIOUS_TABLE below (source: 'table'). For a year missing from the table the date is
//    COMPUTED with the Umm al-Qura calendar of the runtime's ICU (`Intl … ca-islamic-umalqura`, source: 'computed') — it matched
//    Diyanet for 2024–2027 but can differ by a day, so the UI asks the admin to check computed days and the table is extended
//    once Diyanet publishes the year (bir satırlık değişiklik + test).
//  - Agency extra days (yönetici ekler) stay in rules.businessHours.holidays (source: 'agency').
// Pure: no I/O, deterministic for a given ICU.
import type { PublicHoliday } from '@mice/shared';
import type { BusinessCalendar } from './business-time.js';

/** First day of Ramazan Bayramı / Kurban Bayramı (Diyanet). Extend yearly. */
export const RELIGIOUS_TABLE: Readonly<Record<number, { ramazan: string; kurban: string }>> = {
  2024: { ramazan: '2024-04-10', kurban: '2024-06-16' },
  2025: { ramazan: '2025-03-30', kurban: '2025-06-06' },
  2026: { ramazan: '2026-03-20', kurban: '2026-05-27' },
  2027: { ramazan: '2027-03-09', kurban: '2027-05-16' },
};

const FIXED: { md: string; name: string; halfDay?: boolean }[] = [
  { md: '01-01', name: 'Yılbaşı' },
  { md: '04-23', name: 'Ulusal Egemenlik ve Çocuk Bayramı' },
  { md: '05-01', name: 'Emek ve Dayanışma Günü' },
  { md: '05-19', name: 'Atatürk\'ü Anma, Gençlik ve Spor Bayramı' },
  { md: '07-15', name: 'Demokrasi ve Millî Birlik Günü' },
  { md: '08-30', name: 'Zafer Bayramı' },
  { md: '10-28', name: 'Cumhuriyet Bayramı arifesi (öğleden sonra)', halfDay: true },
  { md: '10-29', name: 'Cumhuriyet Bayramı' },
];

const DAY = 86_400_000;
const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

const computedCache = new Map<number, { ramazan: string | null; kurban: string | null }>();
/** Umm al-Qura: Gregorian dates of 1 Şevval (Ramazan Bayramı) and 10 Zilhicce (Kurban Bayramı) inside `year`. */
export function computeReligiousStarts(year: number): { ramazan: string | null; kurban: string | null } {
  const hit = computedCache.get(year);
  if (hit) return hit;
  let ramazan: string | null = null;
  let kurban: string | null = null;
  try {
    const f = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
    for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += DAY) {
      const p: Record<string, string> = {};
      for (const x of f.formatToParts(new Date(t))) p[x.type] = x.value;
      if (!ramazan && p.month === '10' && p.day === '1') ramazan = new Date(t).toISOString().slice(0, 10);
      if (!kurban && p.month === '12' && p.day === '10') kurban = new Date(t).toISOString().slice(0, 10);
    }
  } catch {
    /* runtime without the islamic calendar: only fixed holidays (the admin adds the bayram days) */
  }
  const out = { ramazan, kurban };
  computedCache.set(year, out);
  return out;
}

const yearCache = new Map<number, PublicHoliday[]>();
/** Official holidays of `year` (sorted). A bayram that starts in late December can spill into the next year — those days are
 *  listed under the year they fall in (both years are scanned). */
export function turkishPublicHolidays(year: number): PublicHoliday[] {
  const hit = yearCache.get(year);
  if (hit) return hit;
  const byDate = new Map<string, PublicHoliday>();
  const put = (h: PublicHoliday) => {
    if (!h.date.startsWith(`${year}-`)) return;
    const cur = byDate.get(h.date);
    if (!cur) { byDate.set(h.date, h); return; }
    // a full day wins over a half day on the same date; names are joined
    byDate.set(h.date, { ...cur, name: cur.name === h.name ? cur.name : `${cur.name} + ${h.name}`, halfDay: cur.halfDay && h.halfDay });
  };
  for (const f of FIXED) put({ date: `${year}-${f.md}`, name: f.name, halfDay: !!f.halfDay, source: 'fixed' });
  for (const y of [year - 1, year]) {
    const t = RELIGIOUS_TABLE[y];
    const c = t ? null : computeReligiousStarts(y);
    const source: PublicHoliday['source'] = t ? 'table' : 'computed';
    const ramazan = t?.ramazan ?? c?.ramazan ?? null;
    const kurban = t?.kurban ?? c?.kurban ?? null;
    if (ramazan) {
      put({ date: addDays(ramazan, -1), name: 'Ramazan Bayramı arifesi (öğleden sonra)', halfDay: true, source });
      for (let i = 0; i < 3; i++) put({ date: addDays(ramazan, i), name: `Ramazan Bayramı ${i + 1}. gün`, halfDay: false, source });
    }
    if (kurban) {
      put({ date: addDays(kurban, -1), name: 'Kurban Bayramı arifesi (öğleden sonra)', halfDay: true, source });
      for (let i = 0; i < 4; i++) put({ date: addDays(kurban, i), name: `Kurban Bayramı ${i + 1}. gün`, halfDay: false, source });
    }
  }
  const out = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  yearCache.set(year, out);
  return out;
}

/** Holiday list for display: official days of `year` + the agency's own extra days. */
export function holidayCalendar(year: number, agencyDays: string[], auto = true): PublicHoliday[] {
  const official = auto ? turkishPublicHolidays(year) : [];
  const seen = new Set(official.map((h) => h.date));
  const extra = agencyDays.map((d) => d.slice(0, 10)).filter((d) => d.startsWith(`${year}-`) && !seen.has(d))
    .map((date): PublicHoliday => ({ date, name: 'Acenta tatili', halfDay: false, source: 'agency' }));
  return [...official, ...extra].sort((a, b) => a.date.localeCompare(b.date));
}

/** The calendar business-time functions use: official full days → `autoHolidays`, arife days → `halfDays` (+ halfDayEnd).
 *  `years` defaults to the year before … three years after `around`. Pure: returns a new object. */
export function withTurkishHolidays(cal: BusinessCalendar, opts: { enabled: boolean; halfDayEnd?: string; around?: Date; years?: number[] }): BusinessCalendar {
  const { autoHolidays: _a, halfDays: _h, ...base } = cal;
  if (!opts.enabled) return { ...base, halfDayEnd: opts.halfDayEnd ?? cal.halfDayEnd };
  const y0 = (opts.around ?? new Date()).getUTCFullYear();
  const years = opts.years ?? [y0 - 1, y0, y0 + 1, y0 + 2, y0 + 3];
  const all = years.flatMap((y) => turkishPublicHolidays(y));
  return {
    ...base,
    autoHolidays: all.filter((h) => !h.halfDay).map((h) => h.date),
    halfDays: all.filter((h) => h.halfDay).map((h) => h.date),
    halfDayEnd: opts.halfDayEnd ?? '13:00',
  };
}
