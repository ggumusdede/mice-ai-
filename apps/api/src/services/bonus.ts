// PRD v0.5 §20.9 / §23-4 prim paneli.
//  - Only the agency owner / admin and the read-only accountant see anything here — nobody else, not even the beneficiary
//    (403 BONUS_HIDDEN here + RESTRICTIVE RLS policies on bonus_rules / project_bonus_shares / bonus_awards, migration 025).
//  - Base = COLLECTED realized profit: realized profit at actual rates (realized-fx, project base currency) × collected ratio.
//  - The admin defines the rule (versioned: a new rule deactivates the old one, nothing deleted), enters per-project shares at
//    project opening (editable, audited by the audit trigger) and decides each person's bonus in the same panel. An approval
//    is final: bonus_awards is append-only (no UPDATE / DELETE in the DB), one approval per person and project, Face ID step-up.
import type { BonusAward, BonusPanel, BonusProjectRow, BonusRule, BonusShare, Currency, DecisionInput } from '@mice/shared';
import { bonusAmount, bonusBase, bonusBlockers, collectedRatio, validateShares } from '@mice/domain';
import type { Ctx } from '../context.js';
import { requireUser } from '../context.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { verifyStepUp } from '../auth/webauthn.js';
import { projectRealizedFx } from './realized-fx.js';
import type { Row } from '../lib/mappers.js';

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const n = (v: unknown): number => Number(v ?? 0);

export function assertBonusViewer(ctx: Ctx): void {
  const u = requireUser(ctx);
  if (u.role !== 'admin' && u.role !== 'accountant') {
    throw forbidden('Prim bilgileri yalnız acenta sahibi / yönetici ve mali müşavir tarafından görülür', 'BONUS_HIDDEN');
  }
}
function assertBonusAdmin(ctx: Ctx): void {
  const u = requireUser(ctx);
  if (u.role !== 'admin') throw forbidden('Primi yalnız yönetici tanımlar ve onaylar', u.role === 'accountant' ? 'ACCOUNTANT_READ_ONLY' : 'BONUS_HIDDEN');
}

const mapRule = (r: Row): BonusRule => ({
  id: r.id, name: r.name, rate: n(r.rate), basis: 'collected_realized_profit', minProjectProfit: n(r.min_project_profit), active: !!r.active,
  note: r.note ?? null, createdAt: iso(r.created_at),
});
const mapAward = (r: Row): BonusAward => ({
  id: r.id, projectId: r.project_id, userId: r.user_id, fullName: r.full_name ?? '', decision: r.decision, baseAmount: n(r.base_amount),
  currency: r.currency, sharePct: n(r.share_pct), rate: n(r.rate), amount: n(r.amount), collectedRatio: n(r.collected_ratio), note: r.note ?? null,
  decidedByName: r.decided_by_name ?? null, decidedAt: iso(r.decided_at),
});

export async function listBonusRules(ctx: Ctx): Promise<BonusRule[]> {
  assertBonusViewer(ctx);
  return (await ctx.db.query('SELECT * FROM bonus_rules ORDER BY active DESC, created_at DESC')).rows.map(mapRule);
}

/** New rule version (the previous active one is deactivated — rules are never deleted). */
export async function createBonusRule(ctx: Ctx, b: { name: string; rate: number; minProjectProfit?: number; note?: string | null }): Promise<BonusRule> {
  assertBonusAdmin(ctx);
  if (!(b.rate >= 0 && b.rate <= 1)) throw badRequest('Oran %0–100 arasında olmalı', undefined, 'INVALID_RATE');
  await ctx.db.query('UPDATE bonus_rules SET active = false, updated_at = $1 WHERE active', [ctx.now()]);
  const r = (await ctx.db.query(
    `INSERT INTO bonus_rules (tenant_id, name, rate, min_project_profit, note, created_by) VALUES (app_tenant_id(), $1, $2, $3, $4, $5) RETURNING *`,
    [b.name.trim(), b.rate, b.minProjectProfit ?? 0, b.note?.trim() || null, ctx.user!.id])).rows[0];
  return mapRule(r);
}

/** Replaces the project's share table (people left out are set to 0 — no delete). Admin only, reason kept in the audit row. */
export async function setProjectShares(ctx: Ctx, projectId: string, b: { shares: { userId: string; sharePct: number }[]; reason?: string | null }): Promise<BonusShare[]> {
  assertBonusAdmin(ctx);
  const p = (await ctx.db.query('SELECT id FROM projects WHERE id = $1', [projectId])).rows[0];
  if (!p) throw notFound('Proje');
  const errs = validateShares(b.shares);
  if (errs.length) throw badRequest(errs[0], errs, 'INVALID_SHARES');
  if (b.shares.length) {
    const ok = (await ctx.db.query(`SELECT id FROM users WHERE id = ANY($1) AND role <> 'accountant'`, [b.shares.map((s) => s.userId)])).rows.map((r) => r.id);
    if (ok.length !== new Set(b.shares.map((s) => s.userId)).size) throw badRequest('Pay yalnız acenta çalışanlarına verilir', undefined, 'INVALID_SHARE_USER');
  }
  const now = ctx.now();
  const reason = b.reason?.trim() || null;
  const existing = (await ctx.db.query('SELECT user_id FROM project_bonus_shares WHERE project_id = $1', [projectId])).rows.map((r) => r.user_id as string);
  for (const uid of existing.filter((u) => !b.shares.some((s) => s.userId === u))) {
    await ctx.db.query('UPDATE project_bonus_shares SET share_pct = 0, set_by = $3, reason = $4, updated_at = $5 WHERE project_id = $1 AND user_id = $2', [projectId, uid, ctx.user!.id, reason, now]);
  }
  for (const s of b.shares) {
    await ctx.db.query(
      `INSERT INTO project_bonus_shares (tenant_id, project_id, user_id, share_pct, set_by, reason) VALUES (app_tenant_id(), $1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, project_id, user_id) DO UPDATE SET share_pct = EXCLUDED.share_pct, set_by = EXCLUDED.set_by, reason = EXCLUDED.reason, updated_at = $6`,
      [projectId, s.userId, s.sharePct, ctx.user!.id, reason, now]);
  }
  return projectShares(ctx, projectId);
}

async function projectShares(ctx: Ctx, projectId: string): Promise<BonusShare[]> {
  return (await ctx.db.query(
    `SELECT s.*, u.full_name, b.full_name AS set_by_name FROM project_bonus_shares s JOIN users u ON u.id = s.user_id LEFT JOIN users b ON b.id = s.set_by
      WHERE s.project_id = $1 AND s.share_pct > 0 ORDER BY u.full_name`, [projectId])).rows.map((r) => ({
    userId: r.user_id, fullName: r.full_name, sharePct: n(r.share_pct), setAt: iso(r.updated_at), setByName: r.set_by_name ?? null,
  }));
}

async function activeRule(ctx: Ctx): Promise<BonusRule | null> {
  const r = (await ctx.db.query('SELECT * FROM bonus_rules WHERE active LIMIT 1')).rows[0];
  return r ? mapRule(r) : null;
}

/** One project's row: collected realized profit, shares, entitlements, decisions. */
async function projectRow(ctx: Ctx, p: Row, rule: BonusRule | null): Promise<BonusProjectRow> {
  const fin = (await ctx.db.query(
    `SELECT COALESCE(sum(COALESCE(amount_base, amount_eur)), 0) AS invoiced,
            COALESCE(sum(COALESCE(amount_base, amount_eur)) FILTER (WHERE status IN ('paid', 'matched')), 0) AS collected
       FROM finance_entries WHERE project_id = $1 AND kind = 'customer_invoice' AND status <> 'cancelled'`, [p.id])).rows[0];
  const fx = await projectRealizedFx(ctx, p.id);
  const realizedProfit = fx.base?.profit ?? fx.profit.eur ?? null;
  const ratio = collectedRatio({ invoicedRevenue: n(fin.invoiced), collectedRevenue: n(fin.collected) });
  const base = bonusBase({ realizedProfit, invoicedRevenue: n(fin.invoiced), collectedRevenue: n(fin.collected) });
  const shares = await projectShares(ctx, p.id);
  const awards = (await ctx.db.query(
    `SELECT a.*, u.full_name, d.full_name AS decided_by_name FROM bonus_awards a JOIN users u ON u.id = a.user_id LEFT JOIN users d ON d.id = a.decided_by
      WHERE a.project_id = $1 ORDER BY a.decided_at DESC`, [p.id])).rows.map(mapAward);
  const sharesTotal = shares.reduce((s, x) => s + x.sharePct, 0);
  const people = new Map<string, string>(shares.map((s) => [s.userId, s.fullName]));
  for (const a of awards) if (!people.has(a.userId)) people.set(a.userId, a.fullName);
  const lines = [...people.entries()].map(([userId, fullName]) => {
    const share = shares.find((s) => s.userId === userId)?.sharePct ?? 0;
    const award = awards.find((a) => a.userId === userId && a.decision === 'approved') ?? awards.find((a) => a.userId === userId) ?? null;
    return { userId, fullName, sharePct: share, amount: rule ? bonusAmount(base, rule, share) : 0, award };
  });
  return {
    projectId: p.id, code: p.code, title: p.title ?? null, outcome: p.outcome, currency: (p.base_currency ?? 'EUR') as Currency,
    realizedProfit, collectedRatio: Math.round(ratio * 10000) / 10000, base, sharesTotal, lines,
    blockers: bonusBlockers({ base, sharesTotal, rule, realizedProfit, collectedRatio: ratio }),
  };
}

/** The panel: open projects (shares at opening) + won / closed ones (decisions). Admin edits, accountant reads. */
export async function bonusPanel(ctx: Ctx, q: { projectId?: string } = {}): Promise<BonusPanel> {
  assertBonusViewer(ctx);
  const rules = (await ctx.db.query('SELECT * FROM bonus_rules ORDER BY active DESC, created_at DESC')).rows.map(mapRule);
  const rule = rules.find((r) => r.active) ?? null;
  const projects = (await ctx.db.query(
    `SELECT p.id, p.code, p.title, p.outcome, p.base_currency FROM projects p
      WHERE ($1::uuid IS NULL OR p.id = $1) AND p.outcome IN ('open', 'won', 'closed') AND COALESCE(p.historical, false) = false
      ORDER BY (p.outcome = 'open'), COALESCE(p.end_date, p.start_date) DESC NULLS LAST, p.created_at DESC LIMIT 100`, [q.projectId ?? null])).rows;
  const rows: BonusProjectRow[] = [];
  for (const p of projects) rows.push(await projectRow(ctx, p, rule));
  return { rule, rules, projects: rows, canEdit: ctx.user!.role === 'admin' };
}

/** Admin decides one person's bonus on one project. Approve = final (Face ID); decline needs a note and can be revisited. */
export async function decideBonus(ctx: Ctx, b: { projectId: string; userId: string; decision: 'approved' | 'declined'; note?: string | null; biometric?: DecisionInput['biometric'] }): Promise<BonusAward> {
  assertBonusAdmin(ctx);
  const rule = await activeRule(ctx);
  if (!rule) throw conflict('Önce prim kuralını tanımlayın', 'BONUS_RULE_MISSING');
  const p = (await ctx.db.query('SELECT id, code, title, outcome, base_currency FROM projects WHERE id = $1', [b.projectId])).rows[0];
  if (!p) throw notFound('Proje');
  const row = await projectRow(ctx, p, rule);
  const line = row.lines.find((l) => l.userId === b.userId);
  if (!line || !(line.sharePct > 0)) throw conflict('Bu kişinin projede pay oranı yok', 'BONUS_NO_SHARE');
  if (line.award?.decision === 'approved') throw conflict('Bu prim onaylandı ve kesinleşti; değiştirilemez', 'BONUS_FINAL');
  const note = b.note?.trim() || null;
  let method: string | null = null;
  if (b.decision === 'approved') {
    if (!['won', 'closed'].includes(p.outcome)) throw conflict('Prim yalnız kazanılmış / kapanmış projede onaylanır', 'BONUS_PROJECT_OPEN');
    if (row.blockers.length || !(line.amount > 0)) throw conflict(row.blockers[0] ?? 'Hak edilen prim yok', 'BONUS_NOT_EARNED', row.blockers);
    // money commitment → Face ID / device key step-up (ana çatı 5)
    method = (await verifyStepUp(ctx, b.biometric)).method;
  } else if (!note) {
    throw badRequest('Prim vermeme kararında gerekçe zorunlu', undefined, 'REASON_REQUIRED');
  }
  const r = (await ctx.db.query(
    `INSERT INTO bonus_awards (tenant_id, project_id, user_id, rule_id, decision, base_amount, currency, share_pct, rate, amount, collected_ratio, note, decided_by, decided_at, biometric_method)
     VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
    [b.projectId, b.userId, rule.id, b.decision, row.base, row.currency, line.sharePct, rule.rate, b.decision === 'approved' ? line.amount : 0,
      row.collectedRatio, note, ctx.user!.id, ctx.now(), method])).rows[0];
  return mapAward({ ...r, full_name: line.fullName, decided_by_name: ctx.user!.fullName });
}

/** Staff who can receive a share (for the panel's picker). */
export async function bonusPeople(ctx: Ctx): Promise<{ id: string; fullName: string; role: string }[]> {
  assertBonusViewer(ctx);
  return (await ctx.db.query(`SELECT id, full_name, role FROM users WHERE active AND role <> 'accountant' ORDER BY full_name`)).rows
    .map((r) => ({ id: r.id, fullName: r.full_name, role: r.role }));
}
