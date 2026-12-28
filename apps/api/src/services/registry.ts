// Wires decision-kind effects and document generators. Called once by buildApp() / the worker.
// Phase B adds: payment_approval, field_extra, unbilled_payment_escalation, low_supplier_score, closing_overdue effects
// and program / rooming_list / customer_invoice_draft / supplier_confirmation document generators.
import type { AiActionType } from '@mice/shared';
import { isPromotable } from '@mice/shared';
import { registerDecisionEffect, type DecisionEffect } from './decisions.js';
import { accreditSupplier } from './suppliers.js';
import { applyMarginOverride, approveQuote, registerQuoteDocuments, rejectQuote, returnQuoteForEdit } from './quotes.js';
import { rejectRfqs, sendApprovedRfqs } from './rfqs.js';
import { approveDraft, discardDraft, getDraftRow, sendDraft } from './drafts.js';
import { assignProject } from './projects.js';
import { promoteAction, recordAutomationOutcome } from './automation.js';
import { acceptConditionRisk, approveContract } from './contracts.js';
import { verifyOffer } from './offers.js';
import { applyRuleSuggestionDecision } from './rule-suggestions.js';
import { badRequest, forbidden } from '../errors.js';
import { negotiationDraftViolations } from '@mice/domain';
import { registerPhaseB } from './phase-b-registry.js';
import { baseCurrencyChangeEffect } from './settings.js';
import { allotmentReleaseEffect, optionExpiryEffect } from './procurement.js';
import { registerTeamControl } from './team-control.js';
import { penaltyDecisionEffect, setNegotiationAuthority } from './v05-rules-a.js';

let registered = false;

/** §7 Adım 2 "Rakip tedarikçi fiyatı argüman olarak kullanılmaz" also holds for the human correction ("Düzelt") of a
 *  negotiation draft — the AI draft is checked when generated (offers.ts), the edited text is checked here. */
async function assertNoCompetitorArgument(ctx: Parameters<DecisionEffect>[0], d: Parameters<DecisionEffect>[1], edits?: Record<string, unknown>): Promise<void> {
  const text = [edits?.subject, edits?.body].filter((x): x is string => typeof x === 'string').join('\n');
  if (!text) return;
  const offerId = d.detail?.offerId as string | undefined;
  const others = offerId ? (await ctx.db.query(
    `SELECT DISTINCT s.name FROM supplier_offers so JOIN suppliers s ON s.id = so.supplier_id
      WHERE so.service_item_id = (SELECT service_item_id FROM supplier_offers WHERE id = $1)
        AND so.supplier_id <> (SELECT supplier_id FROM supplier_offers WHERE id = $1)`, [offerId])).rows.map((r) => r.name as string) : [];
  const violations = negotiationDraftViolations(text, others);
  if (violations.length) throw badRequest(`Pazarlık mesajında rakip referansı olamaz (§7 Adım 2): ${violations.join('; ')}`, { violations }, 'NEGOTIATION_RULE_VIOLATION');
}

/** approve/edit → approve the draft (with edits) and send it from the responsible user's address; reject → discard. */
const draftEffect: DecisionEffect = async (ctx, d, input) => {
  const draftId = (d.detail?.draftId as string | undefined) ?? (d.entity_type === 'message_draft' ? d.entity_id : null);
  if (!draftId) return ['no_draft'];
  if (input.action === 'reject') {
    await discardDraft(ctx, draftId);
    if (d.kind === 'negotiation_message') await ctx.db.query(`UPDATE negotiation_rounds SET status = 'rejected' WHERE draft_id = $1`, [draftId]);
    return ['draft_discarded'];
  }
  if (d.kind === 'negotiation_message' && input.action === 'edit') await assertNoCompetitorArgument(ctx, d, input.edits);
  await approveDraft(ctx, draftId, input.decidedBy, input.action === 'edit' ? input.edits : undefined);
  const out = ['draft_approved'];
  const draft = await getDraftRow(ctx, draftId);
  if (d.kind === 'negotiation_message') await ctx.db.query(`UPDATE negotiation_rounds SET status = 'approved' WHERE draft_id = $1`, [draftId]);
  if (draft.to_address) {
    // ana çatı 6 / V5-Q1–Q2: an external message is never sent by an auto-executed decision (aiGate always holds outbound kinds)
    if (input.auto) throw forbidden('İnsan onayı olmadan dışarıya mesaj gönderilemez', 'AUTONOMOUS_OUTBOUND_REFUSED');
    await sendDraft(ctx, draftId, { approvedByDecision: true, fromUserId: draft.from_user_id ?? undefined });
    if (d.kind === 'negotiation_message') await ctx.db.query(`UPDATE negotiation_rounds SET status = 'sent' WHERE draft_id = $1`, [draftId]);
    out.push('draft_sent');
  }
  return out;
};

export function registerAll(): void {
  if (registered) return;
  registered = true;
  registerQuoteDocuments();
  registerTeamControl(); // v0.5 S-01: outbound cards → on-call person

  registerDecisionEffect('quote_approval', async (ctx, d, input) => {
    const quoteId = d.entity_id as string;
    if (input.action === 'approve') return approveQuote(ctx, quoteId, input.decidedBy, d.id);
    if (input.action === 'edit') return returnQuoteForEdit(ctx, quoteId, JSON.stringify(input.edits ?? {}));
    return rejectQuote(ctx, quoteId);
  });

  registerDecisionEffect('margin_override', async (ctx, d, input) => {
    if (input.action === 'reject') return ['margin_override_rejected'];
    return applyMarginOverride(ctx, d.entity_id, input.decidedBy!, input.reason!);
  });

  registerDecisionEffect('supplier_accreditation', async (ctx, d, input) => {
    if (input.auto || !input.decidedBy) throw forbidden('Akreditasyon yalnızca yönetici kararıyla verilir', 'AI_FORBIDDEN_ACTION');
    if (input.action === 'reject') return ['accreditation_rejected'];
    await accreditSupplier(ctx, d.entity_id, input.decidedBy);
    return ['supplier_accredited'];
  });

  registerDecisionEffect('rfq_send', async (ctx, d, input) => {
    const ids = (d.detail?.rfqIds ?? []) as string[];
    if (input.action === 'reject') return rejectRfqs(ctx, ids, input.reason);
    return sendApprovedRfqs(ctx, ids, input.action === 'edit' ? input.edits : undefined);
  });

  registerDecisionEffect('outbound_message', draftEffect);
  registerDecisionEffect('negotiation_message', draftEffect);

  registerDecisionEffect('contract_diff', async (ctx, d, input) => {
    if (input.action === 'reject') {
      if (d.detail?.draftId) await discardDraft(ctx, d.detail.draftId as string);
      return ['diff_dismissed'];
    }
    return draftEffect(ctx, d, input).then((r) => r.map((x) => (x === 'draft_sent' ? 'revision_request_sent' : x)));
  });

  registerDecisionEffect('contract_approval', async (ctx, d, input) => {
    if (input.action === 'reject') {
      await ctx.db.query(`UPDATE contracts SET status = 'draft' WHERE id = $1 AND status = 'pending_approval'`, [d.entity_id]);
      return ['contract_returned'];
    }
    return approveContract(ctx, d.entity_id, input.decidedBy);
  });

  registerDecisionEffect('condition_risk', async (ctx, d, input) => {
    // PRD v0.5 §20.3 / P-2: penalty-charge and negotiation-authority cards reuse the warning-card kind
    if (d.detail?.type === 'cancellation_penalty') return penaltyDecisionEffect(ctx, d, input);
    if (d.detail?.type === 'negotiation_grant') {
      if (input.action === 'reject') return ['negotiation_grant_declined'];
      if (input.auto || !input.decidedBy) throw forbidden('Yetki yalnızca yönetici kararıyla verilir', 'AI_FORBIDDEN_ACTION');
      await setNegotiationAuthority(ctx, String(d.detail.userId), true, input.decidedBy);
      return ['negotiation_authority_granted'];
    }
    if (input.action === 'reject') return ['condition_risk_not_accepted'];
    if (d.detail?.impact) return ['acknowledged'];
    return acceptConditionRisk(ctx, d.entity_id, input.decidedBy);
  });

  registerDecisionEffect('assignment', async (ctx, d, input) => {
    if (input.action === 'reject') return ['assignment_rejected'];
    const userId = (input.action === 'edit' ? (input.edits?.userId as string | undefined) : undefined) ?? (d.detail?.userId as string);
    await assignProject(ctx, d.project_id, userId);
    return [`project_assigned:${userId}`];
  });

  registerDecisionEffect('automation_promotion', async (ctx, d, input) => {
    const actionType = d.detail?.actionType as AiActionType;
    if (input.action === 'reject') return ['promotion_declined'];
    if (!input.decidedBy || !isPromotable(actionType)) throw forbidden('Bu iş türü otomatiğe alınamaz', 'NOT_PROMOTABLE');
    await promoteAction(ctx, actionType, input.decidedBy);
    return [`automation_promoted:${actionType}`];
  });

  registerDecisionEffect('automation_demotion', async () => ['acknowledged']);

  registerDecisionEffect('audit_sample', async () => ['sample_reviewed']); // counter outcome handled in decide()

  registerDecisionEffect('checklist_question', async (ctx, d, input) => {
    const id = d.entity_id as string;
    if (input.action === 'reject') {
      await ctx.db.query(`UPDATE checklist_questions SET status = 'rejected', decision_id = $2 WHERE id = $1`, [id, d.id]);
      return ['checklist_question_rejected'];
    }
    const q = input.action === 'edit' && typeof input.edits?.question === 'string' ? input.edits.question : null;
    await ctx.db.query(`UPDATE checklist_questions SET status = 'active', question = COALESCE($2, question), decision_id = $3 WHERE id = $1`, [id, q, d.id]);
    return ['checklist_question_activated'];
  });

  registerDecisionEffect('rule_suggestion', async (ctx, d, input) => {
    // §6: rule changes are forbidden for AI — only an admin decision applies them (§16.5 patch / scoped override, audited)
    if (input.auto || !input.decidedBy) throw forbidden('Kural değişikliği yalnızca yönetici kararıyla', 'AI_FORBIDDEN_ACTION');
    return applyRuleSuggestionDecision(ctx, d, input);
  });

  registerDecisionEffect('low_confidence_review', async (ctx, d, input) => {
    const offerId = (d.detail?.offerId as string) ?? d.entity_id;
    if (input.action === 'reject') return ['reading_rejected'];
    const patch = input.action === 'edit' ? (input.edits ?? {}) : {};
    const o = await verifyOffer(ctx, offerId, patch);
    return [`offer_verified:${o.id}`];
  });

  void recordAutomationOutcome;
  // phase B: payment_approval, field_extra, low_confidence_review (bank match), unbilled_payment_escalation,
  // low_supplier_score, closing_overdue effects + customer_invoice_draft generator + notification hook
  registerPhaseB();
  // v0.5-A para ve tedarik çekirdeği (S-19 ana para birimi, S-03 release / opsiyon kartları) — human decisions only
  registerDecisionEffect('base_currency_change', (ctx, d, input) => baseCurrencyChangeEffect(ctx, d, input));
  registerDecisionEffect('allotment_release', (ctx, d, input) => allotmentReleaseEffect(ctx, d, input));
  registerDecisionEffect('supplier_option_expiry', (ctx, d, input) => optionExpiryEffect(ctx, d, input));
}
