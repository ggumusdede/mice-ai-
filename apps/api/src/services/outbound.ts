// PRD v0.5 kalan kod işleri (v0.5-C): §20.11 yurt dışı Faz 1 kalanı (yabancı banka bilgisi, etkinlik yerel saati), docs/12 plan 5
// haftalık "kapora önce istisnaları", §20.8 müşteri uyum kuralları → saha ekstrası. Thresholds come from the rules table.
import type {
  Currency, DepositFirstException, DepositFirstExceptionList, EventTimeInfo, SupplierBanking, WeeklyDepositExceptionSummary,
} from '@mice/shared';
import {
  addIsoDays, eventTimezone, fieldExtraCompliance, isForeignCountry, isValidTimeZone, mondayOfIsoDay, localDate, startOfLocalDate,
  supplierBankingCheck, validateIban, zoneDifferenceLabel, zoneDifferenceMinutes, type FieldExtraComplianceResult,
} from '@mice/domain';
import type { Ctx } from '../context.js';
import { badRequest, notFound } from '../errors.js';
import { iso } from '../lib/dates.js';
import type { Row } from '../lib/mappers.js';
import { agencyBase, currentFx, rateFor, toEur } from './fx.js';
import { normalizeBankInput } from './suppliers.js';
import { loadQuotes } from './quotes.js';

const r2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------ §20.11 yabancı banka bilgisi
function bankingView(s: Row): SupplierBanking {
  const b = supplierBankingCheck({
    country: s.country, iban: s.iban, swiftBic: s.swift_bic, accountNumber: s.bank_account_no, bankName: s.bank_name,
    bankAddress: s.bank_address, beneficiaryName: s.beneficiary_name,
  }, validateIban);
  return {
    country: s.country ?? 'TR', scheme: b.scheme, iban: s.iban ?? null, swiftBic: s.swift_bic ?? null, accountNumber: s.bank_account_no ?? null,
    bankName: s.bank_name ?? null, bankAddress: s.bank_address ?? null, beneficiaryName: s.beneficiary_name ?? null,
    missing: b.missing, warnings: b.warnings, paymentReady: b.paymentReady,
  };
}

export async function supplierBanking(ctx: Ctx, id: string): Promise<SupplierBanking> {
  const s = (await ctx.db.query('SELECT * FROM suppliers WHERE id = $1', [id])).rows[0];
  if (!s) throw notFound('Tedarikçi');
  return bankingView(s);
}

export interface BankingPatch {
  country?: string; foreignTaxId?: string | null; iban?: string | null; swiftBic?: string | null; accountNumber?: string | null;
  bankName?: string | null; bankAddress?: string | null; beneficiaryName?: string | null;
}

/** Saves residence + bank details (validated: IBAN checksum + country length, BIC format, account number). */
export async function setSupplierBanking(ctx: Ctx, id: string, b: BankingPatch): Promise<SupplierBanking> {
  const cur = (await ctx.db.query('SELECT * FROM suppliers WHERE id = $1', [id])).rows[0];
  if (!cur) throw notFound('Tedarikçi');
  const input: Record<string, unknown> = {
    iban: b.iban, swiftBic: b.swiftBic, bankAccountNumber: b.accountNumber, bankName: b.bankName, bankAddress: b.bankAddress, beneficiaryName: b.beneficiaryName,
  };
  normalizeBankInput(input as never);
  const sets: string[] = [];
  const vals: unknown[] = [id];
  const put = (col: string, v: unknown) => { if (v === undefined) return; vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (b.country) {
    put('country', b.country);
    put('foreign_tax_id', isForeignCountry(b.country) ? (b.foreignTaxId === undefined ? cur.foreign_tax_id : b.foreignTaxId?.trim() || null) : null);
  } else if (b.foreignTaxId !== undefined) put('foreign_tax_id', b.foreignTaxId?.trim() || null);
  put('iban', input.iban);
  put('swift_bic', input.swiftBic);
  put('bank_account_no', input.bankAccountNumber);
  put('bank_name', input.bankName);
  put('bank_address', input.bankAddress);
  put('beneficiary_name', input.beneficiaryName);
  if (!sets.length) return bankingView(cur);
  const row = (await ctx.db.query(`UPDATE suppliers SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals)).rows[0];
  return bankingView(row);
}

// ------------------------------------------------------------------ §20.11 etkinlik yerel saati
export async function eventTimeInfo(ctx: Ctx, p: Row): Promise<EventTimeInfo> {
  const rules = await ctx.rules();
  const agencyTz = rules.businessHours.timezone;
  const ev = eventTimezone({ eventTimezone: p.event_timezone, eventCountry: p.event_country });
  const diff = zoneDifferenceMinutes(ev.tz, agencyTz, ctx.now());
  return { eventTimezone: ev.tz, source: ev.source, agencyTimezone: agencyTz, differsFromAgency: diff !== 0, offsetLabel: zoneDifferenceLabel(diff) };
}

export function assertTimeZone(tz: string): void {
  if (!isValidTimeZone(tz)) throw badRequest(`Saat dilimi tanınmadı: ${tz} (ör. Europe/Berlin, Asia/Dubai)`, undefined, 'INVALID_TIMEZONE');
}

// ------------------------------------------------------------------ §20.8 müşteri uyum kuralları → saha ekstrası
/** Compliance check for a field extra about to be recorded (the extra itself in TRY). */
export async function fieldExtraComplianceFor(ctx: Ctx, p: Row, description: string, amountTry: number, extrasSoFarTry: number): Promise<FieldExtraComplianceResult> {
  if (!p.customer_id) return { violations: [], blocked: false };
  const c = (await ctx.db.query('SELECT rules FROM customers WHERE id = $1', [p.customer_id])).rows[0];
  const compliance = c?.rules?.complianceRules ?? [];
  if (!compliance.length) return { violations: [], blocked: false };
  const rules = await ctx.rules();
  const base: string = p.base_currency ?? 'EUR';
  let fx: Awaited<ReturnType<typeof currentFx>> | null = null;
  try { fx = await currentFx(ctx.db, base); } catch { fx = null; }
  let committedBase: number | null = null;
  const needsMoney = compliance.some((r: { type: string }) => r.type === 'max_per_person');
  if (needsMoney) {
    const accepted = (await loadQuotes(ctx, { projectId: p.id })).filter((q) => q.status === 'accepted' && q.acceptedOptionNo != null)
      .sort((a, b) => b.version - a.version)[0];
    const opt = accepted?.options.find((o) => o.optionNo === accepted.acceptedOptionNo);
    committedBase = opt ? opt.totals.saleEur + opt.vatEur + opt.accommodationTaxEur : null;
  }
  const extrasTry = extrasSoFarTry + amountTry;
  const extrasBase = fx ? (base === 'TRY' ? extrasTry : (() => { try { return toEur(fx!, extrasTry, 'TRY'); } catch { return 0; } })()) : 0;
  return fieldExtraCompliance({
    rules: compliance, description, pax: p.pax ?? null, committedBase, extrasBase,
    toRuleCurrency: (amount, cur) => { if (!cur || cur === base) return amount; if (!fx) return null; try { return amount * rateFor(fx, cur); } catch { return null; } },
    defaultEnforcement: rules.fieldExtraComplianceDefault === 'block' ? 'block' : 'warn',
  });
}

// ------------------------------------------------------------------ docs/12 plan 5: kapora önce istisnaları (haftalık)
function decisionStatus(s: string | null | undefined): DepositFirstException['decisionStatus'] {
  if (s === 'open') return 'open';
  if (s === 'approved' || s === 'edited') return 'approved';
  if (s === 'rejected') return 'rejected';
  return 'other';
}

async function exceptionRows(ctx: Ctx, from: Date, to: Date): Promise<Row[]> {
  return (await ctx.db.query(
    `SELECT fe.id, fe.project_id, fe.amount, fe.currency, COALESCE(fe.amount_base, fe.amount_eur) AS amount_base, fe.base_currency, fe.status,
            fe.meta->'depositFirstException' AS ex, p.code, p.base_currency AS project_base, c.name AS customer_name, s.name AS supplier_name,
            d.status AS decision_status, d.decided_at, u.full_name AS decided_by_name
       FROM finance_entries fe
       LEFT JOIN projects p ON p.id = fe.project_id
       LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN suppliers s ON s.id = fe.supplier_id
       LEFT JOIN LATERAL (SELECT status, decided_at, decided_by FROM decisions
                           WHERE kind = 'payment_approval' AND entity_id = fe.id ORDER BY created_at DESC LIMIT 1) d ON true
       LEFT JOIN users u ON u.id = d.decided_by
      WHERE fe.meta ? 'depositFirstException'
        AND (fe.meta->'depositFirstException'->>'at')::timestamptz >= $1 AND (fe.meta->'depositFirstException'->>'at')::timestamptz < $2
      ORDER BY (fe.meta->'depositFirstException'->>'at')::timestamptz DESC`, [from, to])).rows;
}

function weekWindow(rulesTz: string, now: Date, weekStart?: string): { ws: string; from: Date; to: Date } {
  if (weekStart && !/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) throw badRequest('weekStart YYYY-MM-DD olmalı', undefined, 'INVALID_WEEK');
  const ws = mondayOfIsoDay(weekStart ?? localDate(now, rulesTz));
  return { ws, from: startOfLocalDate(ws, rulesTz), to: startOfLocalDate(ws, rulesTz, 7) };
}

async function toAgency(ctx: Ctx, rows: Row[]): Promise<{ agency: Currency; conv: (amount: number, cur: string) => number }> {
  const agency = (await agencyBase(ctx.db)) as Currency;
  let fx: Awaited<ReturnType<typeof currentFx>> | null = null;
  try { fx = await currentFx(ctx.db, agency); } catch { fx = null; }
  void rows;
  return { agency, conv: (amount, cur) => (cur === agency || !fx ? amount : (() => { try { return toEur(fx!, amount, cur); } catch { return amount; } })()) };
}

export async function depositFirstExceptions(ctx: Ctx, weekStart?: string): Promise<DepositFirstExceptionList> {
  const rules = await ctx.rules();
  const { ws, from, to } = weekWindow(rules.businessHours.timezone, ctx.now(), weekStart);
  const rows = await exceptionRows(ctx, from, to);
  const items: DepositFirstException[] = rows.map((r) => {
    const ex = r.ex ?? {};
    const st = decisionStatus(r.decision_status);
    return {
      entryId: r.id, projectId: r.project_id, projectCode: r.code ?? null, customerName: r.customer_name ?? null, supplierName: r.supplier_name ?? null,
      amount: Number(r.amount), currency: r.currency, amountBase: r2(Number(r.amount_base ?? r.amount)), baseCurrency: (r.base_currency ?? r.project_base ?? 'EUR') as Currency,
      missingDeposit: ex.missing != null ? r2(Number(ex.missing)) : null, reason: String(ex.reason ?? ''), requestedBy: ex.byName ?? null,
      requestedAt: String(ex.at), decisionStatus: st, approvedBy: st === 'approved' || st === 'rejected' ? r.decided_by_name ?? null : null,
      approvedAt: st === 'approved' || st === 'rejected' ? iso(r.decided_at) : null, entryStatus: r.status,
    };
  });
  const { agency, conv } = await toAgency(ctx, rows);
  return {
    weekStart: ws, weekEnd: addIsoDays(ws, 6), items,
    summary: {
      count: items.length, approved: items.filter((i) => i.decisionStatus === 'approved').length, pending: items.filter((i) => i.decisionStatus === 'open').length,
      rejected: items.filter((i) => i.decisionStatus === 'rejected').length, totalBase: r2(items.reduce((s, i) => s + conv(i.amountBase, i.baseCurrency), 0)), baseCurrency: agency,
    },
  };
}

/** One summary line for the weekly report (same window as the report). */
export async function weeklyDepositExceptionSummary(ctx: Ctx, from: Date, to: Date): Promise<WeeklyDepositExceptionSummary> {
  const rows = await exceptionRows(ctx, from, to);
  const { agency, conv } = await toAgency(ctx, rows);
  return {
    count: rows.length,
    approved: rows.filter((r) => decisionStatus(r.decision_status) === 'approved').length,
    pending: rows.filter((r) => decisionStatus(r.decision_status) === 'open').length,
    totalBase: r2(rows.reduce((s, r) => s + conv(Number(r.amount_base ?? r.amount), r.base_currency ?? r.project_base ?? 'EUR'), 0)),
    baseCurrency: agency,
  };
}
