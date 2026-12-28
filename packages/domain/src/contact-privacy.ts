// v0.6 K-1 (ürün sahibi kararı 09.12.2026) — iş kişisi iletişim verisinin gizliliği. Pure helpers, no I/O:
//   * masking of e-mail / phone for staff without permission ("a***@firma.com", "+90 5** *** **12");
//   * blind-index inputs: the normalized form of an e-mail / phone / company e-mail domain whose keyed HMAC (computed in the
//     API, the key never leaves the server) lets encrypted customer contact data be searched and de-duplicated exactly;
//   * who may see a record unmasked without a "Göster" (reveal): admin, or the record belongs to the user's own project.
// The API decides with these; the web app only renders what it receives.
import { emailDomain, normalizeEmail, normalizePhone } from './import-dedup.js';

// ------------------------------------------------------------------ masking
/** "ayse.yilmaz@firma.com.tr" → "a***@firma.com.tr". Not an address → "***". */
export function maskEmail(v: string | null | undefined): string | null {
  if (v == null || String(v).trim() === '') return null;
  const s = String(v).trim();
  const at = s.lastIndexOf('@');
  if (at < 1 || at === s.length - 1) return '***';
  return `${s[0]}***@${s.slice(at + 1).toLowerCase()}`;
}

/**
 * Phone → "+90 5** *** **12" (TR, 10-digit national number: first digit + last two kept). Other countries: country prefix
 * (first two digits) and the last two digits kept ("+44 ******* 12"). Unparseable values keep only their last two digits.
 */
export function maskPhone(v: string | null | undefined): string | null {
  if (v == null || String(v).trim() === '') return null;
  const n = normalizePhone(v).value;
  if (n && n.startsWith('+90') && n.length === 13) {
    const d = n.slice(3);
    return `+90 ${d[0]}** *** **${d.slice(-2)}`;
  }
  const digits = (n ?? String(v)).replace(/\D/g, '');
  if (digits.length < 4) return '***';
  if (n) return `+${digits.slice(0, 2)} ${'*'.repeat(Math.max(3, digits.length - 4))} ${digits.slice(-2)}`;
  return `${'*'.repeat(Math.max(3, digits.length - 2))}${digits.slice(-2)}`;
}

/** A value produced by maskEmail / maskPhone (contains the mask character). Writes must never store it back. */
export function isMaskedValue(v: unknown): boolean {
  return typeof v === 'string' && v.includes('***');
}

// ------------------------------------------------------------------ blind index
/** e = e-mail, p = phone (E.164), d = company e-mail domain (free-mail providers excluded). */
export type BlindIndexKind = 'e' | 'p' | 'd';
export interface BlindIndexInput { kind: BlindIndexKind; input: string }

/**
 * Normalized inputs of the blind index (deterministic, so the same address always gives the same HMAC): e-mail lower-cased
 * (Turkish İ → i, mailto / display name stripped), phone in E.164 (+90 default), company domain lower-case. Invalid values are
 * skipped. The API turns each into `${kind}:${HMAC-SHA256(key, kind + ':' + input)}`.
 */
export function blindIndexInputs(v: { emails?: (string | null | undefined)[]; phones?: (string | null | undefined)[] }): BlindIndexInput[] {
  const out = new Map<string, BlindIndexInput>();
  for (const e of v.emails ?? []) {
    const n = normalizeEmail(e).value;
    if (!n) continue;
    out.set(`e:${n}`, { kind: 'e', input: n });
    const d = emailDomain(n);
    if (d) out.set(`d:${d}`, { kind: 'd', input: d });
  }
  for (const p of v.phones ?? []) {
    const n = normalizePhone(p).value;
    if (n) out.set(`p:${n}`, { kind: 'p', input: n });
  }
  return [...out.values()];
}

/** Search box → blind-index input when the text is a whole e-mail address or phone number (else null: name search). */
export function blindSearchInput(q: string | null | undefined): BlindIndexInput | null {
  const s = (q ?? '').trim();
  if (!s) return null;
  if (s.includes('@')) {
    const e = normalizeEmail(s).value;
    return e ? { kind: 'e', input: e } : null;
  }
  if (/^[+0-9()\s.-]{7,}$/.test(s)) {
    const p = normalizePhone(s).value;
    return p ? { kind: 'p', input: p } : null;
  }
  return null;
}

// ------------------------------------------------------------------ who sees what
export interface ContactViewer {
  isAdmin: boolean;
  /** customers of the user's own active projects (owner, D-2 core team, field staff) + customers they own / back up (K-04) */
  customerIds: ReadonlySet<string>;
  /** suppliers with an RFQ / offer in the user's own active projects */
  supplierIds: ReadonlySet<string>;
}

/** true → full values; false → masked (a "Göster" reveal is audited and counts toward the daily limit). */
export function contactVisibleUnmasked(viewer: ContactViewer, rec: { customerId?: string | null; supplierId?: string | null }): boolean {
  if (viewer.isAdmin) return true;
  if (rec.customerId && viewer.customerIds.has(rec.customerId)) return true;
  // K-1 (09.12.2026, owner): supplier contact data is plain and visible to all staff; only bulk export stays admin / granted.
  if (rec.supplierId) return true;
  return false;
}

/** Bulk export: admin, or an admin-granted "toplu veri erişimi" that has not expired. */
export function bulkAccessActive(grantUntil: string | Date | null | undefined, now: Date): boolean {
  if (!grantUntil) return false;
  const t = grantUntil instanceof Date ? grantUntil.getTime() : Date.parse(grantUntil);
  return Number.isFinite(t) && t > now.getTime();
}

/** Reveal limit check: `used` reveals today (agency time zone), `limit` from the rules table (0 = reveal disabled). */
export function revealAllowed(used: number, limit: number): { allowed: boolean; remaining: number } {
  const lim = Math.max(0, Math.floor(Number(limit) || 0));
  return { allowed: used < lim, remaining: Math.max(0, lim - used - 1) };
}
