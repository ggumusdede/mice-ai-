// Senaryo 30 — İngilizce arayüz (v0.6 L-1): yönetici arayüzü EN'e geçirir (karar kutusu, projeler, yönetim menüsü İngilizce görünür,
// seçim yenilemeden sonra kalır ve sunucuya yazılır) · müşteri teklif linki ?lang=en ile İngilizce açılır, ?lang=tr ve varsayılan
// Türkçe kalır · TR'ye dönünce arayüz yeniden Türkçe olur (varsayılan Türkçe etkilenmez).
import { scenario, step, as, newPage, expect, must, shot, BASE, RUN } from '../lib/harness.mjs';
import { arrangeOffers, createProject, sentQuote } from '../lib/setup.mjs';

await scenario('30-english-ui', async () => {
  const boss = await as('admin@demo.test', 'admin-desktop');

  await step('Default is Turkish; the switch changes the shell to English', async () => {
    await boss.goto(`${BASE}/`);
    await boss.getByRole('heading', { name: 'Karar kutusu' }).first().waitFor();
    const sw = boss.locator('[data-testid=lang-switch]').first();
    await sw.waitFor();
    await sw.locator('[data-lang=en]').click();
    await boss.getByRole('heading', { name: 'Decision inbox' }).first().waitFor();
    await shot(boss, 'inbox-en');
  });

  await step('Choice survives a reload and is stored on the user', async () => {
    await boss.reload();
    await boss.getByRole('heading', { name: 'Decision inbox' }).first().waitFor();
    const me = await must(boss, 'GET', '/auth/me');
    expect((me.user ?? me).uiLanguage === 'en', 'users.ui_language = en');
  });

  await step('Projects and admin screens render in English', async () => {
    await boss.goto(`${BASE}/projeler`);
    await boss.getByRole('heading', { name: 'Projects' }).first().waitFor();
    await boss.goto(`${BASE}/yonetim/kurallar`);
    await boss.getByText('Rules').first().waitFor();
    expect(!(await boss.getByText('Kurallar', { exact: true }).count()), 'no Turkish "Kurallar" label left');
    await boss.getByText('Product decisions (v0.5)').first().waitFor();
    await boss.goto(`${BASE}/yonetim/ekip`);
    await boss.getByText('On-call schedule').first().waitFor();
    await shot(boss, 'rules-en');
  });

  const p = await arrangeOffers(boss, await createProject(boss, { customer: `English UI ${RUN}` }));
  await sentQuote(boss, p);

  await step('Finance page, project finance tab and customers page render in English', async () => {
    await boss.goto(`${BASE}/finans`);
    await boss.getByText('Bank statement').first().waitFor();
    expect(!(await boss.getByText('Banka ekstresi', { exact: true }).count()), 'no Turkish "Banka ekstresi" label left');
    await boss.goto(`${BASE}/projeler/${p.projectId}/finance`);
    await boss.getByText('Finance entries').first().waitFor();
    await shot(boss, 'finance-tab-en');
    await boss.goto(`${BASE}/yonetim/musteriler`);
    await boss.getByRole('columnheader', { name: 'Customer-specific rules' }).waitFor();
    expect(!(await boss.getByText('Müşteriye özel kurallar').count()), 'no Turkish customer-rules header left');
    await shot(boss, 'customers-en');
  });

  await step('Public quote link: ?lang=en is English, ?lang=tr and default are Turkish', async () => {
    const en = await newPage('customer-en', true);
    await en.goto(`${p.quoteLink}?lang=en`);
    await en.locator('.qopts').waitFor();
    await en.getByRole('radio', { name: 'Choose this option' }).first().waitFor();
    await shot(en, 'quote-en', true);
    await en.context().close();

    const trp = await newPage('customer-tr', true);
    await trp.goto(`${p.quoteLink}?lang=tr`);
    await trp.locator('.qopts').waitFor();
    await trp.getByRole('radio', { name: 'Bu seçeneği seç' }).first().waitFor();
    await trp.goto(p.quoteLink);
    await trp.locator('.qopts').waitFor();
    await trp.getByRole('radio', { name: 'Bu seçeneği seç' }).first().waitFor();
    await trp.context().close();
  });

  await step('Public choice does not leak into the staff UI; switching back to TR restores Turkish', async () => {
    await boss.goto(`${BASE}/`);
    await boss.getByRole('heading', { name: 'Decision inbox' }).first().waitFor();
    await boss.locator('[data-testid=lang-switch] [data-lang=tr]').first().click();
    await boss.getByRole('heading', { name: 'Karar kutusu' }).first().waitFor();
    await boss.goto(`${BASE}/projeler`);
    await boss.getByRole('heading', { name: 'Projeler' }).first().waitFor();
  });
});
