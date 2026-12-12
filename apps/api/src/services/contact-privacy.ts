// v0.6 K-1 (ürün sahibi kararı 09.12.2026, docs/12 K-1) — iş kişisi iletişim verisinin gizliliği.
//
//   * Customer contact data (customers.email / phone / contacts[].email|phone, contacts of customer companies and unlinked
//     contacts) is encrypted at rest with pgcrypto (key derived from GUEST_DATA_KEY, lib/crypto.ts customerDataKeys) and carries
//     a blind index (`pii_bidx`, HMAC tokens) for exact search / duplicate detection. Supplier contact data stays plain.
//   * Admin sees everything. Other staff get masked e-mail / phone in every list, EXCEPT records of their own active projects
//     (owner, D-2 core team = owner's team / team leader, assigned field staff) and customers they own / back up (K-04).
//   * "Göster" (revealRecord) shows one record in full: logged in contact_access_log (who, what, when) and, for non-admins outside
//     their own projects, limited per day by the rule `contactRevealDailyLimit`.
//   * List export (CSV / XLSX) is admin only, or for a user with an admin-granted, time-limited "toplu veri erişimi"
//     (users.bulk_data_access_until, P-2 pattern). Every export and grant is logged.
//   * None of this data is ever sent to the AI model (no AI call reads contacts / customer e-mail / phone).
// Honest limit (docs/09): a browser cannot prevent copying what it shows; masking, the reveal log / limit and the export gate are
// the real controls.
import ExcelJS from 'exceljs';
import type {
  BusinessContact, BusinessContactPage, ContactAccessLogEntry, ContactPrivacyStatus, ContactRecordKind, ContactRevealResult, Customer, Supplier,
} from '@mice/shared';
import {
  blindSearchInput, bulkAccessActive, contactVisibleUnmasked, isMaskedValue, localDate, maskEmail, maskPhone, revealAllowed,
  type ContactViewer,
} from '@mice/domain';
import type { Ctx } from '../context.js';
import { AppError, badRequest, forbidden, notFound } from '../errors.js';
import { CONTACT_PGP_OPTS, blindToken, blindTokens, customerDataKeys } from '../lib/crypto.js';
import { iso } from '../lib/dates.js';
import { mapCustomer, type Row } from '../lib/mappers.js';

// ------------------------------------------------------------------ keys + SQL fragments
export function contactKeys(ctx: Ctx) {
  return customerDataKeys(ctx.deps.config.guestDataKey);
}

/** Decrypted customer columns for `SELECT c.*, ${CUSTOMER_PII_COLS('c', '$2')}` → mapCustomer reads the aliases. */
export const CUSTOMER_PII_COLS = (alias: string, keyParam: string) =>
  `customer_contacts_dec(${alias}.contacts_enc, ${alias}.contacts, ${keyParam}) AS contacts_full,
   COALESCE(pgp_sym_decrypt(${alias}.email_enc, ${keyParam}), ${alias}.email) AS email_dec,
   COALESCE(pgp_sym_decrypt(${alias}.phone_enc, ${keyParam}), ${alias}.phone) AS phone_dec`;

/** Decrypted contacts array only (server-side use: drafts' recipient, inbound matching). */
export const CUSTOMER_CONTACTS_SQL = (alias: string, keyParam: string) => `customer_contacts_dec(${alias}.contacts_enc, ${alias}.contacts, ${keyParam})`;

const CONTACT_PII_COLS = (alias: string, keyParam: string) =>
  `COALESCE(${alias}.email, pgp_sym_decrypt(${alias}.email_enc, ${keyParam})) AS email_dec,
   COALESCE(${alias}.phone, pgp_sym_decrypt(${alias}.phone_enc, ${keyParam})) AS phone_dec,
   COALESCE(${alias}.mobile, pgp_sym_decrypt(${alias}.mobile_enc, ${keyParam})) AS mobile_dec`;

const encSql = (param: string, keyParam: string) => `CASE WHEN ${param}::text IS NULL THEN NULL ELSE pgp_sym_encrypt(${param}::text, ${keyParam}, '${CONTACT_PGP_OPTS}') END`;

// ------------------------------------------------------------------ customer contact data (encrypted)
export interface CustomerContactIn { name: string; email?: string | null; phone?: string | null; title?: string | null }
export interface CustomerPii { email: string | null; phone: string | null; contacts: CustomerContactIn[] }

const clean = (v: unknown): string | null => (v == null || String(v).trim() === '' ? null : String(v).trim());

function normContacts(list: CustomerContactIn[] | null | undefined): CustomerContactIn[] {
  return (list ?? []).map((c) => {
    const o: CustomerContactIn = { name: String(c.name ?? '').trim() };
    if (clean(c.title)) o.title = clean(c.title);
    if (clean(c.email)) o.email = clean(c.email);
    if (clean(c.phone)) o.phone = clean(c.phone);
    return o;
  });
}

/** Current decrypted customer contact data. */
export async function readCustomerPii(ctx: Ctx, id: string): Promise<CustomerPii | null> {
  const r = (await ctx.db.query(`SELECT ${CUSTOMER_PII_COLS('c', '$2')} FROM customers c WHERE c.id = $1`, [id, contactKeys(ctx).enc])).rows[0];
  if (!r) return null;
  return { email: r.email_dec ?? null, phone: r.phone_dec ?? null, contacts: normContacts(r.contacts_full) };
}

/**
 * Writes a customer's contact data encrypted (+ names-only `contacts`, blind index); plain columns are NULLed. A value that is
 * a mask ("a***@…", what a non-admin saw) keeps the stored value — a masked form never overwrites real data. `fillOnly`: only
 * empty fields are filled (import "birleştir"). Unchanged data is not rewritten (fresh ciphertext would mark documents stale).
 */
export async function writeCustomerPii(ctx: Ctx, id: string, next: Partial<CustomerPii>, opts: { fillOnly?: boolean } = {}): Promise<void> {
  const cur = (await readCustomerPii(ctx, id)) ?? { email: null, phone: null, contacts: [] };
  const pick = (n: string | null | undefined, c: string | null) => {
    if (n === undefined || isMaskedValue(n)) return c;
    if (opts.fillOnly) return c ?? clean(n);
    return clean(n);
  };
  let contacts = cur.contacts;
  if (next.contacts !== undefined && next.contacts !== null) {
    const incoming = normContacts(next.contacts);
    if (opts.fillOnly) {
      contacts = [...cur.contacts, ...incoming.filter((x) => !cur.contacts.some((c) => c.name === x.name && c.email === x.email))];
    } else {
      // a masked contact field → the stored value of the same contact (by position, else by name)
      contacts = incoming.map((x, i) => {
        const old = cur.contacts[i]?.name === x.name ? cur.contacts[i] : cur.contacts.find((c) => c.name === x.name);
        const o = { ...x };
        if (isMaskedValue(o.email)) { if (old?.email) o.email = old.email; else delete o.email; }
        if (isMaskedValue(o.phone)) { if (old?.phone) o.phone = old.phone; else delete o.phone; }
        return o;
      });
    }
  }
  const out: CustomerPii = { email: pick(next.email, cur.email), phone: pick(next.phone, cur.phone), contacts };
  const legacy = (await ctx.db.query('SELECT email, phone, contacts FROM customers WHERE id = $1', [id])).rows[0];
  const hasLegacyPlain = !!legacy && (legacy.email != null || legacy.phone != null
    || (Array.isArray(legacy.contacts) && legacy.contacts.some((c: Row) => c && (c.email != null || c.phone != null))));
  if (!hasLegacyPlain && JSON.stringify(out) === JSON.stringify(cur)) return;
  const k = contactKeys(ctx);
  const names = out.contacts.map((c) => ({ name: c.name, ...(c.title ? { title: c.title } : {}) }));
  const hasContactPii = out.contacts.some((c) => c.email || c.phone);
  const bidx = blindTokens(k.bidx, { emails: [out.email, ...out.contacts.map((c) => c.email)], phones: [out.phone, ...out.contacts.map((c) => c.phone)] });
  await ctx.db.query(
    `UPDATE customers SET email = NULL, phone = NULL, contacts = $2::jsonb, email_enc = ${encSql('$3', '$6')}, phone_enc = ${encSql('$4', '$6')},
       contacts_enc = ${encSql('$5', '$6')}, pii_bidx = $7 WHERE id = $1`,
    [id, JSON.stringify(names), out.email, out.phone, hasContactPii ? JSON.stringify(out.contacts) : null, k.enc, bidx]);
}

/** Insert of a new customer: plain columns + names only; the contact data goes through writeCustomerPii. */
export function customerNamesOnly(contacts: CustomerContactIn[] | null | undefined): { name: string; title?: string }[] {
  return normContacts(contacts).map((c) => ({ name: c.name, ...(c.title ? { title: c.title } : {}) }));
}

/** Bulk insert helper (import commit): the encrypted columns + blind index for one customer row. */
export function customerPiiForInsert(ctx: Ctx, pii: CustomerPii): { contacts: { name: string; title?: string }[]; email: string | null; phone: string | null; contacts_full: string | null; bidx: string[] } {
  const k = contactKeys(ctx);
  const contacts = normContacts(pii.contacts);
  return {
    contacts: contacts.map((c) => ({ name: c.name, ...(c.title ? { title: c.title } : {}) })),
    email: clean(pii.email), phone: clean(pii.phone),
    contacts_full: contacts.some((c) => c.email || c.phone) ? JSON.stringify(contacts) : null,
    bidx: blindTokens(k.bidx, { emails: [pii.email, ...contacts.map((c) => c.email)], phones: [pii.phone, ...contacts.map((c) => c.phone)] }),
  };
}

/** SQL expression list to encrypt the jsonb_to_recordset columns of customerPiiForInsert (x.email, x.phone, x.contacts_full). */
export const CUSTOMER_INSERT_ENC = (keyParam: string) => ({
  email: encSql('x.email', keyParam), phone: encSql('x.phone', keyParam), contacts: encSql('x.contacts_full', keyParam),
});

/** Customer ids whose blind index has this e-mail / phone (exact; no decryption). */
export async function customersByContact(ctx: Ctx, v: { email?: string | null; phone?: string | null }): Promise<string[]> {
  const k = contactKeys(ctx);
  const toks = blindTokens(k.bidx, { emails: [v.email], phones: [v.phone] }).filter((t) => !t.startsWith('d:'));
  if (!toks.length) return [];
  // v0.6 kayıt birleştirme: a hit on a merged customer resolves to the surviving customer
  return (await ctx.db.query(
    `SELECT s.id FROM customers s WHERE s.id IN (SELECT COALESCE(c.merged_into, c.id) FROM customers c WHERE c.pii_bidx && $1::text[]) ORDER BY s.created_at`,
    [toks])).rows.map((r) => r.id);
}

/** v0.6 kayıt birleştirme: the customers themselves plus the customers merged into them (open projects that were not moved still
 *  point at the merged record — project lookups use both). */
export async function customerAliasIds(ctx: Ctx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  return (await ctx.db.query('SELECT id FROM customers WHERE id = ANY($1::uuid[]) OR merged_into = ANY($1::uuid[])', [ids])).rows.map((r) => r.id);
}

// ------------------------------------------------------------------ business contacts (contacts table)
export interface ContactPiiIn { email?: string | null; phone?: string | null; mobile?: string | null; notes?: string | null }

/** contacts rows: supplier contact → plain columns; customer / unlinked contact → *_enc. Blind index for every row. */
export const CONTACT_INSERT_COLS = (keyParam: string) => ({
  email: `CASE WHEN x.supplier_id IS NOT NULL THEN x.email END`, phone: `CASE WHEN x.supplier_id IS NOT NULL THEN x.phone END`,
  mobile: `CASE WHEN x.supplier_id IS NOT NULL THEN x.mobile END`, notes: `CASE WHEN x.supplier_id IS NOT NULL THEN x.notes END`,
  email_enc: `CASE WHEN x.supplier_id IS NULL THEN ${encSql('x.email', keyParam)} END`,
  phone_enc: `CASE WHEN x.supplier_id IS NULL THEN ${encSql('x.phone', keyParam)} END`,
  mobile_enc: `CASE WHEN x.supplier_id IS NULL THEN ${encSql('x.mobile', keyParam)} END`,
  notes_enc: `CASE WHEN x.supplier_id IS NULL THEN ${encSql('x.notes', keyParam)} END`,
});

export function contactBidx(ctx: Ctx, v: ContactPiiIn): string[] {
  return blindTokens(contactKeys(ctx).bidx, { emails: [v.email], phones: [v.phone, v.mobile] });
}

/**
 * "Birleştir" (import) into an existing contact: fills only EMPTY fields (never overwrites), links an unlinked contact to the
 * organisation, and stores the result plain (supplier contact) or encrypted (customer / unlinked).
 */
export async function mergeIntoContact(ctx: Ctx, id: string, d: ContactPiiIn & {
  jobTitle?: string | null; city?: string | null; organization?: string | null; supplierId?: string | null; customerId?: string | null;
}): Promise<void> {
  const k = contactKeys(ctx);
  const cur = (await ctx.db.query(
    `SELECT c.*, ${CONTACT_PII_COLS('c', '$2')}, COALESCE(c.notes, pgp_sym_decrypt(c.notes_enc, $2)) AS notes_dec FROM contacts c WHERE c.id = $1 FOR UPDATE`,
    [id, k.enc])).rows[0];
  if (!cur) throw notFound('Kişi');
  const unlinked = !cur.supplier_id && !cur.customer_id;
  const supplierId = cur.supplier_id ?? (unlinked ? d.supplierId ?? null : null);
  const customerId = cur.customer_id ?? (unlinked && !d.supplierId ? d.customerId ?? null : null);
  const v = {
    email: cur.email_dec ?? clean(d.email), phone: cur.phone_dec ?? clean(d.phone), mobile: cur.mobile_dec ?? clean(d.mobile), notes: cur.notes_dec ?? clean(d.notes),
  };
  const plain = !!supplierId;
  await ctx.db.query(
    `UPDATE contacts SET job_title = COALESCE(job_title, $2), city = COALESCE(city, $3), organization_name = COALESCE(organization_name, $4),
       supplier_id = $5, customer_id = $6,
       email = CASE WHEN $7 THEN $8 END, phone = CASE WHEN $7 THEN $9 END, mobile = CASE WHEN $7 THEN $10 END, notes = CASE WHEN $7 THEN $11 END,
       email_enc = CASE WHEN $7 THEN NULL ELSE ${encSql('$8', '$12')} END, phone_enc = CASE WHEN $7 THEN NULL ELSE ${encSql('$9', '$12')} END,
       mobile_enc = CASE WHEN $7 THEN NULL ELSE ${encSql('$10', '$12')} END, notes_enc = CASE WHEN $7 THEN NULL ELSE ${encSql('$11', '$12')} END,
       pii_bidx = $13 WHERE id = $1`,
    [id, clean(d.jobTitle), clean(d.city), clean(d.organization), supplierId, customerId, plain, v.email, v.phone, v.mobile, v.notes, k.enc,
      contactBidx(ctx, v)]);
}

/**
 * v0.6 kayıt birleştirme: overwrites a contact's organisation link and contact data (merge "hayatta kalan" values). Stored plain
 * for a supplier contact, encrypted for a customer / unlinked contact (K-1), blind index refreshed.
 */
export async function writeContactPii(ctx: Ctx, id: string, d: ContactPiiIn & { supplierId: string | null; customerId: string | null }): Promise<void> {
  const k = contactKeys(ctx);
  const v = { email: clean(d.email), phone: clean(d.phone), mobile: clean(d.mobile), notes: clean(d.notes) };
  const plain = !!d.supplierId;
  await ctx.db.query(
    `UPDATE contacts SET supplier_id = $2, customer_id = $3,
       email = CASE WHEN $4 THEN $5 END, phone = CASE WHEN $4 THEN $6 END, mobile = CASE WHEN $4 THEN $7 END, notes = CASE WHEN $4 THEN $8 END,
       email_enc = CASE WHEN $4 THEN NULL ELSE ${encSql('$5', '$9')} END, phone_enc = CASE WHEN $4 THEN NULL ELSE ${encSql('$6', '$9')} END,
       mobile_enc = CASE WHEN $4 THEN NULL ELSE ${encSql('$7', '$9')} END, notes_enc = CASE WHEN $4 THEN NULL ELSE ${encSql('$8', '$9')} END,
       pii_bidx = $10 WHERE id = $1`,
    [id, d.supplierId, plain ? null : d.customerId, plain, v.email, v.phone, v.mobile, v.notes, k.enc, contactBidx(ctx, v)]);
}

/** Decrypted contact row (server-side: merge compare). */
export async function contactRowDecrypted(ctx: Ctx, id: string): Promise<Row | null> {
  return (await ctx.db.query(
    `SELECT c.*, ${CONTACT_PII_COLS('c', '$2')}, COALESCE(c.notes, pgp_sym_decrypt(c.notes_enc, $2)) AS notes_dec FROM contacts c WHERE c.id = $1`,
    [id, contactKeys(ctx).enc])).rows[0] ?? null;
}

// ------------------------------------------------------------------ who sees what
const viewerCache = new WeakMap<Ctx, Promise<ContactViewer>>();

/** The user's scope: admin, or the customers / suppliers of their own active projects (+ K-04 customers they own / back up). */
export function contactViewer(ctx: Ctx): Promise<ContactViewer> {
  let p = viewerCache.get(ctx);
  if (!p) {
    p = (async () => {
      const u = ctx.user;
      if (!u) return { isAdmin: false, customerIds: new Set<string>(), supplierIds: new Set<string>() };
      if (u.role === 'admin') return { isAdmin: true, customerIds: new Set<string>(), supplierIds: new Set<string>() };
      const { rows } = await ctx.db.query(
        `WITH me AS (SELECT team_id FROM users WHERE id = $1),
         mine AS (
           SELECT p.id, p.customer_id FROM projects p LEFT JOIN users o ON o.id = p.owner_id
            WHERE NOT p.historical AND p.outcome IN ('open', 'won') AND p.closed_at IS NULL AND (
              p.owner_id = $1
              OR (o.team_id IS NOT NULL AND o.team_id = (SELECT team_id FROM me))
              OR EXISTS (SELECT 1 FROM teams t WHERE t.id = o.team_id AND t.leader_id = $1 AND t.active)
              OR EXISTS (SELECT 1 FROM project_field_staff f WHERE f.project_id = p.id AND f.user_id = $1 AND f.active)))
         SELECT 'c' AS k, customer_id AS id FROM mine WHERE customer_id IS NOT NULL
         UNION SELECT 'c', id FROM customers WHERE relationship_owner_id = $1 OR backup_owner_id = $1
         UNION SELECT 's', r.supplier_id FROM rfqs r JOIN mine m ON m.id = r.project_id
         UNION SELECT 's', o.supplier_id FROM supplier_offers o JOIN mine m ON m.id = o.project_id`, [u.id]);
      return {
        isAdmin: false,
        customerIds: new Set(rows.filter((r) => r.k === 'c').map((r) => r.id as string)),
        supplierIds: new Set(rows.filter((r) => r.k === 's').map((r) => r.id as string)),
      };
    })();
    viewerCache.set(ctx, p);
  }
  return p;
}

export function maskCustomer(c: Customer, viewer: ContactViewer): Customer {
  if (contactVisibleUnmasked(viewer, { customerId: c.id })) return { ...c, piiMasked: false };
  return {
    ...c, piiMasked: true, email: maskEmail(c.email), phone: maskPhone(c.phone),
    contacts: c.contacts.map((x) => ({
      ...x, ...(x.email ? { email: maskEmail(x.email) ?? undefined } : {}), ...(x.phone ? { phone: maskPhone(x.phone) ?? undefined } : {}),
    })),
  };
}

export function maskSupplier(s: Supplier, viewer: ContactViewer): Supplier {
  if (contactVisibleUnmasked(viewer, { supplierId: s.id })) return { ...s, piiMasked: false };
  return {
    ...s, piiMasked: true, email: maskEmail(s.email), phone: maskPhone(s.phone),
    contactEmail: maskEmail(s.contactEmail), contactPhone: maskPhone(s.contactPhone),
  };
}

export async function maskCustomers(ctx: Ctx, list: Customer[]): Promise<Customer[]> {
  const v = await contactViewer(ctx);
  return list.map((c) => maskCustomer(c, v));
}
export async function maskSuppliers(ctx: Ctx, list: Supplier[]): Promise<Supplier[]> {
  const v = await contactViewer(ctx);
  return list.map((s) => maskSupplier(s, v));
}

/** Supplier PATCH from a masked form: a mask never overwrites the stored value. */
export function dropMaskedSupplierFields<T extends Record<string, unknown>>(input: T): T {
  const out = { ...input };
  for (const k of ['email', 'phone', 'contactEmail', 'contactPhone'] as const) if (isMaskedValue(out[k])) delete out[k];
  return out;
}

// ------------------------------------------------------------------ customers list / single (decrypted, then masked)
export async function listCustomersFor(ctx: Ctx, opts: { includeMerged?: boolean } = {}): Promise<Customer[]> {
  // v0.6 kayıt birleştirme: merged customers are hidden by default ("birleştirilmiş kayıtları göster" → includeMerged)
  const rows = (await ctx.db.query(
    `SELECT c.*, ${CUSTOMER_PII_COLS('c', '$1')}, m.name AS merged_into_name FROM customers c LEFT JOIN customers m ON m.id = c.merged_into
      ${opts.includeMerged ? '' : 'WHERE c.merged_into IS NULL'} ORDER BY c.name`, [contactKeys(ctx).enc])).rows;
  return maskCustomers(ctx, rows.map(mapCustomer));
}

/** Customer row with decrypted contact data (server-side use and mapCustomer). */
export async function customerRowDecrypted(ctx: Ctx, id: string): Promise<Row | null> {
  return (await ctx.db.query(
    `SELECT c.*, ${CUSTOMER_PII_COLS('c', '$2')}, (SELECT m.name FROM customers m WHERE m.id = c.merged_into) AS merged_into_name FROM customers c WHERE c.id = $1`,
    [id, contactKeys(ctx).enc])).rows[0] ?? null;
}

// ------------------------------------------------------------------ business contacts list
function mapContact(r: Row, viewer: ContactViewer): BusinessContact {
  const clear = contactVisibleUnmasked(viewer, { customerId: r.customer_id, supplierId: r.supplier_id });
  const m = (v: string | null, f: (x: string | null) => string | null) => (clear ? v ?? null : f(v ?? null));
  return {
    id: r.id, fullName: r.full_name, jobTitle: r.job_title ?? null,
    email: m(r.email_dec, maskEmail), phone: m(r.phone_dec, maskPhone), mobile: m(r.mobile_dec, maskPhone),
    supplierId: r.supplier_id ?? null, customerId: r.customer_id ?? null, organizationName: r.organization_name ?? null, city: r.city ?? null,
    status: r.status, piiMasked: !clear, encrypted: !r.supplier_id,
    // v0.6 kayıt birleştirme
    mergedInto: r.merged_into ?? null, mergedIntoName: r.merged_into_name ?? null,
  };
}

export interface ContactFilter { q?: string; customerId?: string; supplierId?: string; status?: 'active' | 'passive' | 'merged'; offset?: number; limit?: number; includeMerged?: boolean }

export async function listContacts(ctx: Ctx, f: ContactFilter): Promise<BusinessContactPage> {
  const k = contactKeys(ctx);
  const p: unknown[] = [k.enc];
  const where: string[] = [];
  const add = (sql: string, v: unknown) => { p.push(v); where.push(sql.split('?').join(`$${p.length}`)); };
  if (f.status) add('c.status = ?', f.status);
  else if (!f.includeMerged) where.push(`c.status <> 'merged'`);
  if (f.customerId) add('c.customer_id = ?', f.customerId);
  if (f.supplierId) add('c.supplier_id = ?', f.supplierId);
  const q = f.q?.trim();
  if (q) {
    // a whole e-mail / phone → exact match through the blind index (works for encrypted rows); otherwise name / company
    const b = blindSearchInput(q);
    if (b) add('c.pii_bidx @> ARRAY[?]::text[]', blindToken(k.bidx, b));
    else add(`(c.full_name ILIKE ? OR c.organization_name ILIKE ?)`, `%${q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`);
  }
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
  const offset = Math.max(f.offset ?? 0, 0);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  // $1 (the key) is only used by the row query; typed here so the count shares the parameter list
  const total = Number((await ctx.db.query(`SELECT count(*)::int AS n FROM contacts c ${w ? `${w} AND` : 'WHERE'} $1::text IS NOT NULL`, p)).rows[0].n);
  const rows = (await ctx.db.query(
    `SELECT c.*, ${CONTACT_PII_COLS('c', '$1')}, (SELECT m.full_name FROM contacts m WHERE m.id = c.merged_into) AS merged_into_name
       FROM contacts c ${w} ORDER BY c.full_name, c.id LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  const viewer = await contactViewer(ctx);
  return { items: rows.map((r) => mapContact(r, viewer)), total, offset, limit };
}

// ------------------------------------------------------------------ "Göster" (single-record reveal)
async function revealsUsedToday(ctx: Ctx): Promise<number> {
  const rules = await ctx.rules();
  const tz = rules.businessHours.timezone;
  const today = localDate(ctx.now(), tz);
  return Number((await ctx.db.query(
    `SELECT count(*)::int AS n FROM contact_access_log WHERE user_id = $1 AND action = 'reveal' AND counted AND at >= (($2::date)::timestamp AT TIME ZONE $3)`,
    [ctx.user!.id, today, tz])).rows[0].n);
}

function assertHumanStaff(ctx: Ctx): void {
  if (ctx.actor.type !== 'user' || !ctx.user) throw forbidden('Yalnız oturum açmış kullanıcı', 'HUMAN_ONLY');
}

export async function revealRecord(ctx: Ctx, kind: ContactRecordKind, id: string): Promise<ContactRevealResult> {
  assertHumanStaff(ctx);
  const k = contactKeys(ctx);
  let values: Record<string, unknown>;
  let scope: { customerId?: string | null; supplierId?: string | null };
  if (kind === 'customer') {
    const r = await customerRowDecrypted(ctx, id);
    if (!r) throw notFound('Müşteri');
    values = { email: r.email_dec ?? null, phone: r.phone_dec ?? null, contacts: normContacts(r.contacts_full) };
    scope = { customerId: r.id };
  } else if (kind === 'supplier') {
    const r = (await ctx.db.query('SELECT id, email, phone, contact_email, contact_phone FROM suppliers WHERE id = $1', [id])).rows[0];
    if (!r) throw notFound('Tedarikçi');
    values = { email: r.email, phone: r.phone, contactEmail: r.contact_email, contactPhone: r.contact_phone };
    scope = { supplierId: r.id };
  } else {
    const r = (await ctx.db.query(`SELECT c.id, c.supplier_id, c.customer_id, ${CONTACT_PII_COLS('c', '$2')} FROM contacts c WHERE c.id = $1`, [id, k.enc])).rows[0];
    if (!r) throw notFound('Kişi');
    values = { email: r.email_dec ?? null, phone: r.phone_dec ?? null, mobile: r.mobile_dec ?? null };
    scope = { customerId: r.customer_id, supplierId: r.supplier_id };
  }
  const viewer = await contactViewer(ctx);
  const counted = !contactVisibleUnmasked(viewer, scope);
  let remainingToday: number | null = null;
  if (counted) {
    const limit = Number((await ctx.rules()).contactRevealDailyLimit ?? 0);
    const used = await revealsUsedToday(ctx);
    const r = revealAllowed(used, limit);
    if (!r.allowed) {
      throw new AppError(429, 'REVEAL_LIMIT_REACHED', `Günlük "Göster" sınırı doldu (${limit}). Yarın yeniden deneyin veya yöneticinizden isteyin.`, { limit, used });
    }
    remainingToday = r.remaining;
  }
  await ctx.db.query(
    `INSERT INTO contact_access_log (tenant_id, user_id, action, record_kind, record_id, detail, counted, at)
     VALUES (app_tenant_id(), $1, 'reveal', $2, $3, $4, $5, $6)`,
    [ctx.user!.id, kind, id, JSON.stringify({ fields: Object.keys(values) }), counted, ctx.now()]);
  return { kind, id, values, remainingToday };
}

// ------------------------------------------------------------------ export (admin or bulk grant)
export async function privacyStatus(ctx: Ctx): Promise<ContactPrivacyStatus> {
  assertHumanStaff(ctx);
  const isAdmin = ctx.user!.role === 'admin';
  const until = ctx.user!.bulkDataAccessUntil ?? null;
  const active = bulkAccessActive(until, ctx.now());
  return {
    isAdmin, bulkDataAccessUntil: active ? until : null, canExport: isAdmin || active,
    revealDailyLimit: Number((await ctx.rules()).contactRevealDailyLimit ?? 0), revealsUsedToday: isAdmin ? 0 : await revealsUsedToday(ctx),
  };
}

export function assertBulkAccess(ctx: Ctx): void {
  assertHumanStaff(ctx);
  if (ctx.user!.role === 'admin') return;
  if (bulkAccessActive(ctx.user!.bulkDataAccessUntil ?? null, ctx.now())) return;
  throw forbidden('Liste dışa aktarımı yalnız yöneticide veya yöneticinin verdiği "toplu veri erişimi" ile', 'BULK_ACCESS_REQUIRED');
}

export type ExportEntity = 'contacts' | 'customers' | 'suppliers';
export interface ExportFile { fileName: string; mimeType: string; data: Buffer; rows: number }

/** CSV formula injection guard (= + - @ at the start of a cell). */
const safeCell = (v: unknown): string => {
  const s = v == null ? '' : Array.isArray(v) ? v.join(', ') : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};

export async function exportList(ctx: Ctx, entity: ExportEntity, format: 'csv' | 'xlsx'): Promise<ExportFile> {
  assertBulkAccess(ctx);
  const k = contactKeys(ctx);
  let header: string[];
  let rows: unknown[][];
  if (entity === 'customers') {
    header = ['Ad', 'Kısa kod', 'VKN', 'Şehir', 'E-posta', 'Telefon', 'Web', 'Kişiler'];
    rows = (await ctx.db.query(`SELECT c.*, ${CUSTOMER_PII_COLS('c', '$1')} FROM customers c WHERE c.merged_into IS NULL ORDER BY c.name`, [k.enc])).rows.map((r) => [
      r.name, r.short_code, r.tax_number, r.city, r.email_dec, r.phone_dec, r.website,
      normContacts(r.contacts_full).map((c) => [c.name, c.title, c.email, c.phone].filter(Boolean).join(' / ')).join('; '),
    ]);
  } else if (entity === 'suppliers') {
    header = ['Ad', 'Tür', 'Şehir', 'İlçe', 'Durum', 'Yetkili', 'E-posta', 'Telefon', 'Yetkili e-posta', 'Yetkili telefon', 'VKN'];
    rows = (await ctx.db.query('SELECT * FROM suppliers WHERE merged_into IS NULL ORDER BY name')).rows.map((r) => [
      r.name, (r.kinds ?? []).join(', '), r.city, r.district, r.status, r.contact_name, r.email, r.phone, r.contact_email, r.contact_phone, r.tax_number,
    ]);
  } else {
    header = ['Ad soyad', 'Unvan', 'Firma', 'Şehir', 'E-posta', 'Telefon', 'Cep', 'Tür', 'Durum'];
    rows = (await ctx.db.query(`SELECT c.*, ${CONTACT_PII_COLS('c', '$1')} FROM contacts c WHERE c.status <> 'merged' ORDER BY c.full_name`, [k.enc])).rows.map((r) => [
      r.full_name, r.job_title, r.organization_name, r.city, r.email_dec, r.phone_dec, r.mobile_dec,
      r.supplier_id ? 'tedarikçi' : r.customer_id ? 'müşteri' : '—', r.status,
    ]);
  }
  await ctx.db.query(
    `INSERT INTO contact_access_log (tenant_id, user_id, action, record_kind, row_count, detail, at) VALUES (app_tenant_id(), $1, 'export', $2, $3, $4, $5)`,
    [ctx.user!.id, entity === 'customers' ? 'customer' : entity === 'suppliers' ? 'supplier' : 'contact', rows.length,
      JSON.stringify({ list: entity, format, viaGrant: ctx.user!.role !== 'admin' }), ctx.now()]);
  const stamp = localDate(ctx.now(), (await ctx.rules()).businessHours.timezone);
  if (format === 'csv') {
    const esc = (s: string) => (/[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const text = '﻿' + [header, ...rows].map((r) => r.map((c) => esc(safeCell(c))).join(';')).join('\r\n') + '\r\n';
    return { fileName: `${entity}-${stamp}.csv`, mimeType: 'text/csv; charset=utf-8', data: Buffer.from(text, 'utf8'), rows: rows.length };
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(entity);
  ws.addRow(header).font = { bold: true };
  for (const r of rows) ws.addRow(r.map(safeCell));
  ws.columns.forEach((c) => { c.width = 24; });
  return {
    fileName: `${entity}-${stamp}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    data: Buffer.from(await wb.xlsx.writeBuffer()), rows: rows.length,
  };
}

// ------------------------------------------------------------------ "toplu veri erişimi" grant (admin, P-2 pattern)
export async function setBulkDataAccess(ctx: Ctx, userId: string, until: string | null): Promise<void> {
  assertHumanStaff(ctx);
  if (ctx.user!.role !== 'admin') throw forbidden('Toplu veri erişimini yalnız yönetici verir', 'ADMIN_ONLY');
  const target = (await ctx.db.query('SELECT id, bulk_data_access_until FROM users WHERE id = $1', [userId])).rows[0];
  if (!target) throw notFound('Kullanıcı');
  const now = ctx.now();
  if (until !== null) {
    const t = Date.parse(until);
    if (!Number.isFinite(t) || t <= now.getTime()) throw badRequest('Bitiş zamanı gelecekte olmalı', undefined, 'GRANT_END_IN_PAST');
    const maxDays = Number((await ctx.rules()).bulkDataAccessMaxDays ?? 7);
    if (t > now.getTime() + maxDays * 86_400_000) throw badRequest(`Toplu veri erişimi en fazla ${maxDays} gün verilebilir`, { maxDays }, 'GRANT_TOO_LONG');
  }
  await ctx.db.query('UPDATE users SET bulk_data_access_until = $2, bulk_data_access_by = $3, bulk_data_access_at = $4 WHERE id = $1',
    [userId, until ? new Date(until) : null, ctx.user!.id, now]);
  await ctx.db.query(
    `INSERT INTO contact_access_log (tenant_id, user_id, action, detail, at) VALUES (app_tenant_id(), $1, $2, $3, $4)`,
    [ctx.user!.id, until ? 'grant' : 'revoke', JSON.stringify({ targetUserId: userId, until }), now]);
}

export async function accessLog(ctx: Ctx, limit = 200): Promise<ContactAccessLogEntry[]> {
  if (ctx.user?.role !== 'admin') throw forbidden('Yalnız yönetici', 'ADMIN_ONLY');
  const { rows } = await ctx.db.query(
    `SELECT l.*, u.full_name FROM contact_access_log l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.at DESC, l.id DESC LIMIT $1`, [Math.min(limit, 1000)]);
  return rows.map((r) => ({
    id: r.id, userId: r.user_id, userName: r.full_name ?? null, action: r.action, recordKind: r.record_kind, recordId: r.record_id,
    rowCount: r.row_count, at: iso(r.at)!,
  }));
}
