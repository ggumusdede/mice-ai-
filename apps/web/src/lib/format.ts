// Display formatters. Money always via Intl.NumberFormat in the active UI locale (tr-TR default, en-GB for English — v0.6 L-1);
// markup and margin always separate.
import { getLocale, getLang } from '../i18n/lang';
import { T } from '../i18n/live';
import type { StaleReasonInfo } from '@mice/shared';
import { parseStaleReason } from '@mice/domain';

const moneyCache = new Map<string, Intl.NumberFormat>();
function moneyFmt(currency: string, digits: number): Intl.NumberFormat {
  const LOCALE = getLocale();
  const key = `${LOCALE}:${currency}:${digits}`;
  let f = moneyCache.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat(LOCALE, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
    } catch {
      f = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    }
    moneyCache.set(key, f);
  }
  return f;
}

/**
 * One money style app-wide (v0.5-C): `summary` (default) = whole amounts without decimals — cards, KPIs, totals, reports
 * ("€16.230"); `detail` = always 2 decimals — line items and finance tables ("€3.600,00"). Never mix the two in one view.
 * A non-zero summary amount below 1 keeps its decimals (so €0,40 does not read "€0"). null/undefined/NaN → "—".
 */
export type MoneyStyle = 'summary' | 'detail';
export function money(value: number | null | undefined, currency = 'EUR', style: MoneyStyle | number = 'summary'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const d = typeof style === 'number' ? style : style === 'detail' || (value !== 0 && Math.abs(value) < 1) ? 2 : 0;
  return moneyFmt(currency, d).format(value);
}
/** Line items / finance tables: always 2 decimals. */
export const moneyDetail = (value: number | null | undefined, currency = 'EUR') => money(value, currency, 'detail');

/** v0.5 S-19: amounts are in the PROJECT's base currency (the agency's choice: TL / EUR / USD). The project page (and agency-level
 *  reports) set the display currency; the legacy name `eur` is kept so every screen follows it. */
let displayBase = 'EUR';
export function setDisplayBase(currency: string | null | undefined): void {
  displayBase = currency || 'EUR';
}
export function displayBaseCurrency(): string {
  return displayBase;
}
export const eur = (v: number | null | undefined, style: MoneyStyle | number = 'summary') => money(v, displayBase, style);
export const eurDetail = (v: number | null | undefined) => money(v, displayBase, 'detail');
export const tl = (v: number | null | undefined, style: MoneyStyle | number = 'summary') => money(v, 'TRY', style);

const numCache = new Map<string, Intl.NumberFormat>();
export function num(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const loc = getLocale();
  let f = numCache.get(loc);
  if (!f) numCache.set(loc, (f = new Intl.NumberFormat(loc, { maximumFractionDigits: 2 })));
  return f.format(value);
}

/** fraction → "%12,5". */
export function pct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(getLocale(), { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: digits }).format(value);
}

/** Signed percent for advantages: +%18 / −%3 */
export function signedPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const s = pct(Math.abs(value), digits);
  return value > 0 ? `+${s}` : value < 0 ? `−${s}` : s;
}

export function date(value: string | null | undefined, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }): string {
  if (!value) return '—';
  const d = parseDate(value);
  if (!d) return value;
  return new Intl.DateTimeFormat(getLocale(), opts).format(d);
}

export function dateTime(value: string | null | undefined): string {
  return date(value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** "12–14 Mar 2026" style range. */
export function dateRange(from: string | null | undefined, to: string | null | undefined): string {
  if (!from && !to) return '—';
  if (!to || from === to) return date(from);
  if (!from) return date(to);
  const a = parseDate(from);
  const b = parseDate(to);
  if (a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) {
    return `${a.getDate()}–${date(to)}`;
  }
  return `${date(from, { day: 'numeric', month: 'short' })} – ${date(to)}`;
}

/** Date-only strings (YYYY-MM-DD) are parsed as local dates to avoid TZ shifting. */
export function parseDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "3 min ago", "2 h ago", "yesterday", or a date (Turkish: "3 dk önce" …). */
export function relative(value: string | null | undefined, now: Date = new Date()): string {
  if (!value) return '—';
  const d = parseDate(value);
  if (!d) return value;
  const diff = (now.getTime() - d.getTime()) / 1000;
  if (diff < 0) {
    const ahead = -diff;
    if (ahead < 3600) return T.time.inMinutes(Math.max(1, Math.round(ahead / 60)));
    if (ahead < 86400) return T.time.inHours(Math.round(ahead / 3600));
    return T.time.inDays(Math.round(ahead / 86400));
  }
  if (diff < 60) return T.time.now;
  if (diff < 3600) return T.time.minutesAgo(Math.round(diff / 60));
  if (diff < 86400) return T.time.hoursAgo(Math.round(diff / 3600));
  if (diff < 172800) return T.time.yesterday;
  if (diff < 7 * 86400) return T.time.daysAgo(Math.round(diff / 86400));
  return date(value);
}

/** Business minutes → "1 g 3 sa" assuming 9h business day. */
export function businessDuration(minutes: number | null | undefined, hoursPerDay = 9): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—';
  const h = Math.floor(minutes / 60);
  const days = Math.floor(h / hoursPerDay);
  const rest = h % hoursPerDay;
  const mins = Math.round(minutes % 60);
  if (days > 0) return rest ? `${T.time.businessDays(days)} ${T.time.hoursShort(rest)}` : T.time.businessDays(days);
  if (h > 0) return mins ? `${T.time.hoursShort(h)} ${T.time.minutesShort(mins)}` : T.time.hoursShort(h);
  return T.time.minutesShort(mins);
}

/** Profit split — margin (Kâr÷Satış) and markup (Kâr÷Alış) are always separate (§9). */
export function profitOf(costEur: number, saleEur: number) {
  const profit = saleEur - costEur;
  return {
    costEur,
    saleEur,
    profitEur: profit,
    margin: saleEur !== 0 ? profit / saleEur : 0,
    markup: costEur !== 0 ? profit / costEur : 0,
  };
}

export function marginFromMarkup(markup: number): number {
  return markup <= -1 ? 0 : markup / (1 + markup);
}

export function todayISO(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Monday of the week containing `now` as YYYY-MM-DD. */
export function weekStartISO(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - day);
  return todayISO(d);
}

export function confidenceLevel(c: number | null | undefined, threshold = 0.8): 'high' | 'low' | 'none' {
  if (c === null || c === undefined) return 'none';
  return c < threshold ? 'low' : 'high';
}

/** Humanize a camelCase / snake_case key for generic detail rendering. */
export function humanizeKey(key: string): string {
  const s = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return s.charAt(0).toLocaleUpperCase(getLocale()) + s.slice(1);
}

/** DB staleness reasons look like `quote değişti: accepted_option_no, status` (format used by the propagation trigger). */
export function staleReason(reason: string | null | undefined): string {
  if (!reason) return '';
  // fallback for payloads without `staleInfo`: the same parser the server uses (packages/domain parseStaleReason)
  const info = parseStaleReason(reason);
  return info ? staleInfoText(info) : reason;
}

/** v0.6 L-2: the structured staleness reason (`staleInfo` / alert params) rendered in the UI language. */
export function staleInfoText(info: StaleReasonInfo): string {
  const source = T.stale.source[info.entity] ?? info.entity.replace(/_/g, ' ');
  if (info.kind === 'new') return T.stale.created(source);
  if (info.kind === 'program') return T.stale.program(info.part ?? 'session');
  if (info.kind === 'option_extended') return T.stale.optionExtended(source, info.from ?? '', info.to ?? '');
  const fields = info.fields.map((f) => T.stale.field[f] ?? f.replace(/_/g, ' '));
  return T.stale.changed(source, fields);
}

export { getLang };
