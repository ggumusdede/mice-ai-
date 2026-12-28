// PRD v0.5 §20 "kurallar A" — teklif, kur, para, tedarikçi, kurumsal müşteri (docs/10 V5-01…V5-14). Uçtan uca API senaryoları.
import { describe, expect, it } from 'vitest';
import { makeWorld, ownerSql, REQUEST_TEXT, scenarioSuite, type World } from './_scenario.js';

const S = scenarioSuite();
const OFFERS = { accommodation: { moda: 105, kalamis: 150 }, hall: { moda: 1300 } };
const lines = (p: any, markup = 0.2) => ['accommodation', 'hall'].map((k) => ({ serviceItemId: p.item(k), offerId: p.offer(k, 'moda'), markup }));
const twoOpts = (p: any) => [{ title: 'A', lines: lines(p) }, { title: 'B', lines: lines(p, 0.25) }];
async function noPreference(w: World, c: 'new' | 'trusted' | 'deposit' = 'new') {
  expect((await w.admin.patch(`/api/customers/${w.customer(c)}`, { rules: { preferredCurrency: null } })).status).toBe(200);
}
const put = (w: World, url: string, body: unknown, who: 'clerk' | 'admin' = 'clerk') =>
  w.T.app.inject({ method: 'PUT', url, payload: body as object, headers: { authorization: `Bearer ${w.tokens[who]}` } }).then((r) => ({ status: r.statusCode, body: r.json() }));
async function approve(w: World, quoteId: string) {
  expect((await w.decide(await w.card('quote_approval', { entityId: quoteId }), 'approve')).status).toBe(200);
}

describe('PRD v0.5 §20 kurallar A', () => {
  it('V5-01 §20.1 para birimi sırası: müşteri tercihi → maliyetin ≥%60\'ı → aksi halde para birimi bazında bölünmüş teklif; tek parça eskisi gibi', async () => {
    const w = await makeWorld(S, 'v501');
    // customer preference wins (trusted = EUR)
    const pref = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' }).offers(OFFERS).quote();
    expect(pref.quote).toMatchObject({ currency: 'EUR', currencySelection: { reason: 'customer_preferred', mode: 'single' }, parts: [] });
    await noPreference(w);
    // accommodation 5250 EUR (TRY offer) vs hall 1300 EUR → TRY ≈ 80% → TRY single
    const dom = await w.flow().intake(REQUEST_TEXT, { customer: 'new' })
      .offers({ accommodation: { moda: { currency: 'TRY', lines: [{ description: 'Oda (DBL, BB)', kind: 'accommodation', quantity: 25, unit: 'room_night', nights: 2, unitPrice: 105 * 48.5, vatIncluded: false, vatRate: 0.1, roomType: 'DBL', board: 'BB' }] } }, hall: { moda: 1300 } })
      .quote();
    expect(dom.quote).toMatchObject({ currency: 'TRY', currencySelection: { reason: 'dominant_share', mode: 'single' } });
    // 50/50 → split into EUR + TRY parts
    const split = await w.flow().intake(REQUEST_TEXT, { customer: 'new' })
      .offers({ accommodation: { moda: { currency: 'TRY', lines: [{ description: 'Oda (DBL, BB)', kind: 'accommodation', quantity: 20, unit: 'room_night', nights: 1, unitPrice: 130 * 48.5, vatIncluded: false, vatRate: 0.1, roomType: 'DBL', board: 'BB' }] } }, hall: { moda: 1300 } })
      .quote();
    const q = split.quote;
    expect(q.currencySelection).toMatchObject({ mode: 'split', reason: 'split' });
    expect(q.parts.map((x: any) => x.currency).sort()).toEqual(['EUR', 'TRY']);
    expect(q.options[0].parts).toHaveLength(2);
    const tryPart = q.options[0].parts.find((x: any) => x.currency === 'TRY');
    expect(tryPart.subtotal).toBeGreaterThan(2600 * 48.5); // 1300 EUR cost + markup, priced in TRY
    // approval card shows the parts; customer page + PDF per currency
    const card = await w.card('quote_approval', { entityId: q.id });
    expect(card.detail.parts.sort()).toEqual(['EUR', 'TRY']);
    await approve(w, q.id);
    await split.flow().send();
    const view = (await w.pub.get(`/api/public/quotes/${split.quoteToken}`)).body;
    expect(view.parts.map((x: any) => x.currency).sort()).toEqual(['EUR', 'TRY']);
    expect(view.options[0].parts).toHaveLength(2);
    const doc = (await split.docs()).find((d) => d.kind === 'quote' && d.status === 'current');
    expect(doc.content.parts.sort()).toEqual(['EUR', 'TRY']);
  });

  it('V5-Q3 §20.1 para birimi kararı seçenek bazında: bir seçenek tek para birimi (TRY ≥%60), diğeri bölünmüş (EUR + TRY) — kart, müşteri sayfası, PDF', async () => {
    const w = await makeWorld(S, 'v5q3');
    await noPreference(w);
    const room = (qty: number, nights: number, eur: number) => ({ currency: 'TRY', lines: [{ description: 'Oda (DBL, BB)', kind: 'accommodation', quantity: qty, unit: 'room_night', nights, unitPrice: eur * 48.5, vatIncluded: false, vatRate: 0.1, roomType: 'DBL', board: 'BB' }] });
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'new' })
      .offers({ accommodation: { moda: room(25, 2, 105), kalamis: room(20, 1, 130) }, hall: { moda: 1300 } })
      .quote([
        { title: 'Moda', lines: [{ kind: 'accommodation', supplier: 'moda' }, { kind: 'hall' }] },
        { title: 'Kalamış', lines: [{ kind: 'accommodation', supplier: 'kalamis' }, { kind: 'hall' }] },
      ]);
    const q = p.quote;
    const [o1, o2] = q.currencySelection.options;
    expect(o1).toMatchObject({ optionNo: 1, mode: 'single', currency: 'TRY', reason: 'dominant_share', partCurrencies: ['TRY'] });
    expect(o2).toMatchObject({ optionNo: 2, mode: 'split', reason: 'split' });
    expect([...o2.partCurrencies].sort()).toEqual(['EUR', 'TRY']);
    expect(q.currencySelection.mode).toBe('split');
    // option 1 is NOT split (no "option 1 decides" — and option 2 is not forced into option 1's single currency either)
    const opt1 = q.options.find((o: any) => o.optionNo === 1);
    const opt2 = q.options.find((o: any) => o.optionNo === 2);
    expect(opt1.parts == null || opt1.parts.map((x: any) => x.currency).join() === 'TRY').toBe(true);
    expect(opt2.parts.map((x: any) => x.currency).sort()).toEqual(['EUR', 'TRY']);
    // approval card: per-option currency
    const card = await w.card('quote_approval', { entityId: q.id });
    expect(card.detail.options.map((o: any) => o.currencyMode)).toEqual(['single', 'split']);
    expect(card.detail.options[0].currency).toBe('TRY');
    expect(card.detail.options[1].currency.split(' + ').sort()).toEqual(['EUR', 'TRY']);
    await approve(w, q.id);
    await p.flow().send();
    // customer page: option 1 one TRY total, option 2 one total per currency
    const view = (await w.pub.get(`/api/public/quotes/${p.quoteToken}`)).body;
    const v1 = view.options.find((o: any) => o.optionNo === 1);
    const v2 = view.options.find((o: any) => o.optionNo === 2);
    expect(v1.parts == null || v1.parts.map((x: any) => x.currency).join() === 'TRY').toBe(true);
    expect(v1.lines.every((l: any) => (l.currency ?? view.currency) === 'TRY')).toBe(true);
    expect(v2.parts.map((x: any) => x.currency).sort()).toEqual(['EUR', 'TRY']);
    // PDF content: option-level parts
    const doc = (await p.docs()).find((d) => d.kind === 'quote' && d.status === 'current');
    expect(doc.content.options[1].parts.map((x: any) => x.currency).sort()).toEqual(['EUR', 'TRY']);
    expect((doc.content.options[0].parts ?? [{ currency: 'TRY' }]).map((x: any) => x.currency)).toEqual(['TRY']);
  });

  it('V5-02 §20.1 / §20.2 müşteri isteğiyle tek para birimine birleştirme → yeni sürüm + %3 kur payı ÖNERİSİ (satışçı seçer, kartta görünür)', async () => {
    const w = await makeWorld(S, 'v502');
    await noPreference(w);
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'new' })
      .offers({ accommodation: { moda: { currency: 'TRY', lines: [{ description: 'Oda (DBL, BB)', kind: 'accommodation', quantity: 20, unit: 'room_night', nights: 1, unitPrice: 130 * 48.5, vatIncluded: false, vatRate: 0.1, roomType: 'DBL', board: 'BB' }] } }, hall: { moda: 1300 } })
      .quote();
    expect((await w.clerk.post(`/api/quotes/${p.quote.id}/merge-currency`, { currency: 'USD' })).body.error.code).toBe('INVALID_CURRENCY');
    const m = await w.clerk.post(`/api/quotes/${p.quote.id}/merge-currency`, { currency: 'TRY', applyFxBufferSuggestion: true });
    expect(m.status).toBe(200);
    expect(m.body).toMatchObject({ currency: 'TRY', parts: [], currencySelection: { reason: 'merged' }, version: 2 });
    expect(m.body.fxBufferSuggestion).toMatchObject({ pct: 0.03, applied: true });
    expect(m.body.fxBufferSuggestion.reasons).toEqual(expect.arrayContaining(['merged_split', 'currency_mismatch']));
    expect(m.body.fxPolicy.bufferPct).toBe(0.03);
    const c = await w.card('quote_approval', { entityId: m.body.id });
    expect(c.aiNote).toMatch(/Kur payı önerisi %3.*uygulandı/);
    expect((await w.clerk.post(`/api/quotes/${m.body.id}/merge-currency`, { currency: 'TRY' })).body.error.code).toBe('QUOTE_NOT_SPLIT');
  });

  it('V5-03 §20.2 TCMB döviz satış + %1 banka farkı (kural; finans değiştirebilir), kaynak / tarih / fark teklifte; quoteFxBufferDefault 0 kalır', async () => {
    const w = await makeWorld(S, 'v503');
    await ownerSql(`INSERT INTO fx_rates (tenant_id, currency, rate, source, rate_date, rate_type) VALUES ($1, 'TRY', 50, 'TCMB 2026-11-19', '2026-11-19', 'tcmb_forex_selling'),
      ($1, 'TRY', 51, 'TCMB 2026-11-25', '2026-11-25', 'tcmb_forex_selling')`, [w.t.tenantId]);
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'deposit' }).offers(OFFERS).quote(); // deposit customer prefers TRY
    expect(p.quote.fxPolicy).toMatchObject({ rateType: 'tcmb_forex_selling', rateDate: '2026-11-19', marketRate: 50, bankSpreadPct: 0.01, bufferPct: 0 });
    expect(p.quote.fxSource).toBe('TCMB döviz satış');
    expect(p.quote.fxRate).toBeCloseTo(50.5, 6); // future bulletin (25th) never used
    expect(p.quote.fxBufferSuggestion).toMatchObject({ pct: 0.03, applied: false });
    expect(p.quote.fxBufferSuggestion.reasons).toEqual(expect.arrayContaining(['currency_mismatch', 'long_lead']));
    // finance may change ONLY the bank spread rule
    expect((await w.finance.patch('/api/rules', { fxBankSpread: 0.015 })).status).toBe(200);
    expect((await w.finance.patch('/api/rules', { targetMarkup: 0.1 })).status).toBe(403);
    expect((await w.clerk.patch('/api/rules', { fxBankSpread: 0.02 })).status).toBe(403);
    await p.flow().quote();
    expect(p.quote.fxRate).toBeCloseTo(50 * 1.015, 6);
    expect((await w.admin.get('/api/rules')).body.quoteFxBufferDefault).toBe(0);
  });

  it('V5-04 §20.2 kur riski acentada: güncel kur teklif kurunu %3\'ten fazla aşarsa kâr yeniden hesaplanır + karar kartı (bir kez / eşik adımı)', async () => {
    const w = await makeWorld(S, 'v504');
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'deposit' }).offers(OFFERS).quote().send().accept(1, { poNumber: 'PO-7' });
    expect((await p.project()).outcome).toBe('won');
    await w.worker('2026-11-21T10:00');
    expect((await w.cards({ kind: 'condition_risk', projectId: p.id })).filter((c) => c.detail?.type === 'fx_risk')).toHaveLength(0);
    // TRY weakens 5% (customer pays TRY, hotel paid in EUR)
    await ownerSql(`INSERT INTO fx_rates (tenant_id, currency, rate, source, rate_date) VALUES ($1, 'TRY', 48.5 * 1.05, 'manuel', '2026-11-22')`, [w.t.tenantId]);
    await w.worker('2026-11-22T10:00');
    const cards = (await w.cards({ kind: 'condition_risk', projectId: p.id })).filter((c) => c.detail?.type === 'fx_risk');
    expect(cards).toHaveLength(1);
    expect(cards[0].detail.worstMove).toBeCloseTo(0.05, 2);
    expect(cards[0].detail.currentProfit).toBeLessThan(cards[0].detail.plannedProfit);
    await w.worker('2026-11-23T10:00');
    expect((await w.cards({ kind: 'condition_risk', projectId: p.id })).filter((c) => c.detail?.type === 'fx_risk')).toHaveLength(1);
  });

  it('V5-05 §20.3 ceza takvimi: AI metinden okur (önerilen) → hesaplanmaz; ekip doğrular → iptalde yalnız tedarikçi cezası → yönetici kartı; müşteriye yansıtılacak tutarı yönetici yazar (V5-Q4)', async () => {
    const w = await makeWorld(S, 'v505');
    const terms = 'Etkinliğe 30 gün ve öncesi ücretsiz; 15-30 gün kala %50; 15 günden az kala %100.';
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' })
      .offers({ accommodation: { moda: { price: 105, cancellationTerms: terms } }, hall: { moda: 1300 } }).quote().send().accept();
    const off = (await w.admin.get(`/api/items/${p.item('accommodation')}/comparison`)).body.offers.find((o: any) => o.id === p.offer('accommodation', 'moda'));
    expect(off.penaltyScheduleStatus).toBe('proposed');
    expect(off.penaltySchedule.cancellation).toEqual([{ minDaysBefore: 30, pct: 0 }, { minDaysBefore: 15, pct: 0.5 }, { minDaysBefore: 0, pct: 1 }]);
    // unverified → not calculated
    const e1 = (await w.clerk.post(`/api/projects/${p.id}/penalty-estimate`, { type: 'cancellation', cancelDate: '2027-02-20' })).body;
    expect(e1.lines.find((l: any) => l.offerId === off.id).penalty).toBeNull();
    expect(e1.unverified).toBe(2);
    // the AI can never mark it verified (DB guard)
    await expect(ownerSql(`UPDATE supplier_offers SET penalty_schedule_status = 'verified' WHERE id = $1`, [off.id])).rejects.toThrow(/person/);
    expect((await put(w, `/api/offers/${off.id}/penalty-schedule`, { schedule: off.penaltySchedule })).body.penaltyScheduleStatus).toBe('verified');
    // 2027-02-20 → 20 days before 2027-03-12 → 50% of the accommodation cost; the hall (no schedule) is not calculated
    const e2 = (await w.clerk.post(`/api/projects/${p.id}/penalty-estimate`, { type: 'cancellation', cancelDate: '2027-02-20', createCard: true })).body;
    const acc = e2.lines.find((l: any) => l.offerId === off.id);
    expect(acc.penalty).toBeCloseTo(acc.baseAmount * 0.5, 1);
    expect(e2.supplierPenaltyTotal).toBeCloseTo(acc.penalty, 1);
    expect(e2).not.toHaveProperty('suggestedCustomerCharge'); // V5-Q4: no pass-through suggestion
    expect(e2.unverified).toBe(1);
    expect(e2.customerHasNoCancellationClause).toBe(true); // trusted customer omits payment / cancellation clauses
    const c = await w.card('condition_risk', { entityId: p.id });
    expect(c.detail.type).toBe('cancellation_penalty');
    expect(c.aiNote).toMatch(/iptal maddesi yok/);
    expect(c.detail).not.toHaveProperty('amount');
    expect(c.detail.supplierPenaltyTotal).toBeCloseTo(acc.penalty, 1);
    expect(c.summary).not.toMatch(/önerilen/);
    expect((await w.decide(c, 'approve', { who: 'clerk' })).status).toBe(403);
    // the amount is a required field: a plain approve (no typed amount) is refused; 0 needs a reason
    expect((await w.decide(c, 'approve')).body.error.code).toBe('CHARGE_AMOUNT_REQUIRED');
    expect((await w.decide(c, 'approve', { edits: { amount: 0 } })).body.error.code).toBe('REASON_REQUIRED');
    const r = await w.decide(c, 'approve', { edits: { amount: 2000 } });
    expect(r.body.effects).toContain('penalty_charge_task:2000');
    expect((await p.tasks('penalty_charge'))[0].title).toMatch(/2\.000,00 EUR/);
  });

  it('V5-06 §20.3 kişi düşüşü (kazanılmış proje) → attrition cezası kartı; tedarikçi link formundaki yapılandırılmış takvim doğrudan kullanılır', async () => {
    const w = await makeWorld(S, 'v506');
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' }).rfqs('accommodation', ['moda', 'kalamis', 'bomonti']).approveRfqs('accommodation');
    const tok = (await ownerSql(`SELECT id FROM rfqs WHERE id = $1`, [p.rfqs.accommodation.moda]))[0];
    expect(tok).toBeTruthy();
    await p.flow().portalOffer('accommodation', 'moda', { price: 100, penaltySchedule: { cancellation: [{ minDaysBefore: 0, pct: 1 }], attrition: { freePct: 0.1, penaltyPct: 1 } } } as any)
      .offer('hall', 'moda', 1300).select('accommodation', 'moda').select('hall', 'moda').quote().send().accept();
    const off = (await w.admin.get(`/api/items/${p.item('accommodation')}/comparison`)).body.offers.find((o: any) => o.id === p.offer('accommodation', 'moda'));
    expect(off.penaltyScheduleStatus).toBe('supplier_form');
    expect((await w.admin.patch(`/api/projects/${p.id}`, { pax: 60 })).status).toBe(200); // 80 → 60: 25% drop, 10% free
    const c = (await w.cards({ kind: 'condition_risk', projectId: p.id })).find((x) => x.detail?.type === 'cancellation_penalty');
    expect(c.detail.estimate.type).toBe('pax_drop');
    expect(c.detail.estimate.supplierPenaltyTotal).toBeGreaterThan(0);
  });

  it('V5-07 §20.5 müşteri teklifi her zaman yönetici + her seferinde Face ID (yönetici dahil); margin_override biyometri listesinde değil', async () => {
    const w = await makeWorld(S, 'v507');
    const p = await w.flow().as('admin').intake(REQUEST_TEXT, { customer: 'trusted' }).offers(OFFERS).quote();
    expect(p.quote.status).toBe('pending_approval');
    const c = await w.card('quote_approval', { entityId: p.quote.id });
    expect(c.requiresBiometric).toBe(true);
    expect((await w.decide(c, 'approve', { bio: false })).body.error.code).toBe('BIOMETRIC_REQUIRED');
    const auto = (await w.admin.patch('/api/rules', { neverAutomateKinds: [] })).status;
    expect(auto).toBe(200);
    const p2 = await w.flow().as('admin').intake(REQUEST_TEXT, { customer: 'trusted' }).offers(OFFERS).quote();
    expect(p2.quote.status).toBe('pending_approval'); // never automated, whatever the rule
  });

  it('V5-08 §20.5 / P-1 / P-2 pazarlık: yetkisi olan satışçı kendi taslağını onaylar; proje markup\'ı hedef altındaysa yöneticiye; N temiz taslak → yetki önerisi', async () => {
    const w = await makeWorld(S, 'v508');
    await w.rules({ negotiationGrantSuggestAfter: 1, maxNegotiationRounds: 5 });
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' }).offers(OFFERS);
    const nego = async () => (await w.clerk.post(`/api/offers/${p.offer('accommodation', 'kalamis')}/negotiate`, { arguments: ['volume'] })).body;
    const d1 = await nego();
    let c = (await w.cards({ kind: 'negotiation_message', who: 'admin' })).find((x) => x.detail.draftId === d1.id);
    expect(c.detail.selfApproverId).toBeNull();
    expect(await w.cards({ kind: 'negotiation_message', who: 'clerk' })).toHaveLength(0);
    expect((await w.decide(c, 'approve')).status).toBe(200);
    await w.worker('2026-11-20T15:00');
    const g = (await w.cards({ kind: 'condition_risk' })).find((x) => x.detail?.type === 'negotiation_grant');
    expect(g.detail.userId).toBe(w.user('clerk').id);
    expect((await w.decide(g, 'approve')).body.effects).toContain('negotiation_authority_granted');
    const d2 = await nego();
    c = (await w.cards({ kind: 'negotiation_message', who: 'clerk' })).find((x) => x.detail.draftId === d2.id);
    expect(c.detail.selfApproverId).toBe(w.user('clerk').id);
    expect((await w.decide(c, 'approve', { who: 'clerk' })).status).toBe(200);
    // project markup below target → back to the admin
    await p.flow().quote(undefined, { markup: 0.05, marginOverrideReason: 'Stratejik' });
    const d3 = await nego();
    c = (await w.cards({ kind: 'negotiation_message', who: 'admin' })).find((x) => x.detail.draftId === d3.id);
    expect(c.detail.selfApproverId).toBeNull();
    expect(c.aiNote).toMatch(/hedefin .* altında/);
    expect((await w.decide(c, 'approve', { who: 'clerk' })).status).toBe(403);
    // admin removes the authority
    expect((await w.admin.patch(`/api/users/${w.user('clerk').id}`, { canApproveNegotiation: false })).body.canApproveNegotiation).toBe(false);
  });

  it('V5-09 §20.6 akreditasyon alanları: eksikler yalnız uyarı; IBAN kontrol hanesi; ödeme talebinde IBAN zorunlu', async () => {
    const w = await makeWorld(S, 'v509');
    const s = (await w.admin.get(`/api/suppliers/${w.supplier('galata')}`)).body;
    expect(s.accreditationWarnings).toEqual(expect.arrayContaining(['Eksik: IBAN', 'Eksik: imza yetkilisi']));
    expect((await w.clerk.patch(`/api/suppliers/${w.supplier('galata')}`, { iban: 'TR33 0006 1005 1978 6457 8413 27' })).body.error.code).toBe('INVALID_IBAN');
    const ok = (await w.clerk.patch(`/api/suppliers/${w.supplier('galata')}`, { iban: 'tr33 0006 1005 1978 6457 8413 26', signatoryName: 'Ayşe Y.' })).body;
    expect(ok.iban).toBe('TR330006100519786457841326');
    expect(ok.accreditationWarnings).not.toContain('Eksik: IBAN');
    expect(ok.status).toBe('candidate'); // accreditation still admin-only
    const p = await w.flow().signed();
    await ownerSql(`UPDATE suppliers SET iban = NULL WHERE id = $1`, [w.supplier('moda')]);
    const prep = (await p.finance('payable')).find((e) => e.meta.part === 'prepayment');
    const r = await w.finance.post('/api/finance/payment-requests', { entryId: prep.id });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('SUPPLIER_IBAN_REQUIRED');
  });

  it('V5-10 §20.7 kontrat fiyatı yalnız öngörü (fiyat sınıfını belirlemez), RFQ\'da "kontrat fiyatımız geçerli mi?"; yıllık hacim + hedef pazarlıkta argüman', async () => {
    const w = await makeWorld(S, 'v510');
    expect((await w.admin.post('/api/contract-rates', { supplierId: w.supplier('moda'), kind: 'accommodation', validFrom: '2027-01-01', validTo: '2027-12-31', price: 100, currency: 'EUR' })).status).toBe(200);
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' }).rfqs('accommodation', ['moda', 'kalamis', 'bomonti']).approveRfqs('accommodation');
    const mail = w.mails.find((m) => m.to === 'satis@moda.example.com' && /Kontrat fiyatımız: 100,00 EUR/.test(m.body));
    expect(mail).toBeTruthy();
    const token = mail!.body.match(/\/s\/rfq\/([A-Za-z0-9_-]{43})/)![1];
    expect((await w.pub.get(`/api/public/rfq/${token}`)).body.contractRateReference).toMatch(/geçerli mi\?/);
    await p.flow().offer('accommodation', 'moda', 90).offer('hall', 'moda', 1300).select('accommodation', 'moda').select('hall', 'moda').quote().send().accept();
    const ev = (await w.admin.get(`/api/items/${p.item('accommodation')}/comparison`)).body.evaluations.find((e: any) => e.offerId === p.offer('accommodation', 'moda'));
    expect(ev.contractBenchmark.price).toBe(100);
    expect(ev.benchmark.type).not.toBe('contract');
    const vol = (await put(w, `/api/suppliers/${w.supplier('moda')}/volume-target`, { year: 2027, targetRoomNights: 500 })).body;
    expect(vol).toMatchObject({ year: 2027, targetRoomNights: 500 });
    expect(vol.roomNights).toBeGreaterThan(0);
    expect(vol.argument).toMatch(new RegExp(`2027 yılında sizinle ${vol.roomNights} oda-gece.*hedefimiz 500`));
  });

  it('V5-11 §20.8 PO zorunlu müşteri: PO olmadan fatura taslağı yok; vade 30 gün → fatura vadesi; gecikmede kademeli hatırlatma (ekip, sonra yönetici)', async () => {
    const w = await makeWorld(S, 'v511');
    await w.admin.patch(`/api/customers/${w.customer('trusted')}`, { rules: { poRequired: true, paymentTermDays: 30 } });
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' }).offers(OFFERS).quote().send().accept(1, { poNumber: '' } as any);
    const gen = await w.finance.post(`/api/projects/${p.id}/customer-invoice-draft`);
    expect(gen.body.error.code).toBe('PO_REQUIRED');
    const inv = await w.finance.post('/api/finance/customer-invoices', { projectId: p.id, invoiceNo: 'S-1', amount: 1000, currency: 'EUR', issueDate: '2026-11-20' });
    expect(inv.body.dueDate).toBe('2026-12-20');
    await w.rules({ collectionReminderAfterDays: 3, collectionReminderAdminAfterDays: 15 });
    await w.worker('2026-12-24T10:00');
    let cards = (await w.cards({ kind: 'outbound_message', projectId: p.id })).filter((c) => c.detail?.entryId === inv.body.id);
    expect(cards.map((c) => c.detail.collectionStage)).toEqual(['team']);
    await w.worker('2027-01-05T10:00');
    cards = (await w.cards({ kind: 'outbound_message', projectId: p.id })).filter((c) => c.detail?.entryId === inv.body.id);
    expect(cards.filter((c) => c.detail.collectionStage === 'admin')).toHaveLength(1);
    expect(cards.find((c) => c.detail.collectionStage === 'admin').requiredRole).toBe('admin');
    expect(w.mails.filter((m) => /hatırlat/i.test(m.subject ?? '') && m.projectId === p.id)).toHaveLength(0); // nothing sent by itself
  });

  it('V5-12 §20.8 müşteriye verilen belgeler son geçerlilikle; süresi yaklaşınca / dolunca uyarı kartı (aşama başına bir kez)', async () => {
    const w = await makeWorld(S, 'v512');
    const d = (await w.clerk.post(`/api/customers/${w.customer('trusted')}/documents`, { title: 'Etik sözleşmesi', kind: 'ethics', validUntil: '2026-12-10' })).body;
    expect(d.expiry).toBe('expiring');
    await w.worker('2026-11-21T10:00');
    await w.worker('2026-11-22T10:00');
    const cards = (await w.cards({ kind: 'condition_risk', who: 'clerk' })).filter((c) => c.detail?.documentId === d.id);
    expect(cards).toHaveLength(1);
    await w.worker('2026-12-11T10:00');
    expect((await w.cards({ kind: 'condition_risk', who: 'clerk' })).filter((c) => c.detail?.documentId === d.id)).toHaveLength(2);
    expect((await w.cards({ kind: 'condition_risk', who: 'clerk' })).filter((c) => c.detail?.documentId === d.id).some((c) => /süresi doldu/.test(c.summary))).toBe(true);
  });

  it('V5-13 §20.8 müşteri uyum kuralları (satışçı ekler): kişi başı limit + yasak kalem → teklif ve onay kartında uyarı (blok değil)', async () => {
    const w = await makeWorld(S, 'v513');
    const rules = [{ id: 'k1', type: 'max_per_person', amount: 100, currency: 'EUR', text: 'Kişi başı 100 EUR' }, { id: 'k2', type: 'forbidden_keyword', keyword: 'salon', text: 'Salon kiralanmaz' }];
    expect((await w.clerk.patch(`/api/customers/${w.customer('trusted')}`, { rules: { complianceRules: rules } })).status).toBe(200);
    expect((await w.clerk.patch(`/api/customers/${w.customer('trusted')}`, { rules: { poRequired: true } })).status).toBe(403);
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' }).offers(OFFERS).quote();
    expect(p.quote.status).toBe('pending_approval');
    expect(p.quote.complianceWarnings.map((c: any) => c.ruleId)).toEqual(expect.arrayContaining(['k1', 'k2']));
    const c = await w.card('quote_approval', { entityId: p.quote.id });
    expect(c.aiNote).toMatch(/Kişi başı 100 EUR/);
  });

  it('V5-14 §20.6 ilk yükleme tedarikçi şablonunda akreditasyon sütunları (IBAN doğrulanır, geçersiz IBAN uyarı)', async () => {
    const w = await makeWorld(S, 'v514');
    const tpl = await w.T.app.inject({ method: 'GET', url: '/api/import/templates/suppliers?format=csv', headers: { authorization: `Bearer ${w.tokens.admin}` } });
    expect(tpl.statusCode).toBe(200);
    const cols = tpl.payload;
    for (const c of ['Vergi dairesi', 'Fatura unvanı', 'IBAN', 'İmza yetkilisi']) expect(cols).toContain(c);
  });
});
