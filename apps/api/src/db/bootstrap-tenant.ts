// Production bootstrap (pilot, docs/15 §5.3): ONE real agency (tenant) + its first admin — no demo data.
//
//   npm run bootstrap -w apps/api -- --agency "Acme MICE" --admin-email ayse@acme.com --admin-name "Ayşe Yılmaz" \
//        [--base-currency EUR|TRY|USD] [--iata yes|no] [--slug acme-mice] [--reissue-link]
//   docker compose run --rm bootstrap --agency "…" --admin-email … --admin-name "…"
//
// - The tenants row is the only insert that needs the OWNER connection (MIGRATION_DATABASE_URL): mice_app cannot create a
//   tenant under RLS. Everything else (rules, admin user, setup link) runs as mice_app (DATABASE_URL) inside withTenant().
// - Rules: DEFAULT_RULES only (+ the IATA answer). PRD v0.5 §20.12: a new agency starts with empty lists — no checklist
//   questions, suppliers, customers, price history or FX rows are copied.
// - The admin has NO password: a single-use setup link (72 h, only its SHA-256 stored) is printed to stdout. On it the admin
//   sets a password (strength check) and the app then asks for Face ID / device-key enrolment. Never a default password.
// - Idempotent: an existing slug WITH users is refused (exit 2); a slug left without users by an interrupted run is completed.
//   --reissue-link prints a fresh setup link while the first admin has not accepted yet (the old link stops working).
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { CURRENCIES, type Currency } from '@mice/shared';
import { closePool, initPool, withTenant, withoutTenant } from './pool.js';
import { seedRules, setRule } from '../services/rules.js';
import { createPendingUser, inviteLink, issueInvite, PENDING_PASSWORD_HASH } from '../services/invites.js';

export interface BootstrapOptions {
  agency: string;
  adminEmail: string;
  adminName: string;
  baseCurrency?: Currency;
  iata?: 'yes' | 'no' | null;
  slug?: string;
  reissueLink?: boolean;
}
export interface BootstrapResult {
  status: 'created' | 'resumed' | 'reissued';
  tenantId: string;
  slug: string;
  adminUserId: string;
  setupLink: string;
  expiresAt: string;
}
export class BootstrapError extends Error {
  constructor(message: string, readonly exitCode = 2) { super(message); }
}

const TR: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', i: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export function slugify(name: string): string {
  return name.toLocaleLowerCase('tr-TR').replace(/[çğıiöşüâîû]/g, (c) => TR[c] ?? c).normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
}

export function parseArgs(argv: string[]): BootstrapOptions {
  const val = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    if (i >= 0) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new BootstrapError(`--${name} bir değer ister`);
      return v;
    }
    const eq = argv.find((a) => a.startsWith(`--${name}=`));
    return eq ? eq.slice(name.length + 3) : undefined;
  };
  const agency = val('agency')?.trim();
  const adminEmail = val('admin-email')?.trim().toLowerCase();
  const adminName = val('admin-name')?.trim();
  if (!agency || !adminEmail || !adminName) throw new BootstrapError('Kullanım: bootstrap --agency "Acenta adı" --admin-email e-posta --admin-name "Ad Soyad" [--base-currency EUR|TRY|USD] [--iata yes|no] [--slug kısa-ad] [--reissue-link]');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) || adminEmail.length > 254) throw new BootstrapError(`Geçersiz e-posta: ${adminEmail}`);
  if (agency.length > 200 || adminName.length > 200) throw new BootstrapError('Ad en çok 200 karakter');
  const cur = (val('base-currency') ?? 'EUR').toUpperCase().replace(/^TL$/, 'TRY');
  if (!['EUR', 'TRY', 'USD'].includes(cur) || !(CURRENCIES as readonly string[]).includes(cur)) throw new BootstrapError('--base-currency EUR, TRY veya USD olmalı');
  const iataRaw = val('iata')?.toLowerCase();
  if (iataRaw !== undefined && !['yes', 'no', 'evet', 'hayir', 'hayır'].includes(iataRaw)) throw new BootstrapError('--iata yes veya no olmalı');
  const iata = iataRaw === undefined ? null : ['yes', 'evet'].includes(iataRaw) ? 'yes' : 'no';
  const slug = val('slug') ?? slugify(agency);
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug)) throw new BootstrapError(`Geçersiz kısa ad (slug): "${slug}" — --slug ile a-z, 0-9 ve - kullanarak verin`);
  return { agency, adminEmail, adminName, baseCurrency: cur as Currency, iata, slug, reissueLink: argv.includes('--reissue-link') };
}

/**
 * Creates the tenant (owner connection) and its first admin + setup link (mice_app pool, must be initialised).
 * @param ownerUrl MIGRATION_DATABASE_URL — used for the tenants row only
 */
export async function bootstrapTenant(o: BootstrapOptions, env: { ownerUrl: string; publicBaseUrl: string; now?: Date }): Promise<BootstrapResult> {
  const now = env.now ?? new Date();
  const slug = o.slug ?? slugify(o.agency);
  const email = o.adminEmail.trim().toLowerCase();
  const owner = new pg.Client({ connectionString: env.ownerUrl });
  await owner.connect();
  let tenantId: string;
  let status: BootstrapResult['status'] = 'created';
  try {
    const existing = (await owner.query<{ id: string; users: number }>(
      `SELECT t.id, (SELECT count(*)::int FROM users u WHERE u.tenant_id = t.id) AS users FROM tenants t WHERE t.slug = $1`, [slug])).rows[0];
    if (existing && existing.users > 0) {
      if (!o.reissueLink) throw new BootstrapError(`"${slug}" kısa adlı acenta zaten var; hiçbir şey değiştirilmedi (kurulum bağlantısını yenilemek için --reissue-link)`);
      tenantId = existing.id;
      status = 'reissued';
    } else if (existing) {
      tenantId = existing.id;
      status = 'resumed';
    } else {
      if (o.reissueLink) throw new BootstrapError(`"${slug}" kısa adlı acenta yok`);
      tenantId = (await owner.query<{ id: string }>(
        'INSERT INTO tenants (name, slug, base_currency) VALUES ($1, $2, $3) RETURNING id', [o.agency, slug, o.baseCurrency ?? 'EUR'])).rows[0].id;
    }
  } finally {
    await owner.end();
  }

  if (status !== 'reissued') {
    // login is by e-mail across tenants: the address must be free everywhere
    const taken = await withoutTenant((db) => db.query('SELECT 1 FROM auth_lookup_user($1)', [email]).then((r) => r.rowCount));
    if (taken) throw new BootstrapError(`${email} adresi başka bir kullanıcıda kayıtlı`);
  }
  return withTenant(tenantId, { type: 'system', id: null, device: 'bootstrap' }, async (db) => {
    let adminId: string;
    if (status === 'reissued') {
      const admin = (await db.query(`SELECT id, password_hash, active FROM users WHERE role = 'admin' AND lower(email) = $1`, [email])).rows[0];
      if (!admin) throw new BootstrapError(`${email} bu acentanın yöneticisi değil`);
      if (admin.active || admin.password_hash !== PENDING_PASSWORD_HASH) throw new BootstrapError('Yönetici hesabını zaten açtı; yeni bağlantı gerekmez (şifre sıfırlama değildir)');
      adminId = admin.id;
    } else {
      await seedRules(db, tenantId);
      const admin = await createPendingUser(db, { fullName: o.adminName, email, role: 'admin', authorityLevel: 'full', canSign: true, languages: ['tr'] });
      adminId = admin.id;
      // §20.11 kurulum sorusu "IATA'nız var mı?" (unanswered → 'unknown', asked again in Rules)
      if (o.iata) await setRule(db, 'iataStatus', o.iata === 'yes' ? 'iata' : 'non_iata', adminId, 'bootstrap');
    }
    const { token, expiresAt } = await issueInvite(db, { userId: adminId, purpose: 'bootstrap', createdBy: null, now });
    return { status, tenantId, slug, adminUserId: adminId, setupLink: inviteLink(env.publicBaseUrl, token), expiresAt: expiresAt.toISOString() };
  });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  (async () => {
    const opts = parseArgs(process.argv.slice(2));
    const ownerUrl = process.env.MIGRATION_DATABASE_URL;
    const appUrl = process.env.DATABASE_URL;
    if (!ownerUrl || !appUrl) throw new BootstrapError('MIGRATION_DATABASE_URL (sahip rolü, yalnız acenta kaydı için) ve DATABASE_URL (mice_app) gerekli');
    const publicBaseUrl = (process.env.PUBLIC_BASE_URL ?? '').replace(/\/$/, '');
    if (!publicBaseUrl) console.warn('UYARI: PUBLIC_BASE_URL boş — bağlantı göreli yazılır; başına uygulama adresini ekleyin.');
    initPool(appUrl);
    const r = await bootstrapTenant(opts, { ownerUrl, publicBaseUrl });
    console.log([
      r.status === 'created' ? `Acenta açıldı: ${opts.agency} (kısa ad: ${r.slug}, ana para birimi: ${opts.baseCurrency})`
        : r.status === 'resumed' ? `Yarım kalan kurulum tamamlandı: ${r.slug}` : `Yeni kurulum bağlantısı üretildi (eskisi geçersiz): ${r.slug}`,
      `Yönetici: ${opts.adminName} <${opts.adminEmail}>`,
      '',
      'TEK KULLANIMLIK KURULUM BAĞLANTISI (yalnız yöneticiye, güvenli kanaldan iletin):',
      `  ${r.setupLink}`,
      `  Geçerlilik: ${r.expiresAt} tarihine kadar. Bağlantıda şifre belirlenir; ardından Face ID / cihaz anahtarı eklenir.`,
      '',
      'Varsayılan şifre YOKTUR. Kurallar varsayılan değerlerle açıldı; kontrol listesi, tedarikçi ve müşteri listeleri boş.',
    ].join('\n'));
    await closePool();
  })().catch(async (e) => {
    console.error(e instanceof BootstrapError ? `HATA: ${e.message}` : e);
    await closePool().catch(() => {});
    process.exit(e instanceof BootstrapError ? e.exitCode : 1);
  });
}
