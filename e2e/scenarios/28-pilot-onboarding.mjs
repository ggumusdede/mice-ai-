// Senaryo 28 — Pilot açılışı (docs/15 §9): yönetici Kullanıcılar ekranından ekip üyesi davet eder → davet edilen kişi tek
// kullanımlık /davet bağlantısında şifresini belirler (zayıf şifre reddedilir) → giriş yapar, Face ID adımını "Şimdilik geç"
// ile atlar → bağlantı ikinci kez kullanılamaz. KVKK: aydınlatma metni linki boşken rooming formunun altında nötr metin,
// yönetici Kurallar'dan link girince link görünür (kural sonunda geri alınır).
import { scenario, step, as, expect, must, shot, newPage, BASE, RUN } from '../lib/harness.mjs';
import { signedProject, withRules } from '../lib/setup.mjs';

const EMAIL = `davet-${RUN.toLowerCase()}@demo.test`;
const PASSWORD = 'Lale-Bahcesi-2027';
let restore = null;

await scenario('28-pilot-onboarding', async () => {
  const boss = await as('admin@demo.test', 'admin');
  let link = '';

  await step('Admin invites a new sales clerk from the Users page', async () => {
    await boss.goto(`${BASE}/yonetim/kullanicilar`);
    const card = boss.locator('.card', { hasText: 'Kullanıcı davet et' });
    await card.getByLabel('Ad', { exact: true }).fill(`Davetli Satışçı ${RUN}`);
    await card.getByLabel('E-posta').fill(EMAIL);
    await card.getByLabel('Davet rolü').selectOption('clerk_sales');
    await card.getByRole('button', { name: 'Davet et' }).click();
    await boss.locator('.toast', { hasText: 'sizin adresinizden gönderildi' }).waitFor();
    link = (await card.locator('[data-testid=invite-link] .mono').innerText()).trim();
    expect(/\/davet\/[A-Za-z0-9_-]{43}$/.test(link), `invite link shown once (${link.slice(0, 40)}…)`);
    await boss.locator('tr', { hasText: EMAIL }).getByText('Davet bekliyor').waitFor();
    await shot(boss, 'invite-sent', true);
  });

  await step('Invitee opens the single-use link, a weak password is refused, a strong one opens the account', async () => {
    const u = await newPage('invitee', true);
    await u.goto(link.startsWith('/') ? `${BASE}${link}` : link);
    await u.locator('.public__sub', { hasText: EMAIL }).waitFor();
    await u.getByLabel('Yeni şifre', { exact: true }).fill('kisa1');
    await u.getByLabel('Yeni şifre (tekrar)').fill('kisa1');
    expect(await u.getByRole('button', { name: 'Şifreyi kaydet ve giriş yap' }).isDisabled(), 'weak password → button disabled');
    await u.getByLabel('Yeni şifre', { exact: true }).fill(PASSWORD);
    await u.getByLabel('Yeni şifre (tekrar)').fill(PASSWORD);
    await u.getByRole('button', { name: 'Şifreyi kaydet ve giriş yap' }).click();
    await u.getByText('Hesabınız açıldı').waitFor();
    await shot(u, 'invite-accepted');
    await u.getByRole('button', { name: 'Şimdilik geç' }).click();
    await u.waitForURL((x) => x.pathname === '/');
    const me = await must(u, 'GET', '/auth/me');
    expect(me.user.email === EMAIL && me.user.role === 'clerk_sales', `logged in as the invitee (${me.user.email})`);
    // single use
    await u.goto(link.startsWith('/') ? `${BASE}${link}` : link);
    await u.getByText('zaten kullanıldı').waitFor();
  });

  await step('KVKK notice under the rooming form: neutral text, then the agency link', async () => {
    const p = await signedProject(boss, { customer: `KVKK Link ${RUN}` });
    const rooming = (await must(boss, 'POST', `/projects/${p.projectId}/rooming-link`)).url;
    restore = await withRules(boss, { kvkkNoticeUrl: '' });
    const g = await newPage('guest', true);
    await g.goto(rooming);
    await g.locator('[data-testid=kvkk-notice]', { hasText: 'Aydınlatma metni talep üzerine iletilir' }).waitFor();
    await must(boss, 'PATCH', '/rules', { kvkkNoticeUrl: 'https://worldmiceclub.example/kvkk', reason: 'e2e' });
    await g.reload();
    const a = g.locator('[data-testid=kvkk-notice] a', { hasText: 'KVKK aydınlatma metni' });
    await a.waitFor();
    expect((await a.getAttribute('href')) === 'https://worldmiceclub.example/kvkk', 'link points to the agency text');
    await shot(g, 'rooming-kvkk-link', true);
  });
}, { cleanup: async () => { if (restore) await restore(); } });
