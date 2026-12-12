// v0.6 K-1 backfill (migration 032): existing plain customer contact data → encrypted columns + blind index, plain columns
// NULLed, then the 032 CHECK constraints are validated. Runs from `migrate` right after the SQL files (it needs the key, which
// SQL files never see). Idempotent: only rows that still hold plain customer contact data (or lack a blind index) are touched.
// The worker runs it once at start too (as mice_app, per tenant): a deployment whose migrate step has no GUEST_DATA_KEY
// (docker-compose keeps app secrets out of the migrate container) still gets its data encrypted.
// The staleness trigger is told (app.pii_migration) that this is a storage change, not a data change; the audit trigger strips
// the plain values from the before-image (032 audit_row).
import type pg from 'pg';
import { CONTACT_PGP_OPTS, blindTokens, customerDataKeys } from '../lib/crypto.js';

type Log = (s: string) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type R = Record<string, any>;

const clean = (v: unknown): string | null => (v == null || String(v).trim() === '' ? null : String(v).trim());
const enc = (p: string, k: string) => `CASE WHEN ${p}::text IS NULL THEN NULL ELSE pgp_sym_encrypt(${p}::text, ${k}, '${CONTACT_PGP_OPTS}') END`;

async function columnExists(client: pg.ClientBase, table: string, column: string): Promise<boolean> {
  return (await client.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`, [table, column])).rows.length > 0;
}

/** Returns the number of rows changed. */
export async function backfillContactPii(client: pg.ClientBase, keyMaterial: string, log: Log = () => {}): Promise<number> {
  if (!(await columnExists(client, 'customers', 'pii_bidx'))) return 0;
  const k = customerDataKeys(keyMaterial);
  let changed = 0;
  // superuser / owner: tenants listed directly; each tenant in its own transaction with its RLS context
  const tenants = (await client.query<{ id: string }>('SELECT id FROM tenants UNION SELECT t FROM app_tenant_ids() AS t')
    .catch(() => client.query<{ id: string }>('SELECT id FROM tenants'))).rows.map((r) => r.id);
  for (const tenantId of tenants) {
    await client.query('BEGIN');
    try {
      await client.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.pii_migration', 'on', true), set_config('app.actor_type', 'system', true)`, [tenantId]);
      // ---- customers: every row with plain e-mail / phone (company card or contacts array)
      const cs = (await client.query<R>(
        `SELECT id, email, phone, contacts, email_enc IS NOT NULL AS has_email_enc, phone_enc IS NOT NULL AS has_phone_enc, contacts_enc IS NOT NULL AS has_contacts_enc
           FROM customers WHERE email IS NOT NULL OR phone IS NOT NULL
             OR jsonb_path_exists(COALESCE(contacts, '[]'::jsonb), '$[*] ? (exists(@.email) || exists(@.phone))')`)).rows;
      for (const c of cs) {
        const contacts = (Array.isArray(c.contacts) ? c.contacts : []).map((x: R) => ({
          name: String(x?.name ?? '').trim(), ...(clean(x?.title) ? { title: clean(x.title) } : {}),
          ...(clean(x?.email) ? { email: clean(x.email) } : {}), ...(clean(x?.phone) ? { phone: clean(x.phone) } : {}),
        }));
        const names = contacts.map((x: R) => ({ name: x.name, ...(x.title ? { title: x.title } : {}) }));
        const hasPii = contacts.some((x: R) => x.email || x.phone);
        // existing ciphertext (a partly migrated row) is never replaced by an older plain value
        const bidx = blindTokens(k.bidx, { emails: [c.email, ...contacts.map((x: R) => x.email)], phones: [c.phone, ...contacts.map((x: R) => x.phone)] });
        await client.query(
          `UPDATE customers SET email = NULL, phone = NULL, contacts = $2::jsonb,
             email_enc = COALESCE(email_enc, ${enc('$3', '$6')}), phone_enc = COALESCE(phone_enc, ${enc('$4', '$6')}),
             contacts_enc = CASE WHEN contacts_enc IS NOT NULL OR $5::text IS NULL THEN contacts_enc ELSE ${enc('$5', '$6')} END,
             pii_bidx = ARRAY(SELECT DISTINCT x FROM unnest(pii_bidx || $7::text[]) x) WHERE id = $1`,
          [c.id, JSON.stringify(names), clean(c.email), clean(c.phone), hasPii ? JSON.stringify(contacts) : null, k.enc, bidx]);
        changed++;
      }
      // ---- contacts: customer / unlinked → encrypted; every row gets its blind index
      const ps = (await client.query<R>(
        `SELECT id, supplier_id, email, phone, mobile, notes FROM contacts
          WHERE (supplier_id IS NULL AND (email IS NOT NULL OR phone IS NOT NULL OR mobile IS NOT NULL OR notes IS NOT NULL))
             OR (supplier_id IS NOT NULL AND pii_bidx = '{}' AND (email IS NOT NULL OR phone IS NOT NULL OR mobile IS NOT NULL))`)).rows;
      for (const p of ps) {
        const bidx = blindTokens(k.bidx, { emails: [p.email], phones: [p.phone, p.mobile] });
        if (p.supplier_id) {
          await client.query('UPDATE contacts SET pii_bidx = $2 WHERE id = $1', [p.id, bidx]);
        } else {
          await client.query(
            `UPDATE contacts SET email = NULL, phone = NULL, mobile = NULL, notes = NULL,
               email_enc = COALESCE(email_enc, ${enc('$2', '$6')}), phone_enc = COALESCE(phone_enc, ${enc('$3', '$6')}),
               mobile_enc = COALESCE(mobile_enc, ${enc('$4', '$6')}), notes_enc = COALESCE(notes_enc, ${enc('$5', '$6')}),
               pii_bidx = ARRAY(SELECT DISTINCT x FROM unnest(pii_bidx || $7::text[]) x) WHERE id = $1`,
            [p.id, clean(p.email), clean(p.phone), clean(p.mobile), clean(p.notes), k.enc, bidx]);
        }
        changed++;
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  }
  // every row is encrypted now → the guards hold for old rows too
  for (const [t, c] of [['customers', 'customers_contact_pii_encrypted'], ['contacts', 'contacts_customer_pii_encrypted']]) {
    const nv = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND NOT convalidated`, [c])).rows.length;
    // only the owner may validate (migrate); the worker's run (mice_app) leaves that to the next `migrate`
    if (nv) await client.query(`ALTER TABLE ${t} VALIDATE CONSTRAINT ${c}`).catch((e) => log(`K-1: ${c} not validated yet (${(e as Error).message})`));
  }
  if (changed) log(`K-1: ${changed} customer / contact row(s) encrypted (blind index added)`);
  return changed;
}
