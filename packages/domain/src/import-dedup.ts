// v0.6 kuruluş veri yükü (≈ 20.000 kayıt: tedarikçi / tesis, müşteri firma, kişi) — pure normalizers and duplicate detection
// (docs/14 §15, §15a). Nothing here touches I/O; the API (services/initial-import.ts) feeds staged rows and live records in.
//
// Principle: duplicates are PROPOSALS. This module only says "row X looks like record Y (exact / probable, why)"; a human
// decides "birleştir / ayrı tut" on the verification screen. Nothing is merged silently, nothing is deleted.
import { slugTr } from './project-code.js';

// ------------------------------------------------------------------ normalizers
/** Lower-case, Turkish-aware fold for display-independent comparison ("İSTANBUL" / "istanbul" / "Istanbul" → "ISTANBUL"). */
export function foldTr(s: string | null | undefined): string {
  return s ? slugTr(String(s)) : '';
}

/** Legal-form / generic tokens dropped from company names (after slugTr of each word). */
const COMPANY_NOISE = new Set([
  'AS', 'A', 'S', 'ANONIM', 'SIRKETI', 'SIRKET', 'STI', 'LTD', 'LIMITED', 'SAN', 'SANAYI', 'TIC', 'TICARET', 'VE', 'IC', 'DIS',
  'INC', 'LLC', 'GMBH', 'CO', 'CORP', 'PLC', 'SA', 'SRL', 'BV', 'AG',
  'OTEL', 'OTELI', 'OTELLERI', 'HOTEL', 'HOTELS', 'TURIZM', 'ISLETMELERI', 'ISLETMECILIGI', 'THE',
]);

/**
 * Company match key: Turkish-folded words without legal-form suffixes (A.Ş., Ltd. Şti., San. ve Tic. …) and generic words
 * (Otel / Hotel / Turizm). "Moda Sahil Otel A.Ş." = "MODA SAHİL HOTEL" = "Moda Sahil Turizm Ltd. Şti." → "MODASAHIL".
 * Falls back to the plain folded name when everything was noise ("Otel A.Ş." → "OTEL").
 */
export function companyKey(name: string | null | undefined): string {
  return companyWords(name).join('');
}

/** Words of the company key (kept separate for word-aware trigram similarity, like pg_trgm). */
export function companyWords(name: string | null | undefined): string[] {
  if (!name) return [];
  const s = String(name).replace(/A\.\s?Ş\.?/gi, ' AS ').replace(/Ltd\.?\s?Şti\.?/gi, ' LTD STI ').replace(/&/g, ' VE ');
  const words = s.split(/[^0-9A-Za-zçÇğĞıİöÖşŞüÜâÂîÎûÛ]+/).map((w) => slugTr(w)).filter(Boolean);
  const kept = words.filter((w) => !COMPANY_NOISE.has(w));
  return kept.length ? kept : words;
}

const PERSON_TITLES = new Set(['DR', 'PROF', 'DOC', 'AV', 'MUH', 'SN', 'SAYIN', 'BAY', 'BAYAN', 'MR', 'MRS', 'MS', 'MISS', 'HANIM', 'BEY']);

/** Person match key: folded name tokens without titles (Dr., Sn., Bay …), sorted — "Yılmaz, Ayşe" = "Dr. Ayşe YILMAZ". */
export function personKey(name: string | null | undefined): string {
  if (!name) return '';
  return String(name).split(/[^0-9A-Za-zçÇğĞıİöÖşŞüÜâÂîÎûÛ]+/).map((w) => slugTr(w)).filter((w) => w && !PERSON_TITLES.has(w)).sort().join(' ');
}

/** E-mail: trimmed, `mailto:` / angle brackets removed, lower-case (Turkish İ → i). `invalid` when present but not an address. */
export function normalizeEmail(v: unknown): { value: string | null; invalid: boolean } {
  const raw = v == null ? '' : String(v).trim();
  if (!raw) return { value: null, invalid: false };
  const m = raw.replace(/^mailto:/i, '').match(/<([^>]+)>/);
  const s = (m ? m[1] : raw.replace(/^mailto:/i, '')).trim().replace(/İ/g, 'i').replace(/I/g, 'i').toLowerCase();
  return /^[^@\s;,]+@[^@\s;,]+\.[a-z]{2,}$/.test(s) ? { value: s, invalid: false } : { value: null, invalid: true };
}

const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.com.tr', 'outlook.com', 'outlook.com.tr', 'live.com', 'msn.com',
  'yahoo.com', 'yahoo.com.tr', 'yandex.com', 'yandex.com.tr', 'icloud.com', 'me.com', 'mynet.com', 'windowslive.com', 'proton.me', 'protonmail.com']);

/** Company domain of an e-mail (null for free-mail providers, which say nothing about the company). */
export function emailDomain(email: string | null | undefined): string | null {
  const d = email?.split('@')[1]?.toLowerCase();
  return d && !FREE_MAIL.has(d) ? d : null;
}

/**
 * Phone → E.164 (default country TR / +90). Accepts "0532 123 45 67", "(0216) 555 00 00", "+90 532 …", "0090 …", "90532…",
 * "5321234567", foreign "+44 20 …" / "0044 …". Extensions ("dahili 12", "x12", "/12") are dropped. `invalid` when digits
 * are present but do not form a plausible number.
 */
export function normalizePhone(v: unknown, defaultCountry: 'TR' = 'TR'): { value: string | null; invalid: boolean } {
  void defaultCountry;
  if (v == null) return { value: null, invalid: false };
  let s = String(typeof v === 'number' ? Math.round(v) : v).trim();
  if (!s) return { value: null, invalid: false };
  s = s.split(/\s*(?:dahili|dah\.?|ext\.?|x|#|\/)\s*\d+\s*$/i)[0];
  const plus = /^\s*\+/.test(s);
  let d = s.replace(/\D/g, '');
  if (!d) return { value: null, invalid: true };
  if (plus) return d.length >= 8 && d.length <= 15 && d[0] !== '0' ? { value: `+${d}`, invalid: false } : { value: null, invalid: true };
  if (d.startsWith('00')) {
    d = d.slice(2);
    return d.length >= 8 && d.length <= 15 && d[0] !== '0' ? { value: `+${d}`, invalid: false } : { value: null, invalid: true };
  }
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  else if (d.length === 12 && d.startsWith('90')) d = d.slice(2);
  // TR national significant number: 10 digits, area / mobile codes start with 2-5 or 8-9 (850, 444 …)
  if (d.length === 10 && /^[2-58-9]/.test(d)) return { value: `+90${d}`, invalid: false };
  if (d.length === 7 && /^444/.test(d)) return { value: `+90${d}`, invalid: false }; // 444 x xxx call-centre numbers
  return { value: null, invalid: true };
}

/** Turkish VKN (10 digits) check digit (GİB algorithm). */
export function vknChecksumOk(v: string): boolean {
  if (!/^\d{10}$/.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const t = (Number(v[i]) + 9 - i) % 10;
    let p = (t * 2 ** (9 - i)) % 9;
    if (t !== 0 && p === 0) p = 9;
    sum += p;
  }
  return (10 - (sum % 10)) % 10 === Number(v[9]);
}

/** Turkish TCKN (11 digits) check digits. */
export function tcknChecksumOk(v: string): boolean {
  if (!/^[1-9]\d{10}$/.test(v)) return false;
  const n = v.split('').map(Number);
  const odd = n[0] + n[2] + n[4] + n[6] + n[8];
  const even = n[1] + n[3] + n[5] + n[7];
  return ((odd * 7 - even) % 10 + 10) % 10 === n[9] && (n.slice(0, 10).reduce((a, b) => a + b, 0) % 10) === n[10];
}

/** Tax number (VKN 10 / TCKN 11 digits, separators removed) with its check-digit verdict. */
export function normalizeTaxNo(v: unknown): { value: string | null; invalid: boolean; kind: 'vkn' | 'tckn' | null; checksumOk: boolean } {
  if (v == null || String(v).trim() === '') return { value: null, invalid: false, kind: null, checksumOk: false };
  const d = String(typeof v === 'number' ? Math.round(v) : v).replace(/[\s.\-/]/g, '');
  if (/^\d{10}$/.test(d)) return { value: d, invalid: false, kind: 'vkn', checksumOk: vknChecksumOk(d) };
  if (/^\d{11}$/.test(d)) return { value: d, invalid: false, kind: 'tckn', checksumOk: tcknChecksumOk(d) };
  return { value: null, invalid: true, kind: null, checksumOk: false };
}

// ------------------------------------------------------------------ similarity
/** pg_trgm-style trigram set of a key (words padded "  w "). */
export function trigrams(key: string): Set<string> {
  const out = new Set<string>();
  for (const w of key.toLowerCase().split(/\s+/).filter(Boolean)) {
    const p = `  ${w} `;
    for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [s, l] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of s) if (l.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Trigram similarity 0..1 of two names (same scale as PostgreSQL pg_trgm `similarity`). */
export function nameSimilarity(a: string, b: string): number {
  return jaccard(trigrams(a), trigrams(b));
}

// ------------------------------------------------------------------ duplicate detection
export type DedupKind = 'company' | 'person';
export type DuplicateReason = 'tax_no' | 'email' | 'phone' | 'same_name' | 'same_name_city' | 'similar_name' | 'email_domain' | 'same_org' | 'other_city';
export type DuplicateConfidence = 'exact' | 'probable';

export interface DedupRecord {
  id: string;
  name: string | null;
  /** VKN / TCKN (digits) */
  taxNo?: string | null;
  emails?: (string | null | undefined)[];
  /** E.164 */
  phones?: (string | null | undefined)[];
  city?: string | null;
  /** person: the organisation (supplier / customer id or company key) the person belongs to */
  org?: string | null;
  /**
   * v0.6 K-1: opaque blind-index tokens of encrypted contact data ("e:…" e-mail, "p:…" phone, "d:…" company e-mail domain —
   * HMACs of blindIndexInputs()). They match exactly like the plain values, so customers stay de-duplicable while encrypted.
   * Both sides of a comparison must use tokens (the API gives customers / customer contacts only tokens).
   */
  blindKeys?: (string | null | undefined)[];
}

export interface DuplicateCandidate {
  /** record id (live record id or staged row id) */
  id: string;
  source: 'existing' | 'staged';
  confidence: DuplicateConfidence;
  /** 0..1 */
  score: number;
  reasons: DuplicateReason[];
}

/** Thresholds (docs/14 §15: trigram ≥ 0,85 probable; 0,7–0,85 only with a second signal). */
export const DEDUP_SIMILAR = 0.85;
export const DEDUP_WEAK_SIMILAR = 0.7;
/** At most this many fuzzy comparisons per lookup (blocking keeps 20.000 rows fast; exact keys are never capped). */
export const DEDUP_FUZZY_CAP = 400;

interface Prepared {
  id: string;
  source: 'existing' | 'staged';
  key: string;
  grams: Set<string>;
  tax: string | null;
  emails: string[];
  domains: string[];
  phones: string[];
  city: string;
  org: string;
}

const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];

function prepare(kind: DedupKind, r: DedupRecord, source: 'existing' | 'staged'): Prepared {
  const key = kind === 'company' ? companyKey(r.name) : personKey(r.name);
  const blind = uniq(r.blindKeys ?? []);
  const tok = (k: string) => blind.filter((b) => b.startsWith(`${k}:`));
  const emails = uniq([...(r.emails ?? []).map((e) => normalizeEmail(e).value), ...tok('e')]);
  return {
    id: r.id, source, key, grams: trigrams(kind === 'company' ? companyWords(r.name).join(' ') : key), tax: r.taxNo || null, emails,
    domains: uniq([...emails.map(emailDomain), ...tok('d')]), phones: uniq([...(r.phones ?? []), ...tok('p')]), city: foldTr(r.city),
    org: r.org ? String(r.org) : '',
  };
}

const blockKey = (kind: DedupKind, p: Prepared) => (kind === 'company' ? p.key.slice(0, 3) : `${p.org}|${p.key.split(' ').map((w) => w[0]).join('')}`);

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

/**
 * Incremental duplicate index: add live records (`source: 'existing'`) and staged rows as they are accepted, ask for the
 * candidates of the next row. Exact keys (tax no, e-mail, phone, name) are hash lookups; fuzzy names are compared only
 * inside a block (company: first 3 letters of the key; person: organisation + initials), capped at DEDUP_FUZZY_CAP.
 */
export class DuplicateIndex {
  private readonly byTax = new Map<string, Prepared[]>();
  private readonly byEmail = new Map<string, Prepared[]>();
  private readonly byPhone = new Map<string, Prepared[]>();
  private readonly byKey = new Map<string, Prepared[]>();
  private readonly byBlock = new Map<string, Prepared[]>();
  constructor(readonly kind: DedupKind) {}

  add(r: DedupRecord, source: 'existing' | 'staged'): void {
    const p = prepare(this.kind, r, source);
    if (p.tax) push(this.byTax, p.tax, p);
    for (const e of p.emails) push(this.byEmail, e, p);
    for (const t of p.phones) push(this.byPhone, t, p);
    if (p.key) {
      push(this.byKey, p.key, p);
      push(this.byBlock, blockKey(this.kind, p), p);
    }
  }

  /** Candidates for `r` (best first, at most `limit`). `r` itself (same id) is never returned. */
  candidates(r: DedupRecord, limit = 3): DuplicateCandidate[] {
    const q = prepare(this.kind, r, 'staged');
    const pool = new Map<Prepared, true>();
    const add = (xs: Prepared[] | undefined) => xs?.forEach((x) => { if (x.id !== q.id) pool.set(x, true); });
    if (q.tax) add(this.byTax.get(q.tax));
    for (const e of q.emails) add(this.byEmail.get(e));
    for (const t of q.phones) add(this.byPhone.get(t));
    if (q.key) {
      add(this.byKey.get(q.key));
      const block = this.byBlock.get(blockKey(this.kind, q)) ?? [];
      const from = Math.max(0, block.length - DEDUP_FUZZY_CAP);
      for (let i = block.length - 1; i >= from; i--) {
        const x = block[i];
        if (x.id === q.id || pool.has(x)) continue;
        const la = x.key.length;
        const lb = q.key.length;
        if (Math.min(la, lb) / Math.max(la, lb) < 0.5) continue;
        pool.set(x, true);
      }
    }
    const out: DuplicateCandidate[] = [];
    for (const x of pool.keys()) {
      const c = this.kind === 'company' ? scoreCompany(q, x) : scorePerson(q, x);
      if (c) out.push(c);
    }
    out.sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'exact' ? -1 : 1) || b.score - a.score
      || (a.source === b.source ? 0 : a.source === 'existing' ? -1 : 1));
    return out.slice(0, limit);
  }
}

const overlap = (a: string[], b: string[]) => a.some((x) => b.includes(x));

function scoreCompany(q: Prepared, x: Prepared): DuplicateCandidate | null {
  const base = { id: x.id, source: x.source };
  // two different tax numbers are two different legal entities — never a duplicate (branches are separate records)
  if (q.tax && x.tax && q.tax !== x.tax) return null;
  if (q.tax && x.tax && q.tax === x.tax) return { ...base, confidence: 'exact', score: 1, reasons: ['tax_no'] };
  const sameName = !!q.key && q.key === x.key;
  const cityKnown = !!q.city && !!x.city;
  const sameCity = cityKnown && q.city === x.city;
  if (sameName && (!cityKnown || sameCity)) return { ...base, confidence: 'exact', score: 0.98, reasons: [cityKnown ? 'same_name_city' : 'same_name'] };
  const reasons: DuplicateReason[] = [];
  const email = overlap(q.emails, x.emails);
  const phone = overlap(q.phones, x.phones);
  const domain = !email && overlap(q.domains, x.domains);
  const sim = sameName ? 1 : jaccard(q.grams, x.grams);
  if (email) reasons.push('email');
  if (phone) reasons.push('phone');
  if (sameName) reasons.push('same_name');
  else if (sim >= 0.5) reasons.push('similar_name');
  if (domain && sim >= DEDUP_WEAK_SIMILAR) reasons.push('email_domain');
  if (cityKnown && !sameCity) reasons.push('other_city');
  const strongName = sameName || sim >= DEDUP_SIMILAR;
  const second = email || phone || domain;
  // probable when: (nearly) the same name · a similar name plus a shared signal or the same city · a shared e-mail / phone
  // plus a loosely similar name · both e-mail and phone shared
  if (!(strongName || (sim >= DEDUP_WEAK_SIMILAR && (second || sameCity)) || ((email || phone) && sim >= 0.5) || (email && phone))) return null;
  // a similar name in another city without any shared contact is a chain / namesake, not a duplicate
  if (!sameName && cityKnown && !sameCity && !second) return null;
  const score = Math.min(0.97, Math.max(sim, email ? 0.9 : 0, phone ? 0.85 : 0) + (second && sim >= DEDUP_WEAK_SIMILAR ? 0.05 : 0));
  return { ...base, confidence: 'probable', score: Math.round(score * 100) / 100, reasons };
}

function scorePerson(q: Prepared, x: Prepared): DuplicateCandidate | null {
  const base = { id: x.id, source: x.source };
  const email = overlap(q.emails, x.emails);
  if (email) return { ...base, confidence: 'exact', score: 1, reasons: ['email', ...(q.key && q.key === x.key ? ['same_name' as const] : [])] };
  const sameName = !!q.key && q.key === x.key;
  const orgKnown = !!q.org && !!x.org;
  const sameOrg = orgKnown && q.org === x.org;
  if (sameName && sameOrg) return { ...base, confidence: 'exact', score: 0.97, reasons: ['same_name', 'same_org'] };
  const sim = sameName ? 1 : jaccard(q.grams, x.grams);
  const phone = overlap(q.phones, x.phones);
  const reasons: DuplicateReason[] = [];
  // a shared switchboard number alone is not a person match: the names must be close too
  if (phone && sim >= 0.6) reasons.push('phone');
  if (sameName) reasons.push('same_name');
  else if (sim >= DEDUP_SIMILAR) reasons.push('similar_name');
  if (sameOrg) reasons.push('same_org');
  const ok = (phone && sim >= 0.6) || (sameName && !orgKnown) || (sim >= DEDUP_SIMILAR && sameOrg);
  if (!ok) return null;
  const score = Math.min(0.95, Math.max(sim, phone ? 0.85 : 0));
  return { ...base, confidence: 'probable', score: Math.round(score * 100) / 100, reasons };
}

/** One-shot helper: candidates of every incoming record against `existing` and the incoming records BEFORE it (file order). */
export function findImportDuplicates(kind: DedupKind, incoming: DedupRecord[], existing: DedupRecord[], limit = 3): Map<string, DuplicateCandidate[]> {
  const idx = new DuplicateIndex(kind);
  for (const e of existing) idx.add(e, 'existing');
  const out = new Map<string, DuplicateCandidate[]>();
  for (const r of incoming) {
    const c = idx.candidates(r, limit);
    if (c.length) out.set(r.id, c);
    idx.add(r, 'staged');
  }
  return out;
}

/** Plain-Turkish reason labels for the "birleştir / ayrı tut" card. */
export const DUPLICATE_REASON_LABEL: Record<DuplicateReason, string> = {
  tax_no: 'aynı VKN / TCKN', email: 'aynı e-posta', phone: 'aynı telefon', same_name: 'aynı ad', same_name_city: 'aynı ad ve şehir',
  similar_name: 'benzer ad', email_domain: 'aynı e-posta alan adı', same_org: 'aynı firma', other_city: 'farklı şehir',
};

/** "aynı VKN, benzer ad (%91)" */
export function describeCandidate(c: Pick<DuplicateCandidate, 'reasons' | 'score' | 'confidence'>): string {
  const parts = c.reasons.map((r) => DUPLICATE_REASON_LABEL[r]);
  return `${parts.join(', ')}${c.confidence === 'probable' ? ` (benzerlik %${Math.round(c.score * 100)})` : ''}`;
}
