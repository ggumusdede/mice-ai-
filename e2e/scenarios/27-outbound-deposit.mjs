// Senaryo 27 — PRD v0.5 kalan kod işleri (v0.5-C).
//  Yurt dışı tedarikçi ödemesi: tedarikçi ABD'de (IBAN yok) → ödeme talebi SWIFT bilgisi olmadan 409; yönetici Tedarikçiler →
//  "Ülke ve banka bilgisi" kartında SWIFT/BIC + hesap + banka + alıcıyı girer → "Ödemeye hazır". Müşteri kaporası gelmeden ödeme
//  talebi gerekçeyle açılır ("kapora önce" istisnası) → yönetici Face ID ile onaylar → haftalık "Kapora önce istisnaları" ekranında
//  gerekçe / isteyen / onaylayan ile görünür, haftalık raporda özet satırı. 390 px telefon görünümü de denenir.
import { scenario, step, as, expect, must, apiAs, shot, BASE, RUN } from '../lib/harness.mjs';
import { signedProject } from '../lib/setup.mjs';

let restore = null;

await scenario('27-outbound-deposit', async () => {
  const admin = await as('admin@demo.test', 'admin');
  const finance = await as('finance@demo.test', 'finance');
  const p = await signedProject(admin, { customer: `Yurtdışı ${RUN}` });
  const proj = (await must(admin, 'GET', `/projects/${p.projectId}`)).project;
  const before = await must(admin, 'GET', `/suppliers/${p.moda}/banking`);
  restore = async () => { await must(admin, 'PUT', `/suppliers/${p.moda}/banking`, { country: before.country, iban: before.iban, swiftBic: null, accountNumber: null, bankName: null, bankAddress: null, beneficiaryName: null }); };
  // the customer agreed a 30 % deposit that has not arrived yet
  if (proj.customerId) await must(admin, 'PATCH', `/customers/${proj.customerId}`, { rules: { depositRate: 0.3 } });
  else {
    const c = await must(admin, 'POST', '/customers', { name: `Yurtdışı ${RUN} A.Ş.`, shortCode: `YD${RUN}`.slice(0, 12), rules: { depositRate: 0.3 } });
    await must(admin, 'PATCH', `/projects/${p.projectId}`, { customerId: c.id });
  }
  const prepay = (await must(finance, 'GET', `/finance/entries?projectId=${p.projectId}`)).items.find((e) => e.kind === 'payable' && e.meta?.part === 'prepayment')
    ?? (await must(finance, 'GET', `/finance/entries?projectId=${p.projectId}`)).items.find((e) => e.kind === 'payable');
  expect(prepay, 'supplier payable exists');

  await step('Foreign (US) supplier without SWIFT details: payment request refused with the missing list', async () => {
    await must(admin, 'PUT', `/suppliers/${p.moda}/banking`, { country: 'US', iban: null });
    const r = await apiAs(finance, 'POST', '/finance/payment-requests', { entryId: prepay.id, depositFirstReason: 'e2e' });
    expect(r.status === 409 && r.json?.error?.code === 'SUPPLIER_BANK_DETAILS_REQUIRED', `409 SUPPLIER_BANK_DETAILS_REQUIRED (${r.status} ${r.json?.error?.code})`);
    expect(/SWIFT/.test(r.json?.error?.message ?? ''), 'message names SWIFT/BIC');
  });

  await step('Admin enters SWIFT / account / bank / beneficiary on the supplier card → "Ödemeye hazır"', async () => {
    await admin.goto(`${BASE}/yonetim/tedarikciler`);
    const row = admin.locator('tr', { hasText: 'Moda Sahil Otel' }).first();
    await row.locator('button.link-btn').first().click();
    const card = admin.locator('.card', { has: admin.getByTestId('supplier-banking') });
    await card.waitFor();
    await card.getByText('Eksik', { exact: true }).first().waitFor();
    await card.getByLabel('SWIFT / BIC').fill('CHASUS33');
    await card.getByLabel('Hesap numarası').fill('000123456789');
    await card.getByLabel('Banka adı').fill('JPMorgan Chase Bank');
    await card.getByLabel('Banka adresi').fill('383 Madison Ave, New York');
    await card.getByLabel('Alıcı (hesap sahibi)').fill(`Moda Hotels Inc. ${RUN}`);
    await card.getByRole('button', { name: 'Banka bilgisini kaydet' }).click();
    await card.getByText('Ödemeye hazır').waitFor();
    await shot(admin, 'supplier-banking-us', true);
    const b = await must(admin, 'GET', `/suppliers/${p.moda}/banking`);
    expect(b.paymentReady && b.swiftBic === 'CHASUS33', `banking saved (${JSON.stringify(b.missing)})`);
  });

  await step('"Kapora önce": finance requests the payment with a reason; admin approves with Face ID', async () => {
    const noReason = await apiAs(finance, 'POST', '/finance/payment-requests', { entryId: prepay.id });
    expect(noReason.status === 409 && noReason.json?.error?.code === 'DEPOSIT_FIRST_REASON_REQUIRED', `reason required (${noReason.json?.error?.code})`);
    await must(finance, 'POST', '/finance/payment-requests', { entryId: prepay.id, depositFirstReason: `Otel blokeyi Cuma bırakacak ${RUN}` });
    const card = (await must(admin, 'GET', `/decisions?projectId=${p.projectId}`)).items.find((d) => d.kind === 'payment_approval' && d.entityId === prepay.id);
    expect(card && /KAPORA ÖNCE/.test(card.summary), 'payment card marked KAPORA ÖNCE');
    await must(admin, 'POST', `/decisions/${card.id}/decide`, { action: 'approve', biometric: { method: 'dev' } });
  });

  await step('Weekly "Kapora önce istisnaları" screen lists it (reason, requester, approver); weekly report shows the summary line', async () => {
    await admin.goto(`${BASE}/kapora-istisnalari`);
    const list = admin.getByTestId('deposit-exceptions');
    await list.waitFor();
    const item = list.locator('li', { hasText: `Otel blokeyi Cuma bırakacak ${RUN}` });
    await item.waitFor();
    await item.getByText('Onaylandı').waitFor();
    await item.getByText(/Onaylayan:/).waitFor();
    await shot(admin, 'deposit-exceptions', true);
    await admin.goto(`${BASE}/rapor`);
    const line = admin.getByTestId('weekly-deposit-exceptions');
    await line.waitFor();
    expect(/istisna/.test(await line.innerText()), 'weekly report summary line');
    await admin.getByRole('link', { name: 'Listeyi aç' }).click();
    await admin.waitForURL(/kapora-istisnalari/);
  });

  await step('Phone (390 px): the list reads as cards, no horizontal scroll', async () => {
    const phone = await as('admin@demo.test', 'admin-phone', true);
    await phone.goto(`${BASE}/kapora-istisnalari`);
    await phone.getByTestId('deposit-exceptions').waitFor();
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow <= 1, `no horizontal scroll at 390 px (${overflow}px)`);
    await shot(phone, 'deposit-exceptions-390', true);
    // finance role is not the audience of this screen
    const r = await apiAs(finance, 'GET', '/finance/deposit-exceptions');
    expect(r.status === 403, `finance → 403 (${r.status})`);
  });
}, { cleanup: async () => { if (restore) await restore(); } });
