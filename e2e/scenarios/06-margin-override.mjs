// Senaryo 6 — Markup rengi + gerekçe (PRD v0.5 §20.4 / §20.5): hedef markup'ın (%15, kural) altındaki teklif BLOKLANMAZ; seçenek
// kırmızı / sarı görünür, gerekçe yazılmadan "Teklifi doğrula" pasif. Gerekçeyle teklif yöneticinin teklif onay kartına düşer (ayrı
// "marj istisnası" kapısı yok); kartta renk + gerekçe görünür, yönetici (dev) biyometrikle onaylar → "Onaylandı", gerekçe kayıtlı.
import { scenario, step, as, expect, must, openTab, shot, openDecision, approveInSheet, closedSheet } from '../lib/harness.mjs';
import { arrangeOffers, createProject } from '../lib/setup.mjs';

const REASON = 'Yeni stratejik müşteri — ilk etkinlikte düşük markup kabul, yıllık 4 etkinlik potansiyeli';

await scenario('06-margin', async () => {
  const boss = await as('admin@demo.test', 'admin-api');
  const p = await arrangeOffers(boss, await createProject(boss, { customer: 'Marj Testi A.Ş.' }));
  const team = await as('ops@demo.test', 'ops-desktop');
  let quote;

  await step('Team sets 3 % markup → red colour, reason mandatory, no block', async () => {
    await openTab(team, p.projectId, 'quote');
    const builder = team.locator('.card', { hasText: 'Teklif oluşturucu' }).first();
    await builder.locator('.qb__opt').nth(1).waitFor();
    for (const input of await builder.locator('.inline-field--num input').all()) await input.fill('3');
    await builder.locator('.qb__totals').first().getByText('Kırmızı').waitFor();
    const build = builder.getByRole('button', { name: 'Teklifi doğrula' });
    expect(await build.isDisabled(), 'build disabled without a reason');
    await builder.getByLabel('Neden hedefin altında? (zorunlu)').fill(REASON);
    const [resp] = await Promise.all([
      team.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/projects/${p.projectId}/quotes`)),
      build.click(),
    ]);
    quote = await resp.json();
    expect(quote.status === 'pending_approval', `pending approval, never blocked (${quote.status})`);
    expect(quote.options[0].markupStatus?.band === 'red', 'red band');
    await shot(team, 'quote-below-target', true);
  });

  await step('Admin sees colour + reason on the quote approval card and approves with Face ID', async () => {
    const admin = await as('admin@demo.test', 'admin-mobile', true);
    const { sheet, summary } = await openDecision(admin, new RegExp(`${p.code.split('-').slice(0, 2).join('-')}.*v${quote.version}`));
    expect(/kırmızı/i.test(summary), 'markup colour in the card summary');
    expect((await sheet.innerText()).includes(REASON), 'reason shown on the card');
    await shot(admin, 'margin-sheet-reason');
    await approveInSheet(sheet);
    await closedSheet(sheet, summary);
  });

  await step('Quote approved with the reason recorded', async () => {
    const q = await must(boss, 'GET', `/quotes/${quote.id}`);
    expect(q.status === 'approved', `approved (${q.status})`);
    expect(q.markupReason === REASON, 'reason stored on the quote');
    await openTab(team, p.projectId, 'quote');
    await team.locator('.card', { hasText: new RegExp(`^Rev\\.${quote.version}`) }).getByText('Onaylandı').waitFor();
    await shot(team, 'quote-override-approved', true);
  });
});
