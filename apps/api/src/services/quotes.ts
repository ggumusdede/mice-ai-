// §7 Adım 3 (onay kapısı) & Adım 4 — customer quote: 2–3 options of item combinations, markup from evaluation,
// value-add lines, VAT & accommodation tax separated, customer rules applied & listed, option date ≤ supplier option,
// PDF + internal P&L. PRD v0.5: §20.1 currency order / split quote (quote_parts), §20.2 TCMB döviz satış + bank spread, +%3
// buffer SUGGESTION, §20.4 markup colour (no block; reason mandatory below target), §20.5 every quote → admin / delegate + Face ID,
// §20.8 customer compliance warnings.
import type {
  BuildQuoteRequest, ComplianceViolation, Customer, ProfitSummary, PublicQuoteView, Quote, QuoteCurrencySelection, QuoteLine, QuoteOption, QuotePart,
  Currency, QuotePartTotals, SupplierStatus,
} from '@mice/shared';
import {
  addBusinessDays, chooseOptionCurrencies, costShares, CURRENCY_REASON_LABEL, linePartCurrency, fxBufferAmount, fxBufferSuggestionFor, markupForAdvantage,
  markupStatusOf, MARKUP_BAND_LABEL, profitSummary, quoteComplianceViolations, quoteNeedsApproval, resolveFxPolicy, revisionTargetStep, round2, roleCan,
  validateQuote, type OptionCurrencyChoice, type QuoteCurrencyPlan, type QuoteValidationIssue, type ResolvedFxPolicy,
} from '@mice/domain';
import type { Ctx } from '../context.js';
import { requireUser } from '../context.js';
import { customerRowDecrypted } from './contact-privacy.js';
import { badRequest, conflict, forbidden, gone, notFound } from '../errors.js';
import { mapCustomer, mapQuoteBase, mapQuoteLine, mapServiceItem, type Row } from '../lib/mappers.js';
import { isoDate, minIsoDate } from '../lib/dates.js';
import { newPublicToken } from '../lib/crypto.js';
import { currentFx, eurEquivalent, quoteMarketFx, rateFor } from './fx.js';
import { evaluateItemOffers } from './offers.js';
import { getProjectRow, setStep } from './projects.js';
import { aiGate } from './automation.js';
import { createDecision, expireDecisionsFor } from './decisions.js';
import { generateDocument, latestDocumentFor, registerDocumentGenerator } from './documents.js';
import { aiDraft, sendDraft } from './drafts.js';
import { logAiAction } from './ai-log.js';
import { money, money as moneyFmt, pct, pct as pctFmt, renderPdf, type PdfSpec } from './pdf.js';
import { docLang, docLocale, QUOTE_DOC } from './doc-lang.js';
import type { RealizedPnl } from './documents-b.js';

export interface BuildQuoteInput extends BuildQuoteRequest {
  /** (additive) explicit customer option date; blocked if later than any supplier option (§7 Adım 3) */
  optionUntil?: string;
  /** (internal, v0.5 D-1) the accepted quote this revision changes — it stays accepted until the customer accepts the revision */
  revisesAcceptedQuoteId?: string | null;
  /** (internal, v0.5 §20.1) a split quote merged into one currency at the customer's request (→ +%3 suggestion reason) */
  mergedFromSplit?: boolean;
}

interface OptionMeta { optionNo: number; title: string }
interface QuoteMeta { options: OptionMeta[]; accommodationTaxRate: number }

const mult = (l: { quantity: number; nights: number | null }) => l.quantity * (l.nights && l.nights > 0 ? l.nights : 1);

/** Option totals: margin (Kâr÷Satış) and markup (Kâr÷Alış) separate; VAT and accommodation tax separate. */
export function assembleOption(optionNo: number, title: string, lines: QuoteLine[], accommodationTaxRate: number, fxRate: number, fxBufferPct = 0): QuoteOption {
  let cost = 0, sale = 0, vat = 0, accTax = 0;
  for (const l of lines) {
    const m = mult(l);
    cost += l.unitCostEur * m;
    const s = l.unitPriceEur * m;
    sale += s;
    vat += s * l.vatRate;
    if (l.kind === 'accommodation') accTax += s * accommodationTaxRate;
  }
  const totals: ProfitSummary = profitSummary(cost, sale);
  return {
    optionNo, title, lines, totals, vatEur: round2(vat), accommodationTaxEur: round2(accTax),
    grandTotalCustomerCurrency: round2((sale + vat + accTax) * fxRate),
    // v0.5 S-07: internal FX buffer line (customer rate = market × (1 + buffer)); 0 when quote currency = base currency
    fxBufferEur: fxBufferAmount(sale, fxBufferPct),
  };
}

/** v0.5 §20.1: customer amounts per currency part of a split quote (line amounts × the part's customer rate). */
export function partTotalsOf(lines: QuoteLine[], parts: QuotePart[], accommodationTaxRate: number): QuotePartTotals[] {
  return parts.map((pt) => {
    let sub = 0, vat = 0, acc = 0;
    for (const l of lines.filter((x) => (x.partCurrency ?? parts[0].currency) === pt.currency)) {
      const s = l.unitPriceEur * mult(l) * pt.fxRate;
      sub += s;
      vat += s * l.vatRate;
      if (l.kind === 'accommodation') acc += s * accommodationTaxRate;
    }
    return { currency: pt.currency, subtotal: round2(sub), vat: round2(vat), accommodationTax: round2(acc), grandTotal: round2(sub + vat + acc) };
  });
}

/** V5-Q3: the currency parts an option is priced in (each option decides on its own) — null when the whole option is in the
 *  quote's headline currency. Legacy split quotes (every line carries a part currency) keep all their parts. */
export function optionParts(lines: Pick<QuoteLine, 'partCurrency'>[], parts: QuotePart[]): QuotePart[] | null {
  const own = parts.filter((p) => lines.some((l) => l.partCurrency === p.currency));
  return own.length ? own : null;
}

/** Customer rate of a line: its split part's rate, else the quote rate. */
function lineRate(q: Pick<Quote, 'fxRate' | 'parts'>, l: Pick<QuoteLine, 'partCurrency'>): number {
  return (l.partCurrency && q.parts?.find((p) => p.currency === l.partCurrency)?.fxRate) || q.fxRate;
}
function lineCurrency(q: Pick<Quote, 'currency'>, l: Pick<QuoteLine, 'partCurrency'>): string {
  return l.partCurrency ?? q.currency;
}

function metaOf(r: Row): QuoteMeta {
  const m = r.options_meta;
  if (Array.isArray(m)) return { options: m, accommodationTaxRate: 0.02 };
  return m as QuoteMeta;
}

export async function loadQuotes(ctx: Ctx, f: { projectId?: string; id?: string }): Promise<Quote[]> {
  const { rows } = await ctx.db.query(
    `SELECT * FROM quotes WHERE ($1::uuid IS NULL OR project_id = $1) AND ($2::uuid IS NULL OR id = $2) ORDER BY version DESC`,
    [f.projectId ?? null, f.id ?? null]);
  if (!rows.length) return [];
  const lines = (await ctx.db.query('SELECT * FROM quote_lines WHERE quote_id = ANY($1) ORDER BY option_no, sort', [rows.map((r) => r.id)])).rows;
  const partRows = (await ctx.db.query('SELECT * FROM quote_parts WHERE quote_id = ANY($1) ORDER BY part_no', [rows.map((r) => r.id)])).rows;
  const rules = await ctx.rules();
  return rows.map((r) => {
    const meta = metaOf(r);
    const ql = lines.filter((l) => l.quote_id === r.id).map(mapQuoteLine);
    const parts: QuotePart[] = partRows.filter((x) => x.quote_id === r.id).map((x) => ({ partNo: x.part_no, currency: x.currency, fxRate: Number(x.fx_rate), fxPolicy: x.fx_policy }));
    const base = r.base_currency ?? 'EUR';
    const options = meta.options.map((o) => {
      const ol = ql.filter((l) => l.optionNo === o.optionNo);
      const opt = assembleOption(o.optionNo, o.title, ol, meta.accommodationTaxRate, Number(r.fx_rate), Number(r.fx_policy?.bufferPct ?? 0));
      const own = optionParts(ol, parts);
      if (own) {
        opt.parts = partTotalsOf(ol, own, meta.accommodationTaxRate);
        opt.fxBufferEur = fxBufferAmount(ol.filter((l) => (l.partCurrency ?? r.currency) !== base).reduce((a, l) => a + l.unitPriceEur * mult(l), 0), Number(r.fx_policy?.bufferPct ?? 0));
      }
      opt.markupStatus = markupStatusOf(o.optionNo, opt.totals, rules);
      return opt;
    });
    return { ...mapQuoteBase(r), options, parts };
  });
}

export async function getQuote(ctx: Ctx, id: string): Promise<Quote> {
  const q = (await loadQuotes(ctx, { id }))[0];
  if (!q) throw notFound('Teklif');
  return q;
}

async function getQuoteRow(ctx: Ctx, id: string, forUpdate = false): Promise<Row> {
  const { rows } = await ctx.db.query(`SELECT * FROM quotes WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [id]);
  if (!rows[0]) throw notFound('Teklif');
  return rows[0];
}

async function customerOf(ctx: Ctx, p: Row): Promise<Customer | null> {
  if (!p.customer_id) return null;
  // v0.6 K-1: decrypted server-side (the cover e-mail goes to the customer contact)
  const r = await customerRowDecrypted(ctx, p.customer_id);
  return r ? mapCustomer(r) : null;
}

const STATUS_RANK: Record<SupplierStatus, number> = { accredited: 0, passive: 1, candidate: 2 };

// ------------------------------------------------------------------ build
export async function buildQuote(ctx: Ctx, projectId: string, req: BuildQuoteInput): Promise<Quote> {
  const user = requireUser(ctx);
  const rules = await ctx.rules();
  const p = await getProjectRow(ctx, projectId, true);
  if (['lost', 'cancelled', 'closed'].includes(p.outcome)) throw conflict('Kapalı proje için teklif hazırlanamaz', 'PROJECT_CLOSED');
  const customer = await customerOf(ctx, p);
  // v0.5 S-19: the project computes in its own base currency (fixed at creation)
  const baseCurrency: string = p.base_currency ?? 'EUR';
  const fx = await currentFx(ctx.db, baseCurrency);
  const today = isoDate(ctx.now());
  if (!req.options?.length) throw badRequest('En az bir seçenek gerekli', undefined, 'OPTIONS_REQUIRED');
  // v0.5 S-03 / K-13: an extended supplier option replaces the offer's own option date
  const optionDates = new Map<string, string>(
    (await ctx.db.query(`SELECT offer_id, max(option_until)::text AS d FROM supplier_options WHERE project_id = $1 AND offer_id IS NOT NULL
       AND status IN ('active','extension_requested','confirmed') GROUP BY offer_id`, [projectId])).rows.map((r) => [r.offer_id, r.d]));

  const itemIds = [...new Set(req.options.flatMap((o) => o.lines.map((l) => l.serviceItemId)))];
  const itemRows = (await ctx.db.query('SELECT * FROM service_items WHERE id = ANY($1) AND project_id = $2', [itemIds, projectId])).rows;
  if (itemRows.length !== itemIds.length) throw badRequest('Seçeneklerdeki kalemler bu projeye ait değil', undefined, 'INVALID_ITEM');
  const evalCache = new Map<string, Awaited<ReturnType<typeof evaluateItemOffers>>>();
  const supplierStatusByItem: Record<string, SupplierStatus | null> = {};
  const lowestMarkup = markupForAdvantage(Number.NEGATIVE_INFINITY, rules.markupTiers);
  const lineRows: (QuoteLine & { supplierId: string | null; suggestedMarkup: number | null; advantage: number | null })[] = [];
  const optionLines: { optionNo: number; title: string; lines: QuoteLine[] }[] = [];

  for (const [i, opt] of req.options.entries()) {
    const optionNo = i + 1;
    const lines: QuoteLine[] = [];
    for (const l of opt.lines) {
      const item = itemRows.find((x) => x.id === l.serviceItemId)!;
      if (!evalCache.has(item.id)) evalCache.set(item.id, await evaluateItemOffers(ctx, item, p));
      const ev = evalCache.get(item.id)!;
      const offerId = item.value_add ? null : l.offerId !== undefined ? l.offerId : item.selected_offer_id;
      let unitCost = 0;
      let markup: number | null = l.markup ?? null;
      let supplierId: string | null = null;
      let optionUntil: string | null = null;
      let suggestedMarkup: number | null = null; // §16.5 learning data: tier suggestion vs applied markup
      let advantage: number | null = null;
      let costCurrency: string | null = null;
      if (offerId) {
        const offer = ev.offers.find((o) => o.id === offerId);
        if (!offer) {
          const exists = (await ctx.db.query('SELECT superseded_by FROM supplier_offers WHERE id = $1 AND service_item_id = $2', [offerId, item.id])).rows[0];
          if (exists?.superseded_by) throw conflict(`${item.description}: teklif sürümü eskidi; güncel sürümü seçin`, 'OFFER_SUPERSEDED');
          throw badRequest(`${item.description}: teklif bu kaleme ait değil`, undefined, 'INVALID_OFFER');
        }
        const e = ev.evaluations.find((x) => x.offerId === offerId);
        if (!e) throw badRequest(`${item.description}: teklif normalize edilemedi (kur?)`, undefined, 'OFFER_NOT_NORMALIZABLE');
        unitCost = e.normalized.totalNetExVatEur / Math.max(mult({ quantity: Number(item.quantity), nights: item.nights }), 1e-9);
        suggestedMarkup = e.suggestedMarkup;
        advantage = e.advantage;
        // v0.5 §20.4: the channel table is INFORMATION only — the default markup is the project target (rule targetMarkup);
        // value-less evaluations keep the old fallback only when no target is configured
        markup ??= rules.targetMarkup ?? e.suggestedMarkup ?? lowestMarkup;
        supplierId = offer.supplierId;
        costCurrency = offer.currency;
        optionUntil = optionDates.get(offer.id) ?? offer.optionUntil;
        const st = ev.suppliers.find((s) => s.id === offer.supplierId)?.status ?? 'candidate';
        const prev = supplierStatusByItem[item.id];
        if (!prev || STATUS_RANK[st] > STATUS_RANK[prev]) supplierStatusByItem[item.id] = st;
      } else if (!item.value_add) {
        throw badRequest(`${item.description}: seçili teklif yok`, undefined, 'OFFER_REQUIRED');
      } else {
        supplierStatusByItem[item.id] ??= null;
      }
      let unitPrice: number;
      if (l.unitPriceEur != null) {
        unitPrice = l.unitPriceEur;
        if (unitCost > 0 && l.markup == null) markup = unitPrice / unitCost - 1;
      } else {
        unitPrice = round2(unitCost * (1 + (markup ?? 0)));
      }
      const line: QuoteLine = {
        optionNo, serviceItemId: item.id, offerId, description: item.description, kind: item.kind, quantity: Number(item.quantity),
        unit: item.unit, nights: item.kind === 'accommodation' ? item.nights : null, unitCostEur: Math.round(unitCost * 10000) / 10000,
        unitPriceEur: unitPrice, markup: Math.round((markup ?? 0) * 10000) / 10000,
        vatRate: item.kind === 'accommodation' ? rules.vatRates.accommodation : rules.vatRates.service,
        valueAdd: item.value_add, supplierOptionUntil: optionUntil, costCurrency: costCurrency as QuoteLine['costCurrency'], partCurrency: null,
      };
      lines.push(line);
      lineRows.push({ ...line, supplierId, suggestedMarkup, advantage });
    }
    optionLines.push({ optionNo, title: opt.title, lines });
  }

  // ---- §20.1 quote currency: request → customer preference → ≥ dominant share of cost → split per cost currency.
  // V5-Q3: decided PER OPTION on its own cost shares (one option may be single-currency while another is split).
  const costLines = (ls: QuoteLine[]) => ls.map((l) => ({ costCurrency: l.costCurrency, cost: l.unitCostEur * mult(l) }));
  const shares = costShares(optionLines.flatMap((o) => costLines(o.lines)));
  const plan: QuoteCurrencyPlan = req.mergedFromSplit && req.currency
    ? (() => {
      const c = req.currency!.toUpperCase();
      const one = (o: { optionNo: number; lines: QuoteLine[] }): OptionCurrencyChoice => ({ optionNo: o.optionNo, shares: costShares(costLines(o.lines)), mode: 'single', currency: c, partCurrencies: [c], reason: 'merged' });
      return { currency: c, mode: 'single', reason: 'merged', partCurrencies: [c], options: optionLines.map(one) };
    })()
    : chooseOptionCurrencies({
      requested: req.currency ?? null, customerPreferred: customer?.rules.preferredCurrency ?? null, baseCurrency,
      threshold: rules.quoteCurrencyDominantShare, splitMode: req.splitMode,
      options: optionLines.map((o) => ({ optionNo: o.optionNo, lines: costLines(o.lines) })),
    });
  const currency = plan.currency;
  const choiceOf = new Map(plan.options.map((o) => [o.optionNo, o]));
  for (const o of optionLines) for (const l of o.lines) l.partCurrency = linePartCurrency(choiceOf.get(o.optionNo)!, currency, l.costCurrency) as QuoteLine['partCurrency'];
  for (const l of lineRows) l.partCurrency = linePartCurrency(choiceOf.get(l.optionNo)!, currency, l.costCurrency) as QuoteLine['partCurrency'];
  // quote_parts = every currency a line is priced in (needed whenever an option is not in the headline currency)
  const partCurrencies = plan.partCurrencies.filter((c) => lineRows.some((l) => l.partCurrency === c));
  const split = partCurrencies.length > 0;
  const currencySelection: QuoteCurrencySelection = {
    mode: plan.mode, reason: plan.reason, shares, threshold: rules.quoteCurrencyDominantShare,
    options: plan.options.map((o) => ({ optionNo: o.optionNo, mode: o.mode, reason: o.reason, currency: o.currency as Currency, partCurrencies: o.partCurrencies as Currency[], shares: o.shares })),
  };

  // ---- §20.2 FX: TCMB döviz satış + fixed bank spread (rule fxBankSpread) — mandatory policy per currency part (S-07)
  const market = await quoteMarketFx(ctx.db, baseCurrency, today);
  const policies = new Map<string, ResolvedFxPolicy>();
  for (const c of [...new Set([currency, ...partCurrencies])]) {
    const marketRate = c === baseCurrency ? 1 : rateFor(market, c);
    const r = resolveFxPolicy(
      { baseCurrency, quoteCurrency: c, marketRate, ...req.fxPolicy, bankSpreadPct: rules.fxBankSpread },
      { rateSource: market.source, rateDate: market.date, validUntil: '9999-12-31', rules });
    if (r.errors.length) throw badRequest(`Kur politikası: ${r.errors.join('; ')}`, r.errors, 'FX_POLICY_INVALID');
    policies.set(c, r.policy);
  }
  const fxPol = { policy: policies.get(currency)! };
  const fxRate = fxPol.policy.customerRate;
  const appliedBuffer = Math.max(...[...policies.values()].map((x) => x.bufferPct));
  const fxBufferSuggestion = fxBufferSuggestionFor({
    quoteCurrencies: plan.partCurrencies, costCurrencies: [...new Set(lineRows.map((l) => l.costCurrency).filter((x): x is NonNullable<typeof x> => !!x))],
    baseCurrency, mergedFromSplit: !!req.mergedFromSplit, eventStartDate: p.start_date ? String(p.start_date).slice(0, 10) : null, quoteDate: today,
    appliedBufferPct: appliedBuffer, rules,
  });

  const options: QuoteOption[] = optionLines.map((o) => {
    const opt = assembleOption(o.optionNo, o.title, o.lines, rules.accommodationTaxRate, fxRate, fxPol.policy.bufferPct);
    const parts = optionParts(o.lines, partCurrencies.map((c, i) => ({ partNo: i + 1, currency: c as QuotePart['currency'], fxRate: policies.get(c)!.customerRate, fxPolicy: policies.get(c)! })));
    if (parts) {
      opt.parts = partTotalsOf(o.lines, parts, rules.accommodationTaxRate);
      opt.fxBufferEur = fxBufferAmount(o.lines.filter((l) => (l.partCurrency ?? currency) !== baseCurrency).reduce((a, l) => a + l.unitPriceEur * mult(l), 0), appliedBuffer);
    }
    opt.markupStatus = markupStatusOf(o.optionNo, opt.totals, rules);
    return opt;
  });

  // ---- §20.4 markup: no block — colour band; a reason is mandatory below target
  const markupReason = (req.markupReason ?? req.marginOverrideReason)?.trim() || null;
  const below = options.map((o) => o.markupStatus!).filter((m) => m.belowTarget);
  if (below.length && !markupReason) {
    throw badRequest(`Proje markup'ı hedefin (${pct(rules.targetMarkup)}) altında — gerekçe yazın: ${below.map((m) => `Seçenek ${m.optionNo} ${pct(m.markup)} (${MARKUP_BAND_LABEL[m.band]})`).join(', ')}`,
      { markupStatus: options.map((o) => o.markupStatus) }, 'MARKUP_REASON_REQUIRED');
  }

  // ---- §20.8 customer compliance rules → warnings (quote + approval card)
  const compliance: ComplianceViolation[] = quoteComplianceViolations({
    rules: customer?.rules.complianceRules, pax: p.pax ?? null,
    options: options.map((o) => ({ optionNo: o.optionNo, grandTotalBase: o.totals.saleEur + o.vatEur + o.accommodationTaxEur, lineTexts: o.lines.map((l) => l.description) })),
    toRuleCurrency: (amount, c) => { try { return !c || c === baseCurrency ? amount : amount * rateFor(fx, c); } catch { return null; } },
  });

  // option date: min(today + standard business days, earliest supplier option); explicit date may not exceed suppliers
  const standard = isoDate(addBusinessDays(ctx.now(), rules.customerOptionBusinessDays, rules.businessHours));
  const earliestSupplier = minIsoDate(...lineRows.map((l) => l.supplierOptionUntil));
  const optionUntil = req.optionUntil ?? minIsoDate(standard, earliestSupplier);
  const validUntil = req.fxPolicy?.validUntil?.slice(0, 10) ?? optionUntil ?? fxPol.policy.validUntil;
  const fxPolicy = { ...fxPol.policy, validUntil, rateType: market.rateType, rateTable: market.rates };
  if (fxPolicy.validUntil < fxPolicy.rateDate) throw badRequest('Kur politikası: geçerlilik tarihi kur tarihinden önce olamaz', undefined, 'FX_POLICY_INVALID');

  const validation = validateQuote({
    options, items: itemRows.map(mapServiceItem), supplierStatusByItem, customerOptionUntil: optionUntil,
    customerRules: customer?.rules ?? null, rules, eventStartDate: p.start_date, eventEndDate: p.end_date,
    marginOverrideReason: markupReason,
  });
  const blocking = validation.issues.filter((x) => x.blocking);
  const warnings = validation.issues.filter((x) => !x.blocking);
  // v0.5 §20.5 / §22.3: every customer quote → admin / delegate approval with Face ID (personal authority no longer applies)
  const needsApproval = !validation.blocked && quoteNeedsApproval(user, customer, p.event_type);
  const status = validation.blocked ? 'blocked' : 'pending_approval';

  // supersede previous versions
  // v0.5 D-1: a revision of an ACCEPTED quote leaves the accepted version in force until the customer accepts the revision
  const prev = (await ctx.db.query(`SELECT id FROM quotes WHERE project_id = $1 AND status <> 'superseded' AND ($2::uuid IS NULL OR status <> 'accepted')`,
    [projectId, req.revisesAcceptedQuoteId ?? null])).rows;
  const version = (await ctx.db.query('SELECT COALESCE(max(version), 0) + 1 AS v FROM quotes WHERE project_id = $1', [projectId])).rows[0].v;
  const meta: QuoteMeta = { options: options.map((o) => ({ optionNo: o.optionNo, title: o.title })), accommodationTaxRate: rules.accommodationTaxRate };
  const q = (await ctx.db.query(
    `INSERT INTO quotes (tenant_id, project_id, version, status, currency, fx_rate, fx_source, fx_date, option_until, options_meta,
       applied_customer_rules, block_reasons, validation, requires_approval, created_by, approved_by, approved_at, margin_override_reason, margin_override_by,
       base_currency, fx_policy, revises_accepted_quote_id, currency_selection, fx_buffer_suggestion, markup_reason, compliance_warnings, merged_from_split)
     VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NULL,NULL,$15,NULL,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,
    [projectId, version, status, currency, fxRate, fxPolicy.rateSource, fxPolicy.rateDate, optionUntil, JSON.stringify(meta),
      JSON.stringify(validation.appliedCustomerRules), JSON.stringify(blocking.map((b) => b.message)), JSON.stringify(validation),
      needsApproval, user.id, below.length ? markupReason : null,
      baseCurrency, JSON.stringify(fxPolicy), req.revisesAcceptedQuoteId ?? null, JSON.stringify(currencySelection),
      fxBufferSuggestion ? JSON.stringify(fxBufferSuggestion) : null, markupReason, JSON.stringify(compliance), !!req.mergedFromSplit],
  )).rows[0];
  if (split) {
    for (const [i, c] of partCurrencies.entries()) {
      const pol = { ...policies.get(c)!, validUntil, rateType: market.rateType };
      await ctx.db.query(`INSERT INTO quote_parts (tenant_id, quote_id, part_no, currency, fx_rate, fx_policy) VALUES (app_tenant_id(), $1,$2,$3,$4,$5)`,
        [q.id, i + 1, c, pol.customerRate, JSON.stringify(pol)]);
    }
  }
  let sort = 0;
  for (const l of lineRows) {
    await ctx.db.query(
      `INSERT INTO quote_lines (tenant_id, quote_id, option_no, service_item_id, offer_id, supplier_id, description, kind, quantity, unit, nights,
         unit_cost_eur, unit_price_eur, markup, vat_rate, value_add, supplier_option_until, sort, suggested_markup, advantage, unit_cost_base, unit_price_base,
         part_currency, cost_currency)
       VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
      [q.id, l.optionNo, l.serviceItemId, l.offerId, l.supplierId, l.description, l.kind, l.quantity, l.unit, l.nights,
        // v0.5 S-19: *_base = project base currency; deprecated *_eur keeps the EUR equivalent
        Math.round(eurEquivalent(fx, l.unitCostEur, baseCurrency) * 10000) / 10000, Math.round(eurEquivalent(fx, l.unitPriceEur, baseCurrency) * 10000) / 10000, l.markup, l.vatRate, l.valueAdd, l.supplierOptionUntil, sort++,
        l.suggestedMarkup == null ? null : Math.round(l.suggestedMarkup * 10000) / 10000,
        l.advantage == null || !Number.isFinite(l.advantage) ? null : Math.max(-9999, Math.min(9999, Math.round(l.advantage * 10000) / 10000)),
        l.unitCostEur, l.unitPriceEur, l.partCurrency ?? null, l.costCurrency ?? null],
    );
  }
  for (const pr of prev) {
    await ctx.db.query(`UPDATE quotes SET status = 'superseded', superseded_by = $2 WHERE id = $1`, [pr.id, q.id]);
    await expireDecisionsFor(ctx, 'quote', pr.id);
  }
  await logAiAction(ctx, {
    actionType: 'margin_suggestion', projectId, entityType: 'quote', entityId: q.id,
    result: { confidence: 1, model: 'domain', data: { markups: lineRows.map((l) => ({ itemId: l.serviceItemId, markup: l.markup })) } },
  });

  // decisions — v0.5 §20.5: no separate margin_override gate; the markup colour + reason, the FX suggestion and the currency parts
  // are shown INSIDE the quote approval card (admin / delegate, Face ID every time — never automated)
  if (needsApproval) {
    const notes = [
      ...warnings.map((w) => w.message),
      ...compliance.map((c) => c.message),
      ...(fxBufferSuggestion ? [`Kur payı önerisi ${pct(fxBufferSuggestion.pct)} (${fxBufferSuggestion.labels.join(', ')}): ${fxBufferSuggestion.applied ? `uygulandı (${pct(appliedBuffer)})` : 'satışçı uygulamadı'}`] : []),
    ];
    await aiGate(ctx, 'customer_quote', {
      projectId, kind: 'quote_approval', badge: notes.length || below.length ? 'critical' : 'within_rules', forceApproval: true,
      summary: `${p.code} v${version}${req.revisesAcceptedQuoteId ? ' (kabul edilmiş teklifin revizyonu — müşteri yeniden onaylayacak)' : ''}: ${options.map((o) => `${o.title} ${money(o.totals.saleEur, baseCurrency)} (markup ${pct(o.markupStatus!.markup)} ${MARKUP_BAND_LABEL[o.markupStatus!.band]}${split ? `; ${choiceOf.get(o.optionNo)!.partCurrencies.join(' + ')}` : ''})`).join(' · ')}`, titleKey: 'quote.approval', titleParams: { code: p.code, version, revision: req.revisesAcceptedQuoteId ? 1 : 0, options: JSON.stringify(options.map((o) => ({ title: o.title, sale: o.totals.saleEur, markup: Math.round(o.markupStatus!.markup * 1000) / 10, band: o.markupStatus!.band, parts: split ? choiceOf.get(o.optionNo)!.partCurrencies.join(' + ') : '' }))), currency: String(baseCurrency) },
      detail: {
        quoteId: q.id, outOfRule: warnings, appliedCustomerRules: validation.appliedCustomerRules, optionUntil, createdBy: user.fullName,
        options: options.map((o) => {
          const c = choiceOf.get(o.optionNo)!;
          return { optionNo: o.optionNo, title: o.title, totals: o.totals, parts: o.parts ?? null,
            currency: c.partCurrencies.join(' + '), currencyMode: c.mode, currencyReason: CURRENCY_REASON_LABEL[c.reason] };
        }),
        markupStatus: options.map((o) => o.markupStatus), markupReason, fxBufferSuggestion, compliance,
        currency, currencySelection: { ...currencySelection, label: CURRENCY_REASON_LABEL[plan.reason] }, parts: split ? partCurrencies : null,
        fx: { source: fxPolicy.rateSource, date: fxPolicy.rateDate, bankSpreadPct: fxPolicy.bankSpreadPct, bufferPct: appliedBuffer },
      },
      aiNote: notes.length ? notes.join(' · ') : 'Tüm kurallara uygun.',
      requiredRole: 'admin', requiresBiometric: true, entityType: 'quote', entityId: q.id, primaryActionLabel: 'Face ID ile onayla',
    });
  }
  await generateDocument(ctx, 'quote', projectId, q.id);
  await generateDocument(ctx, 'pnl', projectId, q.id);
  await setStep(ctx, projectId, 3);
  return getQuote(ctx, q.id);
}

// ------------------------------------------------------------------ Q9 hızlı revizyon
/** Follows superseded_by to the latest version of a supplier offer (supplier revised its offer). */
async function latestOfferId(ctx: Ctx, offerId: string): Promise<string> {
  let id = offerId;
  for (let i = 0; i < 50; i++) {
    const r = (await ctx.db.query('SELECT superseded_by FROM supplier_offers WHERE id = $1', [id])).rows[0];
    if (!r?.superseded_by) return id;
    id = r.superseded_by;
  }
  return id;
}

/** The BuildQuoteRequest that reproduces a revision (prefill for the editor / default body of /revise). */
export async function revisionRequestOf(ctx: Ctx, q: Quote): Promise<BuildQuoteInput> {
  const options: BuildQuoteInput['options'] = [];
  for (const o of q.options) {
    const lines: BuildQuoteInput['options'][number]['lines'] = [];
    for (const l of o.lines) {
      if (l.valueAdd || !l.offerId) lines.push({ serviceItemId: l.serviceItemId, offerId: null, unitPriceEur: l.unitPriceEur });
      else lines.push({ serviceItemId: l.serviceItemId, offerId: await latestOfferId(ctx, l.offerId), markup: l.markup });
    }
    options.push({ title: o.title, lines });
  }
  // v0.5 §20.1: a split quote is re-split (no forced currency); an automatic single-currency choice is kept as the request
  return { currency: q.parts?.length ? undefined : q.currency, options };
}

/** Q9: next revision (Rev.N+1) of the SAME quote file — same project / code; the editor sends only what changed (or nothing).
 *  Earlier revisions are never overwritten (superseded, read-only, still visible); validation + approval gates run again. */
export async function reviseQuote(ctx: Ctx, quoteId: string, patch: Partial<BuildQuoteInput> = {}): Promise<Quote> {
  requireUser(ctx);
  const row = await getQuoteRow(ctx, quoteId, true);
  if (row.status === 'superseded' || row.superseded_by) throw conflict('Bu revizyonun daha yeni bir sürümü var; en son revizyonu revize edin', 'QUOTE_NOT_LATEST', { latestQuoteId: row.superseded_by ?? null });
  // v0.5 D-1 (ürün sahibi kararı): an accepted quote CAN be revised — Rev.N needs the customer's re-approval (new link); the accepted
  // version stays in force until then. A pending revision of an accepted quote carries the link forward.
  const revisesAcceptedQuoteId: string | null = row.status === 'accepted' ? row.id : row.revises_accepted_quote_id ?? null;
  const base = await revisionRequestOf(ctx, await getQuote(ctx, quoteId));
  const req: BuildQuoteInput = {
    currency: patch.currency ?? base.currency,
    options: patch.options?.length ? patch.options : base.options,
    ...(patch.marginOverrideReason ? { marginOverrideReason: patch.marginOverrideReason } : {}),
    // v0.5 §20.4: the reason written for the previous revision carries over unless a new one is given
    ...(patch.markupReason ?? row.markup_reason ? { markupReason: patch.markupReason ?? row.markup_reason } : {}),
    ...(patch.splitMode ? { splitMode: patch.splitMode } : {}),
    ...(patch.mergedFromSplit || (row.merged_from_split && !patch.currency) ? { mergedFromSplit: true, currency: patch.currency ?? base.currency ?? row.currency } : {}),
    ...(patch.optionUntil ? { optionUntil: patch.optionUntil } : {}),
    ...(patch.fxPolicy ? { fxPolicy: patch.fxPolicy } : row.fx_policy ? { fxPolicy: { bufferPct: Number(row.fx_policy.bufferPct ?? 0) } } : {}),
    revisesAcceptedQuoteId,
  };
  return buildQuote(ctx, row.project_id, req);
}

/** v0.5 §20.1: the customer asked for ONE currency — the split quote is revised into a single-currency Rev.N+1 in `currency`;
 *  the +%3 FX buffer suggestion applies (reason "bölünmüş teklif birleştirildi"), the salesperson chooses whether to apply it. */
export async function mergeQuoteCurrency(ctx: Ctx, quoteId: string, input: { currency: string; applyFxBufferSuggestion?: boolean; markupReason?: string }): Promise<Quote> {
  requireUser(ctx);
  const rules = await ctx.rules();
  const q = await getQuote(ctx, quoteId);
  if (!q.parts?.length) throw conflict('Bu teklif zaten tek para biriminde', 'QUOTE_NOT_SPLIT');
  const currency = String(input.currency ?? '').toUpperCase();
  if (!q.parts.some((p) => p.currency === currency)) throw badRequest('Birleştirme para birimi teklifteki parçalardan biri olmalı', { currencies: q.parts.map((p) => p.currency) }, 'INVALID_CURRENCY');
  return reviseQuote(ctx, quoteId, {
    currency, splitMode: 'single', mergedFromSplit: true,
    fxPolicy: { bufferPct: input.applyFxBufferSuggestion ? rules.quoteFxBufferSuggestion : 0 },
    ...(input.markupReason ? { markupReason: input.markupReason } : {}),
  });
}

// ------------------------------------------------------------------ decision effects
export async function approveQuote(ctx: Ctx, quoteId: string, decidedBy: string | null, decisionId: string): Promise<string[]> {
  const q = await getQuoteRow(ctx, quoteId, true);
  if (q.status !== 'pending_approval') return [`quote_not_pending:${q.status}`];
  await ctx.db.query(
    `UPDATE quotes SET status = 'approved', approved_by = $2, approved_at = $3, approval_decision_id = $4 WHERE id = $1`,
    [quoteId, decidedBy, ctx.now(), decisionId]);
  return ['quote_approved'];
}

export async function returnQuoteForEdit(ctx: Ctx, quoteId: string, note: string): Promise<string[]> {
  await ctx.db.query(
    `UPDATE quotes SET status = 'draft', block_reasons = block_reasons || $2::jsonb WHERE id = $1 AND status = 'pending_approval'`,
    [quoteId, JSON.stringify([`Yönetici düzeltme istedi: ${note}`])]);
  return ['quote_returned_for_edit'];
}

export async function rejectQuote(ctx: Ctx, quoteId: string): Promise<string[]> {
  await ctx.db.query(`UPDATE quotes SET status = 'rejected' WHERE id = $1 AND status IN ('pending_approval','blocked','draft')`, [quoteId]);
  return ['quote_rejected'];
}

/** Admin margin override (with reason): re-validate; if margin was the only block → approved. */
export async function applyMarginOverride(ctx: Ctx, quoteId: string, adminId: string, reason: string): Promise<string[]> {
  const q = await getQuoteRow(ctx, quoteId, true);
  if (q.status !== 'blocked') return [`quote_not_blocked:${q.status}`];
  const issues = ((q.validation?.issues ?? []) as QuoteValidationIssue[]).filter((i) => i.blocking && i.code !== 'below_target_margin');
  if (issues.length) {
    await ctx.db.query(`UPDATE quotes SET margin_override_reason = $2, margin_override_by = $3, block_reasons = $4 WHERE id = $1`,
      [quoteId, reason, adminId, JSON.stringify(issues.map((i) => i.message))]);
    return ['margin_override_recorded', 'quote_still_blocked'];
  }
  await ctx.db.query(
    `UPDATE quotes SET status = 'approved', margin_override_reason = $2, margin_override_by = $3, approved_by = $3, approved_at = $4, block_reasons = '[]' WHERE id = $1`,
    [quoteId, reason, adminId, ctx.now()]);
  return ['margin_override_applied', 'quote_approved'];
}

// ------------------------------------------------------------------ send (Adım 3 → 4)
export function quoteLink(ctx: Ctx, token: string, lang: string | null = null): string {
  // v0.6 L-1: the public page picks its language from ?lang= (English customers get ?lang=en; Turkish links stay unchanged)
  return `${ctx.deps.config.publicBaseUrl}/q/${token}${lang === 'en' ? '?lang=en' : ''}`;
}

export async function sendQuote(ctx: Ctx, id: string): Promise<Quote> {
  const user = requireUser(ctx);
  if (!roleCan(user.role, 'send_quote')) throw forbidden('Teklif gönderme yetkiniz yok');
  const q = await getQuoteRow(ctx, id, true);
  if (q.status !== 'approved') throw conflict(`Teklif onaylı değil (durum: ${q.status})`, 'QUOTE_NOT_APPROVED');
  const doc = await latestDocumentFor(ctx, 'quote', 'quote', id);
  if (!doc || doc.status !== 'current' || doc.superseded_by) {
    throw conflict(`Teklif belgesi eski: ${doc?.stale_reason ?? 'belge yok'} — yeniden üretilmeden gönderilemez`, 'DOCUMENT_STALE');
  }
  const p = await getProjectRow(ctx, q.project_id, true);
  const customer = await customerOf(ctx, p);
  const { token, hash } = newPublicToken();
  const now = ctx.now();
  await ctx.db.query(`UPDATE documents SET sent_at = $2 WHERE id = $1`, [doc.id, now]);
  await ctx.db.query(`UPDATE quotes SET status = 'sent', sent_at = $2, sent_by = $3, public_token_hash = $4 WHERE id = $1`, [id, now, user.id, hash]);
  // §17.10: quote_sent_at stops the 2-business-day clock (first send)
  await ctx.db.query(`UPDATE projects SET quote_sent_at = COALESCE(quote_sent_at, $2), step = GREATEST(step, 4) WHERE id = $1`, [p.id, now]);
  const link = quoteLink(ctx, token, docLang((p as { document_language?: string | null }).document_language, customer?.rules.preferredLanguage));
  const to = customer?.contacts.find((c) => c.email)?.email
    ?? (await ctx.db.query(`SELECT from_address FROM inbound_messages WHERE project_id = $1 AND from_address LIKE '%@%' ORDER BY received_at LIMIT 1`, [p.id])).rows[0]?.from_address
    ?? null;
  if (to) {
    const lang = customer?.rules.preferredLanguage ?? 'tr';
    const draft = await aiDraft(ctx, {
      kind: 'quote_cover', language: lang, recipientName: customer?.contacts[0]?.name ?? customer?.name ?? null,
      facts: { projectCode: p.code, optionUntil: q.option_until, link: '{{TEKLIF_LINKI}}', options: (await getQuote(ctx, id)).options.map((o) => o.title) },
    }, { projectId: p.id, to, status: 'approved', fromUserId: user.id, entityType: 'quote', entityId: id });
    if (!draft.body.includes('{{TEKLIF_LINKI}}')) await ctx.db.query('UPDATE message_drafts SET body = body || $2 WHERE id = $1', [draft.id, '\n\nOnay linki: {{TEKLIF_LINKI}}']);
    await sendDraft(ctx, draft.id, { render: (b) => ({ body: b.split('{{TEKLIF_LINKI}}').join(link), secrets: [token] }) });
  }
  return { ...(await getQuote(ctx, id)), approvalLink: link };
}

// ------------------------------------------------------------------ public approval (Adım 4)
async function publicQuoteRow(ctx: Ctx, id: string): Promise<Row> {
  const q = await getQuoteRow(ctx, id, true);
  if (q.status === 'superseded') throw gone('Bu teklifin yeni bir sürümü gönderildi', 'QUOTE_SUPERSEDED');
  if (!['sent', 'accepted', 'revision_requested'].includes(q.status)) throw gone('Bu teklif bağlantısı geçerli değil', 'QUOTE_LINK_CLOSED');
  return q;
}

export async function publicQuoteView(ctx: Ctx, id: string): Promise<PublicQuoteView> {
  const q = await publicQuoteRow(ctx, id);
  await ctx.db.query('UPDATE quotes SET opened_at = COALESCE(opened_at, $2), open_count = open_count + 1 WHERE id = $1', [id, ctx.now()]);
  const quote = await getQuote(ctx, id);
  const p = await getProjectRow(ctx, q.project_id);
  const customer = await customerOf(ctx, p);
  const tenant = (await ctx.db.query('SELECT name FROM tenants WHERE id = app_tenant_id()')).rows[0];
  const fx = quote.fxRate;
  return {
    agencyName: tenant?.name ?? '', projectCode: p.code, customerName: p.customer_name, currency: quote.currency, optionUntil: quote.optionUntil,
    options: quote.options.map((o) => ({
      optionNo: o.optionNo, title: o.title,
      // v0.5 §20.1: in a split quote every line is priced in its own currency part
      lines: o.lines.map((l) => ({ description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: round2(l.unitPriceEur * lineRate(quote, l)), total: round2(l.unitPriceEur * mult(l) * lineRate(quote, l)), ...(quote.parts?.length ? { currency: lineCurrency(quote, l) } : {}) })),
      total: round2(o.totals.saleEur * fx), vat: round2(o.vatEur * fx), accommodationTax: round2(o.accommodationTaxEur * fx), grandTotal: o.grandTotalCustomerCurrency,
      ...(o.parts?.length ? { parts: o.parts } : {}),
    })),
    status: quote.status, firmApproval: customer?.rules.firmApproval ?? 'signed_or_po',
    ...(quote.parts?.length ? { parts: quote.parts.map((x) => ({ currency: x.currency })) } : {}),
  };
}

async function assertProjectOpenForCustomer(ctx: Ctx, projectId: string): Promise<void> {
  const { rows } = await ctx.db.query(`SELECT outcome FROM projects WHERE id = $1`, [projectId]);
  const outcome = rows[0]?.outcome as string | undefined;
  if (outcome && outcome !== 'open' && outcome !== 'won') throw conflict('Bu teklif artık geçerli değil', 'QUOTE_NO_LONGER_VALID');
}

export async function publicAccept(ctx: Ctx, id: string, input: { optionNo: number; approverName: string; poNumber?: string }): Promise<{ ok: true; firm: boolean }> {
  const q = await publicQuoteRow(ctx, id);
  // Ürün sahibi kararı (v0.4 S-Q2): kaybedilen proje "lost" olarak kalır (kayıp nedeniyle); müşteri linki artık kabul/revizyon almaz.
  await assertProjectOpenForCustomer(ctx, q.project_id);
  if (q.status !== 'sent') throw conflict('Bu teklif zaten yanıtlandı', 'QUOTE_ALREADY_ANSWERED');
  if (q.option_until && q.option_until < isoDate(ctx.now())) throw conflict('Teklifin opsiyon süresi doldu', 'QUOTE_OPTION_EXPIRED');
  const quote = await getQuote(ctx, id);
  const option = quote.options.find((o) => o.optionNo === input.optionNo);
  if (!option) throw badRequest('Geçersiz seçenek', undefined, 'INVALID_OPTION');
  if (!input.approverName?.trim()) throw badRequest('Onaylayan adı zorunludur', undefined, 'APPROVER_REQUIRED');
  const p = await getProjectRow(ctx, q.project_id, true);
  const customer = await customerOf(ctx, p);
  const firmRule = customer?.rules.firmApproval ?? 'signed_or_po'; // §17.2 default for new customers
  const firm = firmRule === 'online' || !!input.poNumber?.trim();
  const now = ctx.now();
  await ctx.db.query(
    `UPDATE quotes SET status = 'accepted', accepted_option_no = $2, accepted_at = $3, accepted_by_name = $4, po_number = $5,
       awaiting_signed_form = $6, firm_approved_at = $7 WHERE id = $1`,
    [id, input.optionNo, now, input.approverName.trim(), input.poNumber?.trim() || null, !firm, firm ? now : null]);
  for (const l of option.lines) {
    if (l.offerId) {
      await ctx.db.query(`UPDATE service_items SET selected_offer_id = $2, status = 'selected' WHERE id = $1 AND selected_offer_id IS DISTINCT FROM $2`, [l.serviceItemId, l.offerId]);
    }
  }
  if (q.revises_accepted_quote_id) await acceptRevisionOfAccepted(ctx, q, p);
  if (firm) {
    await ctx.db.query(`UPDATE projects SET outcome = 'won', step = GREATEST(step, 5) WHERE id = $1`, [p.id]);
  } else {
    await ctx.db.query(
      `INSERT INTO tasks (tenant_id, project_id, assignee_id, kind, title, source, origin_key, entity_type, entity_id)
       VALUES (app_tenant_id(), $1, $2, 'signed_form', $3, 'rule', $4, 'quote', $5) ON CONFLICT (tenant_id, origin_key) DO NOTHING`,
      [p.id, p.owner_id, `${p.code}: müşteri online seçti — imzalı onay formu / PO bekleniyor`, `quote:${id}:signed_form`, id]);
  }
  return { ok: true, firm };
}

/** v0.5 D-1: the customer accepted a revision of an accepted quote → the earlier accepted version is superseded; with a signed
 *  contract the change goes through the ek protokol (amendment) flow: one task per signed contract, linked to the contract. */
async function acceptRevisionOfAccepted(ctx: Ctx, q: Row, p: Row): Promise<void> {
  await ctx.db.query(`UPDATE quotes SET status = 'superseded', superseded_by = $2 WHERE project_id = $1 AND status = 'accepted' AND id <> $2`, [p.id, q.id]);
  const signed = (await ctx.db.query(
    `SELECT c.id, s.name FROM contracts c JOIN suppliers s ON s.id = c.supplier_id WHERE c.project_id = $1 AND c.superseded_by IS NULL AND c.status IN ('signed','amended')`, [p.id])).rows;
  for (const c of signed) {
    await ctx.db.query(
      `INSERT INTO tasks (tenant_id, project_id, assignee_id, kind, title, source, origin_key, entity_type, entity_id)
       VALUES (app_tenant_id(), $1, $2, 'contract_amendment', $3, 'rule', $4, 'contract', $5) ON CONFLICT (tenant_id, origin_key) DO NOTHING`,
      [p.id, p.owner_id, `${p.code}: müşteri Rev.${q.version}'i onayladı — ${c.name} sözleşmesi imzalı: ek protokol hazırlayın`, `quote:${q.id}:amend:${c.id}`, c.id]);
  }
}

/** Staff records the signed form / PO for 'signed_or_po' customers → firm approval. */
export async function recordFirmApproval(ctx: Ctx, id: string, input: { poNumber?: string; signedFormFileName?: string }): Promise<Quote> {
  requireUser(ctx);
  const q = await getQuoteRow(ctx, id, true);
  if (q.status !== 'accepted' || !q.awaiting_signed_form) throw conflict('Bu teklif imzalı form beklemiyor', 'NOT_AWAITING_FORM');
  if (!input.poNumber?.trim() && !input.signedFormFileName?.trim()) throw badRequest('PO numarası veya imzalı form gerekli', undefined, 'PO_OR_FORM_REQUIRED');
  await ctx.db.query(
    `UPDATE quotes SET awaiting_signed_form = false, firm_approved_at = $2, po_number = COALESCE($3, po_number), signed_form_file_name = $4 WHERE id = $1`,
    [id, ctx.now(), input.poNumber?.trim() || null, input.signedFormFileName ?? null]);
  await ctx.db.query(`UPDATE projects SET outcome = 'won', step = GREATEST(step, 5) WHERE id = $1`, [q.project_id]);
  await ctx.db.query(`UPDATE tasks SET status = 'done', completed_at = $2 WHERE origin_key = $1 AND status = 'open'`, [`quote:${id}:signed_form`, ctx.now()]);
  return getQuote(ctx, id);
}

const REVISION_FIELDS: { key: 'startDate' | 'endDate' | 'pax' | 'roomsSgl' | 'roomsDbl'; col: string; label: string }[] = [
  { key: 'startDate', col: 'start_date', label: 'Başlangıç tarihi' }, { key: 'endDate', col: 'end_date', label: 'Bitiş tarihi' },
  { key: 'pax', col: 'pax', label: 'Kişi sayısı' }, { key: 'roomsSgl', col: 'rooms_sgl', label: 'SGL oda' }, { key: 'roomsDbl', col: 'rooms_dbl', label: 'DBL oda' },
];

/** §7 Adım 4 revizyon: diff list; dates/pax changed → back to step 1, price only → step 2. */
export async function publicRevision(ctx: Ctx, id: string, message: string): Promise<{ ok: true; targetStep: 1 | 2; diff: unknown[] }> {
  await assertProjectOpenForCustomer(ctx, (await publicQuoteRow(ctx, id)).project_id);
  const q = await publicQuoteRow(ctx, id);
  if (!message?.trim()) throw badRequest('Revizyon mesajı boş olamaz', undefined, 'MESSAGE_REQUIRED');
  if (q.status !== 'sent') throw conflict('Bu teklif zaten yanıtlandı', 'QUOTE_ALREADY_ANSWERED');
  const p = await getProjectRow(ctx, q.project_id, true);
  const ex = await ctx.deps.ai.extractRequest(message, { channel: 'email', today: isoDate(ctx.now()) });
  await logAiAction(ctx, { actionType: 'diff_report', result: ex, projectId: p.id, entityType: 'quote', entityId: id, inputSummary: { revision: true } });
  const diff: { field: string; label: string; current: unknown; requested: unknown }[] = [];
  for (const f of REVISION_FIELDS) {
    const v = ex.data[f.key]?.value;
    if (v != null && String(v) !== String(p[f.col] ?? '')) diff.push({ field: f.key, label: f.label, current: p[f.col], requested: v });
  }
  if (!diff.length) diff.push({ field: 'price', label: 'Fiyat', current: null, requested: message.slice(0, 200) });
  const target = revisionTargetStep(diff.map((d) => d.field));
  await ctx.db.query(`UPDATE quotes SET status = 'revision_requested', revision_message = $2, revision_diff = $3 WHERE id = $1`, [id, message, JSON.stringify(diff)]);
  await ctx.db.query('UPDATE projects SET step = $2 WHERE id = $1', [p.id, target]);
  await ctx.db.query(
    `INSERT INTO tasks (tenant_id, project_id, assignee_id, kind, title, source, origin_key, entity_type, entity_id)
     VALUES (app_tenant_id(), $1, $2, 'quote_revision', $3, 'rule', $4, 'quote', $5) ON CONFLICT (tenant_id, origin_key) DO NOTHING`,
    [p.id, p.owner_id, `${p.code}: müşteri revizyon istedi → Adım ${target} (${diff.map((d) => d.label).join(', ')})`, `quote:${id}:revision`, id]);
  return { ok: true, targetStep: target, diff };
}

// ------------------------------------------------------------------ documents: quote PDF + internal P&L
async function quoteDocData(ctx: Ctx, quoteId: string) {
  const quote = await getQuote(ctx, quoteId);
  const p = await getProjectRow(ctx, quote.projectId);
  const customer = await customerOf(ctx, p);
  const tenant = (await ctx.db.query('SELECT name FROM tenants WHERE id = app_tenant_id()')).rows[0];
  const offerIds = [...new Set(quote.options.flatMap((o) => o.lines.map((l) => l.offerId)).filter((x): x is string => !!x))];
  const offers = offerIds.length ? (await ctx.db.query('SELECT id, version, payment_terms, cancellation_terms FROM supplier_offers WHERE id = ANY($1)', [offerIds])).rows : [];
  const itemIds = [...new Set(quote.options.flatMap((o) => o.lines.map((l) => l.serviceItemId)))];
  const deps = [
    { type: 'project', id: p.id }, { type: 'quote', id: quote.id, version: quote.version },
    ...itemIds.map((id) => ({ type: 'service_item', id })), ...offers.map((o) => ({ type: 'supplier_offer', id: o.id, version: o.version })),
    ...(customer ? [{ type: 'customer', id: customer.id }] : []),
  ];
  return { quote, p, customer, tenantName: tenant?.name ?? '', offers, deps };
}

const PRICING_STALE = /^(service_item|supplier_offer)|project değişti: .*(start_date|end_date|pax|rooms_sgl|rooms_dbl|hall_layout|fnb_needs)/;

function registerQuoteDocuments(): void {
  registerDocumentGenerator('quote', 'quote', async (ctx, { entityId }) => {
    const { quote, p, customer, tenantName, deps } = await quoteDocData(ctx, entityId!);
    const fx = quote.fxRate;
    const cur = quote.currency;
    const rules = await ctx.rules();
    // v0.6 L-1: project.document_language, else the customer's preferred language, else Turkish
    const lang = docLang((p as { document_language?: string | null }).document_language, customer?.rules.preferredLanguage);
    const L = QUOTE_DOC[lang];
    const loc = docLocale(lang);
    const money = (n: number, c: string) => moneyFmt(n, c, loc);
    const pct = (n: number) => pctFmt(n, loc);
    const clauses: string[] = [];
    if (!customer?.rules.omitPaymentCancellationClauses) {
      clauses.push(L.paymentClause, L.cancellationClause);
    }
    for (const c of customer?.rules.specialClauses ?? []) clauses.push(c);
    // v0.5 S-07: FX buffer is internal — the customer sees the rate only when the agency rule says so; optional FX clause
    const base = quote.baseCurrency ?? 'EUR';
    const pol = quote.fxPolicy ?? null;
    const buffer = Number(pol?.bufferPct ?? 0);
    if (rules.showFxClauseOnQuote && cur !== base) {
      const fxText = lang === 'en' && rules.quoteFxClauseText === QUOTE_DOC.tr.fxClauseDefault ? L.fxClauseDefault : rules.quoteFxClauseText;
      clauses.push(L.fxClause(fxText, quote.fxSource, quote.fxDate, pol?.validUntil ?? quote.optionUntil ?? '-'));
    }
    const fxLine = cur === base ? cur
      : buffer > 0 && !rules.showFxBufferToCustomer ? L.fxFixedUntil(cur, pol?.validUntil ?? quote.optionUntil ?? '-')
        : L.fxRate(cur, base, fx, quote.fxSource, quote.fxDate, buffer > 0 ? pct(buffer) : null);
    const content = {
      agencyName: tenantName, projectCode: p.code, reference: p.code, revision: quote.version, customerName: p.customer_name, currency: cur, fxRate: fx, fxSource: quote.fxSource, fxDate: quote.fxDate,
      language: lang, optionUntil: quote.optionUntil, appliedCustomerRules: quote.appliedCustomerRules, clauses, fxDisclosure: fxLine,
      options: quote.options.map((o) => ({
        optionNo: o.optionNo, title: o.title,
        lines: o.lines.map((l) => ({ description: l.description, quantity: l.quantity, unit: l.unit, nights: l.nights, unitPrice: round2(l.unitPriceEur * lineRate(quote, l)), total: round2(l.unitPriceEur * mult(l) * lineRate(quote, l)), vatRate: l.vatRate, valueAdd: l.valueAdd, currency: lineCurrency(quote, l) })),
        subtotal: round2(o.totals.saleEur * fx),
        vatLines: vatBreakdown(o, fx),
        accommodationTax: round2(o.accommodationTaxEur * fx),
        grandTotal: o.grandTotalCustomerCurrency,
        // v0.5 §20.1: split quote — subtotals per currency part
        parts: o.parts ?? null,
      })),
      parts: quote.parts?.length ? quote.parts.map((x) => x.currency) : null,
    };
    const pdf = await renderPdf({
      header: {
        agencyName: tenantName, title: L.title(p.code), subtitle: p.title,
        meta: [[L.customer, p.customer_name ?? '-'], [L.date, isoDate(ctx.now())], [L.event, `${p.start_date ?? '?'} – ${p.end_date ?? '?'}, ${L.guests(p.pax ?? '?')}`],
          // Q8: our project code is the reference the customer cites on THEIR purchase order (PO no ≠ project code)
          [L.reference, p.code],
          [L.optionUntil, quote.optionUntil ?? '-'], [L.currency, quote.parts?.length ? L.splitCurrency(quote.parts.map((x) => x.currency).join(' + ')) : fxLine], [L.version, `Rev.${quote.version}`]],
      },
      sections: [
        ...content.options.map((o) => ({
          kind: 'table' as const,
          table: {
            title: `${L.option(o.optionNo, o.title)}${content.parts ? ` — ${o.parts?.length ? o.parts.map((pt) => pt.currency).join(' + ') : cur}` : ''}`,
            columns: [{ label: L.service, width: 230 }, { label: L.quantity, width: 70, align: 'right' as const }, { label: L.unitPrice, width: 105, align: 'right' as const }, { label: L.amount, width: 110, align: 'right' as const }],
            rows: o.lines.map((l) => [l.description + (l.valueAdd ? ' *' : ''), `${l.quantity}${l.nights ? ` × ${L.nights(l.nights)}` : ''}`, money(l.unitPrice, l.currency), money(l.total, l.currency)]),
            footer: o.parts?.length
              ? o.parts.flatMap((pt) => [
                { label: L.partSubtotal(pt.currency), value: money(pt.subtotal, pt.currency) },
                { label: L.partVat(pt.currency), value: money(pt.vat, pt.currency) },
                ...(pt.accommodationTax ? [{ label: L.partAccTax(pt.currency, pct(rules.accommodationTaxRate)), value: money(pt.accommodationTax, pt.currency) }] : []),
                { label: L.partTotal(pt.currency), value: money(pt.grandTotal, pt.currency), bold: true },
              ])
              : [
                { label: L.subtotal, value: money(o.subtotal, cur) },
                ...o.vatLines.map((v) => ({ label: L.vat(pct(v.rate)), value: money(v.amount, cur) })),
                { label: L.accTax(pct(rules.accommodationTaxRate)), value: money(o.accommodationTax, cur) },
                { label: L.grandTotal, value: money(o.grandTotal, cur), bold: true },
              ],
          },
        })),
        ...(clauses.length ? [{ kind: 'text' as const, title: L.terms, lines: clauses }] : []),
      ],
      footerNote: L.footer(p.code, quote.optionUntil ?? '-'),
    });
    return { content, pdf, fileName: L.fileName(p.code, quote.version), deps };
  }, async (_ctx, doc) => {
    if (doc.stale_reason && PRICING_STALE.test(doc.stale_reason)) {
      // Q9: the UI offers "Revize et" (POST /api/quotes/:id/revise) instead of an error — details carry the quote id
      throw conflict(`Fiyatı etkileyen veri değişti (${doc.stale_reason}) — yeni teklif sürümü oluşturun`, 'QUOTE_REBUILD_REQUIRED', { quoteId: doc.entity_id ?? null, action: 'revise' });
    }
  });

  registerDocumentGenerator('pnl', 'quote', async (ctx, { entityId }) => {
    const { quote, p, tenantName, deps } = await quoteDocData(ctx, entityId!);
    const fin = (await ctx.db.query(
      `SELECT kind, status, sum(COALESCE(amount_base, amount_eur)) AS total FROM finance_entries WHERE project_id = $1 AND status <> 'cancelled' GROUP BY kind, status`, [p.id])).rows;
    const contracts = (await ctx.db.query('SELECT id, status FROM contracts WHERE project_id = $1 AND superseded_by IS NULL', [p.id])).rows;
    const base = quote.baseCurrency ?? 'EUR';
    const content = {
      projectCode: p.code, quoteVersion: quote.version, acceptedOptionNo: quote.acceptedOptionNo, baseCurrency: base, fxPolicy: quote.fxPolicy ?? null,
      options: quote.options.map((o) => ({
        optionNo: o.optionNo, title: o.title,
        lines: o.lines.map((l) => ({ description: l.description, costEur: round2(l.unitCostEur * mult(l)), saleEur: round2(l.unitPriceEur * mult(l)), markup: l.markup, valueAdd: l.valueAdd })),
        // §9 / §7 Adım 3: margin (Kâr÷Satış) and markup (Kâr÷Alış) on SEPARATE rows
        costEur: o.totals.costEur, saleEur: o.totals.saleEur, profitEur: o.totals.profitEur, margin: o.totals.margin, markup: o.totals.markup,
        // v0.5 S-07: FX buffer visible internally as its own line
        fxBufferEur: o.fxBufferEur ?? 0,
      })),
      finance: fin.map((f) => ({ kind: f.kind, status: f.status, totalEur: Number(f.total) })),
      contracts: contracts.map((c) => ({ id: c.id, status: c.status })),
      // Adım 7/8: realized P&L once there are invoices (plan vs actual; margin and markup separately)
      realized: quote.acceptedOptionNo != null ? await (await import('./documents-b.js')).realizedPnl(ctx, p.id) : null,
    };
    const realized = content.realized;
    const pdf = await renderPdf({
      header: { agencyName: tenantName, title: `İç kâr-zarar — ${p.code}`, subtitle: 'GİZLİ — müşteriye gönderilmez', meta: [['Teklif', `v${quote.version}`], ['Tarih', isoDate(ctx.now())]] },
      sections: [...content.options.map((o) => ({
        kind: 'table' as const,
        table: {
          title: `Seçenek ${o.optionNo}: ${o.title}${quote.acceptedOptionNo === o.optionNo ? ' (kabul edildi)' : ''}`,
          columns: [{ label: 'Kalem', width: 235 }, { label: `Alış (${base})`, width: 95, align: 'right' as const }, { label: `Satış (${base})`, width: 95, align: 'right' as const }, { label: 'Markup', width: 90, align: 'right' as const }],
          rows: o.lines.map((l) => [l.description, money(l.costEur, base), money(l.saleEur, base), l.valueAdd ? 'katma değer' : pct(l.markup)]),
          footer: [
            { label: 'Toplam alış', value: money(o.costEur, base) }, { label: 'Toplam satış', value: money(o.saleEur, base) },
            { label: 'Kâr', value: money(o.profitEur, base), bold: true },
            { label: 'Marj (Kâr ÷ Satış)', value: pct(o.margin) }, { label: 'Markup (Kâr ÷ Alış)', value: pct(o.markup) },
            ...(o.fxBufferEur ? [{ label: `Kur payı ${pct(Number(quote.fxPolicy?.bufferPct ?? 0))} (müşteriye gizli, ek güvence)`, value: money(o.fxBufferEur, base) }] : []),
          ],
        },
      })),
        ...(realized ? await realizedSections(realized, base) : []),
      ],
    });
    return { content, pdf, fileName: `${p.code}-kar-zarar-v${quote.version}.pdf`, deps };
  });
}

async function realizedSections(r: RealizedPnl, base = 'EUR'): Promise<PdfSpec['sections']> {
  const { planVsActualRows, realizedFxSections } = await import('./documents-b.js');
  const out: PdfSpec['sections'] = [{
    kind: 'table',
    table: {
      title: `Plan vs gerçekleşen (${base})`,
      columns: [{ label: '', width: 175 }, { label: 'Plan', width: 110, align: 'right' }, { label: 'Gerçekleşen', width: 110, align: 'right' }, { label: 'Fark', width: 110, align: 'right' }],
      rows: planVsActualRows(r, base),
    },
  }];
  if (r.suppliers.length) {
    out.push({
      kind: 'table',
      table: {
        title: `Tedarikçi: sözleşme vs fatura (${base})`,
        columns: [{ label: 'Tedarikçi', width: 205 }, { label: 'Sözleşme', width: 100, align: 'right' }, { label: 'Fatura', width: 100, align: 'right' }, { label: 'Fark', width: 100, align: 'right' }],
        rows: r.suppliers.map((s) => [s.supplier, money(s.contractEur, base), money(s.invoicedEur, base), money(s.differenceEur, base)]),
      },
    });
  }
  const lines = [
    `Müşteri faturası: ${money(r.customerInvoicedEur, base)}`,
    `Saha ekstraları: ${money(r.extras.totalEur, base)} (yansıtılan ${money(r.extras.reflectedEur, base)}, yansıtılmayan ${money(r.extras.unreflectedEur, base)})`,
    ...r.deviations.map((d) => `${d.reason}: ${money(d.amountEur, base)}`),
  ];
  out.push({ kind: 'text', title: 'Sapma nedenleri', lines });
  // Q5: both currencies, average rates, FX lines and the evidence table
  out.push(...realizedFxSections(r));
  return out;
}

function vatBreakdown(o: QuoteOption, fx: number): { rate: number; amount: number }[] {
  const m = new Map<number, number>();
  for (const l of o.lines) m.set(l.vatRate, (m.get(l.vatRate) ?? 0) + l.unitPriceEur * mult(l) * l.vatRate);
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([rate, amt]) => ({ rate, amount: round2(amt * fx) }));
}

export { registerQuoteDocuments };
