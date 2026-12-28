// PRD v0.5 kalan kod işleri (v0.5-C): §20.11 yurt dışı Faz 1 kalanı — yabancı banka bilgisi (IBAN / SWIFT), etkinlik yerel saati;
// §20.8 müşteri uyum kuralları → saha ekstraları; docs/12 plan 5 haftalık kapora önce istisnaları (hafta aralığı). Pure functions.
import type { BankingScheme, ComplianceViolation, CustomerComplianceRule } from '@mice/shared';
import { localDate, localParts, tzOffsetMs, zonedTimeToUtc } from './business-time.js';

// ------------------------------------------------------------------ IBAN registry (SWIFT IBAN Registry, country → length)
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27,
  GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24, PL: 28,
  PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
};

export const isIbanCountry = (country: string | null | undefined): boolean => !!country && country.toUpperCase() in IBAN_LENGTHS;
/** Which bank details a supplier of this country is paid with. Unknown / empty country → TR (IBAN). */
export function bankingSchemeFor(country: string | null | undefined): BankingScheme {
  return !country || isIbanCountry(country) ? 'iban' : 'swift';
}

/** SWIFT/BIC: 4 bank letters + 2-letter country + 2 location chars (+ optional 3-char branch). */
export function validateBic(raw: string | null | undefined): { ok: boolean; normalized: string | null; reason?: string } {
  if (!raw || !raw.trim()) return { ok: false, normalized: null, reason: 'SWIFT/BIC boş' };
  const bic = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) {
    return { ok: false, normalized: bic, reason: 'SWIFT/BIC 8 ya da 11 karakter olmalı (ör. DEUTDEFF veya DEUTDEFF500)' };
  }
  return { ok: true, normalized: bic };
}

/** Foreign bank account number: digits / letters / dashes, 4–34 characters (normalised without spaces). */
export function validateAccountNumber(raw: string | null | undefined): { ok: boolean; normalized: string | null; reason?: string } {
  if (!raw || !raw.trim()) return { ok: false, normalized: null, reason: 'Hesap numarası boş' };
  const n = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z0-9-]{4,34}$/.test(n)) return { ok: false, normalized: n, reason: 'Hesap numarası 4–34 harf / rakam olmalı' };
  return { ok: true, normalized: n };
}

export interface BankingInput {
  country?: string | null;
  iban?: string | null;
  swiftBic?: string | null;
  accountNumber?: string | null;
  bankName?: string | null;
  bankAddress?: string | null;
  beneficiaryName?: string | null;
}

/**
 * What a payment request still needs (plain Turkish) for this supplier's bank details:
 * - IBAN country (TR, EU, UK, Gulf …): a valid IBAN (any IBAN country — e.g. a UAE hotel with a UK account). For a foreign supplier
 *   SWIFT/BIC and beneficiary are recommended (warning only).
 * - other countries (US, CA, CN, JP, IN …): SWIFT/BIC + account number + bank name + bank address + beneficiary — or a valid IBAN.
 */
export function supplierBankingCheck(b: BankingInput, validateIban: (s: string | null | undefined) => { ok: boolean; reason?: string }): { scheme: BankingScheme; missing: string[]; warnings: string[]; paymentReady: boolean } {
  const country = (b.country || 'TR').toUpperCase();
  const scheme = bankingSchemeFor(country);
  const has = (v: string | null | undefined) => !!v && !!String(v).trim();
  const missing: string[] = [];
  const warnings: string[] = [];
  const ibanOk = has(b.iban) && validateIban(b.iban).ok;
  if (has(b.iban) && !ibanOk) warnings.push(`IBAN geçersiz (${validateIban(b.iban).reason})`);
  if (has(b.swiftBic) && !validateBic(b.swiftBic).ok) warnings.push(`SWIFT/BIC geçersiz (${validateBic(b.swiftBic).reason})`);
  if (scheme === 'iban') {
    if (!ibanOk) missing.push('IBAN');
    if (country !== 'TR') {
      if (!has(b.swiftBic)) warnings.push('SWIFT/BIC önerilir (yurt dışı havale)');
      if (!has(b.beneficiaryName)) warnings.push('Alıcı (hesap sahibi) adı önerilir');
    }
  } else if (!ibanOk) {
    if (!(has(b.swiftBic) && validateBic(b.swiftBic).ok)) missing.push('SWIFT/BIC');
    if (!(has(b.accountNumber) && validateAccountNumber(b.accountNumber).ok)) missing.push('hesap numarası');
    if (!has(b.bankName)) missing.push('banka adı');
    if (!has(b.bankAddress)) missing.push('banka adresi');
    if (!has(b.beneficiaryName)) missing.push('alıcı (hesap sahibi) adı');
  }
  return { scheme, missing, warnings, paymentReady: missing.length === 0 };
}

// ------------------------------------------------------------------ §20.11 etkinlik yerel saati
/** Default IANA zone of an event country. Multi-zone countries use their main business zone (the team can change it). */
export const COUNTRY_TIMEZONES: Readonly<Record<string, string>> = {
  TR: 'Europe/Istanbul', DE: 'Europe/Berlin', AT: 'Europe/Vienna', CH: 'Europe/Zurich', FR: 'Europe/Paris', BE: 'Europe/Brussels',
  NL: 'Europe/Amsterdam', LU: 'Europe/Luxembourg', ES: 'Europe/Madrid', PT: 'Europe/Lisbon', IT: 'Europe/Rome', MT: 'Europe/Malta',
  GR: 'Europe/Athens', CY: 'Asia/Nicosia', GB: 'Europe/London', IE: 'Europe/Dublin', DK: 'Europe/Copenhagen', SE: 'Europe/Stockholm',
  NO: 'Europe/Oslo', FI: 'Europe/Helsinki', IS: 'Atlantic/Reykjavik', PL: 'Europe/Warsaw', CZ: 'Europe/Prague', SK: 'Europe/Bratislava',
  HU: 'Europe/Budapest', RO: 'Europe/Bucharest', BG: 'Europe/Sofia', HR: 'Europe/Zagreb', SI: 'Europe/Ljubljana', RS: 'Europe/Belgrade',
  BA: 'Europe/Sarajevo', ME: 'Europe/Podgorica', MK: 'Europe/Skopje', AL: 'Europe/Tirane', XK: 'Europe/Belgrade', EE: 'Europe/Tallinn',
  LV: 'Europe/Riga', LT: 'Europe/Vilnius', UA: 'Europe/Kyiv', MD: 'Europe/Chisinau', GE: 'Asia/Tbilisi', AZ: 'Asia/Baku', AM: 'Asia/Yerevan',
  RU: 'Europe/Moscow', KZ: 'Asia/Almaty', UZ: 'Asia/Tashkent', AE: 'Asia/Dubai', QA: 'Asia/Qatar', SA: 'Asia/Riyadh', BH: 'Asia/Bahrain',
  KW: 'Asia/Kuwait', OM: 'Asia/Muscat', JO: 'Asia/Amman', LB: 'Asia/Beirut', IL: 'Asia/Jerusalem', EG: 'Africa/Cairo', MA: 'Africa/Casablanca',
  TN: 'Africa/Tunis', ZA: 'Africa/Johannesburg', KE: 'Africa/Nairobi', TZ: 'Africa/Dar_es_Salaam', MU: 'Indian/Mauritius', SC: 'Indian/Mahe',
  MV: 'Indian/Maldives', IN: 'Asia/Kolkata', LK: 'Asia/Colombo', TH: 'Asia/Bangkok', VN: 'Asia/Ho_Chi_Minh', SG: 'Asia/Singapore',
  MY: 'Asia/Kuala_Lumpur', ID: 'Asia/Jakarta', CN: 'Asia/Shanghai', HK: 'Asia/Hong_Kong', JP: 'Asia/Tokyo', KR: 'Asia/Seoul',
  AU: 'Australia/Sydney', NZ: 'Pacific/Auckland', US: 'America/New_York', CA: 'America/Toronto', MX: 'America/Mexico_City',
  BR: 'America/Sao_Paulo', AR: 'America/Argentina/Buenos_Aires', CL: 'America/Santiago', CO: 'America/Bogota', PE: 'America/Lima',
  CU: 'America/Havana', DO: 'America/Santo_Domingo',
};
export const DEFAULT_EVENT_TIMEZONE = 'Europe/Istanbul';

/** true when `tz` is an IANA zone this runtime knows. */
export function isValidTimeZone(tz: string | null | undefined): boolean {
  if (!tz || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Effective event zone: project value → event country default → Europe/Istanbul. */
export function eventTimezone(p: { eventTimezone?: string | null; eventCountry?: string | null }): { tz: string; source: 'project' | 'country' | 'fallback' } {
  if (p.eventTimezone && isValidTimeZone(p.eventTimezone)) return { tz: p.eventTimezone, source: 'project' };
  const c = (p.eventCountry ?? 'TR').toUpperCase();
  const d = COUNTRY_TIMEZONES[c];
  return d ? { tz: d, source: 'country' } : { tz: DEFAULT_EVENT_TIMEZONE, source: 'fallback' };
}

/** Offset difference (event − agency) at `at`, in minutes. */
export function zoneDifferenceMinutes(eventTz: string, agencyTz: string, at: Date): number {
  return Math.round((tzOffsetMs(at.getTime(), eventTz) - tzOffsetMs(at.getTime(), agencyTz)) / 60_000);
}

/** "+2 sa" / "−1 sa 30 dk" (null when equal). */
export function zoneDifferenceLabel(minutes: number): string | null {
  if (!minutes) return null;
  const a = Math.abs(minutes);
  const h = Math.floor(a / 60);
  const m = a % 60;
  return `${minutes > 0 ? '+' : '−'}${h ? `${h} sa` : ''}${h && m ? ' ' : ''}${m ? `${m} dk` : ''}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Wall-clock "HH:MM" of `at` in `tz`. */
export function wallTime(at: Date, tz: string): string {
  const p = localParts(at, tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** "Bugün" for the field panel: the event's local date (an event in Dubai starts its day 1 hour before İstanbul). */
export function eventToday(now: Date, tz: string): string {
  return localDate(now, isValidTimeZone(tz) ? tz : DEFAULT_EVENT_TIMEZONE);
}

/**
 * A programme slot (event-local day + HH:MM) as the agency's wall clock: { day, time, dayShift } — e.g. a 09:00 session in
 * New York is 17:00 İstanbul time; a 22:00 session in Tokyo is 16:00 the same day in İstanbul.
 */
export function eventSlotInAgencyTime(day: string, hm: string, eventTz: string, agencyTz: string): { day: string; time: string; dayShift: number } {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi] = hm.split(':').map(Number);
  const at = new Date(zonedTimeToUtc(y, mo, d, h, mi, eventTz));
  const aDay = localDate(at, agencyTz);
  const dayShift = Math.round((Date.parse(`${aDay}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  return { day: aDay, time: wallTime(at, agencyTz), dayShift };
}

// ------------------------------------------------------------------ §20.8 müşteri uyum kuralları → saha ekstraları
const norm = (s: string) => s.toLocaleLowerCase('tr-TR').normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');

export interface FieldExtraComplianceResult {
  violations: (ComplianceViolation & { enforcement: 'warn' | 'block' })[];
  /** true when at least one violated rule says 'block' */
  blocked: boolean;
}

/**
 * Field extra entry against the customer's compliance rules (§20.8): forbidden item keyword in the description, and the
 * per-person spending limit — (accepted quote grand total + field extras incl. this one) ÷ pax, in the rule's currency.
 * Warn by default; 'block' only when the rule (or the agency default) says so. 'note' rules do not fire here.
 */
export function fieldExtraCompliance(i: {
  rules: CustomerComplianceRule[] | undefined;
  description: string;
  pax: number | null;
  /** accepted quote option grand total incl. taxes, in base currency (0 / null when none) */
  committedBase: number | null;
  /** field extras so far + this one, in base currency */
  extrasBase: number;
  /** base → rule currency (null = not convertible) */
  toRuleCurrency: (amountBase: number, currency: string | null | undefined) => number | null;
  defaultEnforcement: 'warn' | 'block';
}): FieldExtraComplianceResult {
  const out: FieldExtraComplianceResult['violations'] = [];
  const t = norm(i.description);
  for (const r of i.rules ?? []) {
    const enforcement = r.enforcement === 'block' || r.enforcement === 'warn' ? r.enforcement : i.defaultEnforcement;
    if (r.type === 'forbidden_keyword' && r.keyword?.trim() && t.includes(norm(r.keyword.trim()))) {
      out.push({ ruleId: r.id, type: r.type, enforcement, message: `Müşteri kuralı: "${r.keyword.trim()}" yasak — ${r.text}` });
    } else if (r.type === 'max_per_person' && r.amount && r.amount > 0 && i.pax && i.pax > 0) {
      const total = i.toRuleCurrency((i.committedBase ?? 0) + i.extrasBase, r.currency);
      if (total == null) continue;
      const per = total / i.pax;
      if (per > r.amount + 1e-6) {
        out.push({ ruleId: r.id, type: r.type, enforcement, message: `Kişi başı harcama ${Math.round(per * 100) / 100} ${r.currency ?? ''} olur — müşteri limiti ${r.amount} ${r.currency ?? ''} (${r.text})`.replace(/\s+\(/, ' (') });
      }
    }
  }
  return { violations: out, blocked: out.some((v) => v.enforcement === 'block') };
}

// ------------------------------------------------------------------ docs/12 plan 5: haftalık liste
/** Monday (YYYY-MM-DD) of the week containing `isoDay`. */
export function mondayOfIsoDay(isoDay: string): string {
  const d = new Date(`${isoDay}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - dow * 86_400_000).toISOString().slice(0, 10);
}
export function addIsoDays(isoDay: string, n: number): string {
  return new Date(Date.parse(`${isoDay}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
