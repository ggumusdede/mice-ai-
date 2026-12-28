// DB rows (snake_case) → API models (camelCase, exactly as packages/shared/src/models.ts).
import type {
  AuditEntry, AutomationCounter, ChecklistQuestion, Contract, Customer, Decision, Delegation, FinanceEntry,
  GeneratedDocument, InboundMessage, MessageDraft, Project, Quote, QuoteLine, Rfq, ServiceItem, Supplier, SupplierOffer,
  Task, User, AiActionType,
} from '@mice/shared';
import { eventTimezone, parseStaleReason, supplierAccreditationGaps } from '@mice/domain';
import { iso } from './dates.js';
import { PENDING_PASSWORD_HASH } from './crypto.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

const num = (v: unknown): number | null => (v == null ? null : Number(v));

export function mapUser(r: Row): User {
  return {
    id: r.id, tenantId: r.tenant_id, email: r.email, fullName: r.full_name, role: r.role,
    authorityLevel: r.authority_level, authorityScope: r.authority_scope ?? {}, canSign: r.can_sign,
    languages: r.languages ?? ['tr'], active: r.active, canApproveNegotiation: !!r.can_approve_negotiation,
    // (additive, pilot) invited, link not used yet
    invitePending: r.active === false && r.password_hash === PENDING_PASSWORD_HASH,
    uiLanguage: r.ui_language === 'en' ? 'en' : 'tr',
    // (additive, v0.6 K-1) admin-granted bulk export access — end of the grant (the server compares it with its own clock)
    bulkDataAccessUntil: iso(r.bulk_data_access_until) ?? null,
  };
}

export function mapDelegation(r: Row): Delegation {
  return { id: r.id, tenantId: r.tenant_id, adminId: r.admin_id, delegateId: r.delegate_id, startsAt: iso(r.starts_at)!, endsAt: iso(r.ends_at)! };
}

export function mapSupplier(r: Row): Supplier {
  return {
    id: r.id, tenantId: r.tenant_id, name: r.name, kinds: r.kinds ?? [], city: r.city, district: r.district,
    lat: num(r.lat), lng: num(r.lng), capacityPax: num(r.capacity_pax), roomCount: num(r.room_count), halls: r.halls ?? [],
    status: r.status, segment: r.segment, email: r.email, phone: r.phone, contactName: r.contact_name, commission: r.commission,
    paymentTerms: r.payment_terms, performanceScore: num(r.performance_score), avgResponseHours: num(r.avg_response_hours),
    accreditedBy: r.accredited_by, accreditedAt: iso(r.accredited_at), taxNumber: r.tax_number ?? null,
    // (additive, v0.5 §20.6) accreditation fields; missing ones are warnings only
    taxOffice: r.tax_office ?? null, invoiceTitle: r.invoice_title ?? null, invoiceAddress: r.invoice_address ?? null, iban: r.iban ?? null,
    contactPhone: r.contact_phone ?? null, contactEmail: r.contact_email ?? null, signatoryName: r.signatory_name ?? null, signatoryTitle: r.signatory_title ?? null,
    accreditationWarnings: supplierAccreditationGaps({
      taxOffice: r.tax_office, taxNumber: r.tax_number, invoiceTitle: r.invoice_title, invoiceAddress: r.invoice_address, iban: r.iban,
      contactName: r.contact_name, contactPhone: r.contact_phone ?? r.phone, contactEmail: r.contact_email ?? r.email, signatoryName: r.signatory_name, country: r.country ?? 'TR', foreignTaxId: r.foreign_tax_id ?? null,
      swiftBic: r.swift_bic, accountNumber: r.bank_account_no, bankName: r.bank_name, bankAddress: r.bank_address, beneficiaryName: r.beneficiary_name,
    }),
    // (additive, v0.5-C §20.11) residence + foreign bank details
    country: r.country ?? 'TR', foreignTaxId: r.foreign_tax_id ?? null, swiftBic: r.swift_bic ?? null, bankAccountNumber: r.bank_account_no ?? null,
    bankName: r.bank_name ?? null, bankAddress: r.bank_address ?? null, beneficiaryName: r.beneficiary_name ?? null,
    // (additive, v0.6 kayıt birleştirme) merge marker
    mergedInto: r.merged_into ?? null, mergedIntoName: r.merged_into_name ?? null, mergedAt: iso(r.merged_at) ?? null,
  };
}

export function mapCustomer(r: Row): Customer {
  return {
    id: r.id, tenantId: r.tenant_id, name: r.name, shortCode: r.short_code, taxOffice: r.tax_office, taxNumber: r.tax_number,
    // v0.6 K-1: `contacts_full` / `email_dec` / `phone_dec` = decrypted values (services/contact-privacy.ts CUSTOMER_PII_COLS);
    // without them only the contact names are known (the e-mail / phone of customers are encrypted at rest)
    billingAddress: r.billing_address, contacts: r.contacts_full ?? r.contacts ?? [],
    city: r.city ?? null, email: r.email_dec ?? r.email ?? null, phone: r.phone_dec ?? r.phone ?? null, website: r.website ?? null,
    // (additive, v0.6 kayıt birleştirme) merge marker
    mergedInto: r.merged_into ?? null, mergedIntoName: r.merged_into_name ?? null, mergedAt: iso(r.merged_at) ?? null,
    rules: {
      firmApproval: 'signed_or_po', depositRate: 0, omitPaymentCancellationClauses: false, specialClauses: [],
      preferredLanguage: 'tr', preferredCurrency: 'EUR', ...(r.rules ?? {}),
    },
  };
}

export function mapProject(r: Row): Project {
  return {
    id: r.id, tenantId: r.tenant_id, code: r.code, seq: r.seq, customerId: r.customer_id, customerName: r.customer_name,
    title: r.title, eventType: r.event_type, startDate: r.start_date, endDate: r.end_date, dateFlexibility: r.date_flexibility,
    pax: num(r.pax), roomsSgl: num(r.rooms_sgl), roomsDbl: num(r.rooms_dbl), city: r.city, district: r.district,
    hallLayout: r.hall_layout, fnbNeeds: r.fnb_needs, technicalNeeds: r.technical_needs, transferNeeds: r.transfer_needs,
    budget: num(r.budget), budgetCurrency: r.budget_currency, budgetSegment: r.budget_segment, decisionDate: r.decision_date,
    billingInfo: r.billing_info, extraction: r.extraction, step: r.step, outcome: r.outcome, lostReason: r.lost_reason,
    ownerId: r.owner_id, venueName: r.venue_name, receivedAt: iso(r.received_at)!, quoteSentAt: iso(r.quote_sent_at),
    targetBusinessDays: Number(r.target_business_days), targetOverrideReason: r.target_override_reason,
    customerWaitMinutes: r.customer_wait_minutes, eventEndedAt: iso(r.event_ended_at), closedAt: iso(r.closed_at),
    createdAt: iso(r.created_at)!, historical: r.historical === true,
    baseCurrency: r.base_currency ?? 'EUR',
    // (additive, v0.5-C §20.11) event country + local zone (project value, else the country default)
    eventCountry: r.event_country ?? 'TR', eventTimezone: eventTimezone({ eventTimezone: r.event_timezone, eventCountry: r.event_country }).tz,
    // (additive, v0.6 L-1) language of the customer-facing documents; null = follow the customer
    documentLanguage: r.document_language === 'en' || r.document_language === 'tr' ? r.document_language : null,
  };
}

export function mapInbound(r: Row): InboundMessage {
  return { id: r.id, tenantId: r.tenant_id, projectId: r.project_id, channel: r.channel, fromAddress: r.from_address, subject: r.subject, body: r.body, receivedAt: iso(r.received_at)! };
}

export function mapServiceItem(r: Row): ServiceItem {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, kind: r.kind, description: r.description,
    dateFrom: r.date_from, dateTo: r.date_to, quantity: Number(r.quantity), unit: r.unit, nights: num(r.nights),
    specs: r.specs ?? {}, selectedOfferId: r.selected_offer_id, valueAdd: r.value_add, status: r.status,
  };
}

export function mapRfq(r: Row): Rfq {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, serviceItemId: r.service_item_id, supplierId: r.supplier_id,
    status: r.status, sentBy: r.sent_by, sentAt: iso(r.sent_at), deadlineAt: iso(r.deadline_at), linkExpiresAt: iso(r.link_expires_at),
    reminderSentAt: iso(r.reminder_sent_at), callTaskCreatedAt: iso(r.call_task_created_at), overrideReason: r.override_reason,
  };
}

export function mapOffer(r: Row): SupplierOffer {
  return {
    id: r.id, tenantId: r.tenant_id, rfqId: r.rfq_id, serviceItemId: r.service_item_id, supplierId: r.supplier_id,
    version: r.version, source: r.source, currency: r.currency, lines: r.lines ?? [], optionUntil: r.option_until,
    guaranteePax: num(r.guarantee_pax), attritionTerms: r.attrition_terms, paymentTerms: r.payment_terms,
    prepaymentRate: num(r.prepayment_rate), cancellationTerms: r.cancellation_terms, overtimeTerms: r.overtime_terms,
    notes: r.notes, confidence: num(r.confidence), verifiedBy: r.verified_by, supersededBy: r.superseded_by,
    negotiationRound: r.negotiation_round, createdAt: iso(r.created_at)!,
    penaltySchedule: r.penalty_schedule ?? null, penaltyScheduleStatus: r.penalty_schedule_status ?? 'none',
  };
}

export function mapQuoteLine(r: Row): QuoteLine {
  return {
    id: r.id, optionNo: r.option_no, serviceItemId: r.service_item_id, offerId: r.offer_id, description: r.description,
    kind: r.kind, quantity: Number(r.quantity), unit: r.unit, nights: num(r.nights),
    // v0.5 S-19: amounts in the quote's base currency (*_base); *_eur is the deprecated EUR equivalent
    unitCostEur: Number(r.unit_cost_base ?? r.unit_cost_eur),
    unitPriceEur: Number(r.unit_price_base ?? r.unit_price_eur), markup: Number(r.markup), vatRate: Number(r.vat_rate), valueAdd: r.value_add,
    supplierOptionUntil: r.supplier_option_until, costCurrency: r.cost_currency ?? null, partCurrency: r.part_currency ?? null,
  };
}

/** options are assembled by services/quotes.ts (they need tax rules); this maps the scalar part. */
export function mapQuoteBase(r: Row): Omit<Quote, 'options'> {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, version: r.version, status: r.status, currency: r.currency,
    fxRate: Number(r.fx_rate), fxSource: r.fx_source, fxDate: r.fx_date, optionUntil: r.option_until,
    appliedCustomerRules: r.applied_customer_rules ?? [], blockReasons: r.block_reasons ?? [], requiresApproval: r.requires_approval,
    createdBy: r.created_by, approvedBy: r.approved_by, sentAt: iso(r.sent_at), openedAt: iso(r.opened_at),
    acceptedOptionNo: r.accepted_option_no, acceptedAt: iso(r.accepted_at), marginOverrideReason: r.margin_override_reason,
    createdAt: iso(r.created_at)!,
    // (additive, Q8 / Q9)
    poNumber: r.po_number ?? null, acceptedByName: r.accepted_by_name ?? null, firmApprovedAt: iso(r.firm_approved_at),
    awaitingSignedForm: !!r.awaiting_signed_form, supersededBy: r.superseded_by ?? null,
    // (additive, v0.5)
    baseCurrency: r.base_currency ?? 'EUR', fxPolicy: r.fx_policy ?? null, revisesAcceptedQuoteId: r.revises_accepted_quote_id ?? null,
    // (additive, v0.5 §20.1 / §20.2 / §20.4 / §20.8)
    currencySelection: r.currency_selection ?? null, fxBufferSuggestion: r.fx_buffer_suggestion ?? null, markupReason: r.markup_reason ?? null,
    complianceWarnings: r.compliance_warnings ?? [],
  };
}

export function mapContract(r: Row): Contract {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, supplierId: r.supplier_id, serviceItemIds: r.service_item_ids ?? [],
    version: r.version, template: r.template, status: r.status, fields: r.fields, extractionConfidence: num(r.extraction_confidence),
    diff: r.diff ?? [], conditionRiskEur: num(r.condition_risk_base ?? r.condition_risk_eur), conditionRiskNote: r.condition_risk_note, locked: r.locked,
    signedAt: iso(r.signed_at), signedBy: r.signed_by, amendmentOf: r.amendment_of, createdAt: iso(r.created_at)!,
  };
}

export function mapDocument(r: Row): GeneratedDocument {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, kind: r.kind, version: r.version, status: r.status,
    staleReason: r.stale_reason, staleInfo: parseStaleReason(r.stale_reason), generatedAt: iso(r.generated_at)!, content: r.content ?? {},
    downloadUrl: r.file_data !== undefined || r.has_file ? `/api/documents/${r.id}/file` : undefined,
  };
}

export function mapTask(r: Row): Task {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, assigneeId: r.assignee_id, kind: r.kind, title: r.title,
    dueAt: iso(r.due_at), status: r.status, source: r.source,
  };
}

export function mapDecision(r: Row): Decision {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, projectCode: r.project_code ?? null, kind: r.kind, badge: r.badge,
    summary: r.summary, ...(r.title_key ? { titleKey: r.title_key, titleParams: r.title_params ?? {} } : {}), detail: r.detail ?? {}, aiNote: r.ai_note, primaryActionLabel: r.primary_action_label,
    requiredRole: r.required_role, requiresBiometric: r.requires_biometric, urgent: r.urgent, entityType: r.entity_type,
    entityId: r.entity_id, draft: r.draft, status: r.status, decidedBy: r.decided_by, decidedAt: iso(r.decided_at),
    decidedDevice: r.decided_device, viaDelegation: r.via_delegation, createdAt: iso(r.created_at)!,
    assignedTo: r.assigned_to ?? null, assignedToName: r.assigned_to_name ?? null, escalationLevel: r.escalation_level ?? 0,
    deadlineAt: iso(r.deadline_at) ?? null, routedToDeputy: !!r.routed_to_deputy_at,
  };
}

export function mapDraft(r: Row): MessageDraft {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, kind: r.kind, channel: r.channel, to: r.to_address,
    subject: r.subject, body: r.body, language: r.language, status: r.status, fromUserId: r.from_user_id,
    aiGenerated: r.ai_generated, createdAt: iso(r.created_at)!,
  };
}

export function mapFinance(r: Row): FinanceEntry {
  return {
    id: r.id, tenantId: r.tenant_id, projectId: r.project_id, serviceItemId: r.service_item_id, supplierId: r.supplier_id,
    kind: r.kind, amount: Number(r.amount), currency: r.currency, amountEur: Number(r.amount_base ?? r.amount_eur), baseCurrency: r.base_currency ?? 'EUR', dueDate: r.due_date,
    status: r.status, reference: r.reference, invoiceNo: r.invoice_no, meta: r.meta ?? {}, createdAt: iso(r.created_at)!,
    fxEvidence: {
      actualFxRate: num(r.actual_fx_rate), eurTryRate: num(r.eur_try_rate), rateSource: r.rate_source ?? null, valueDate: r.value_date ?? null,
      paid: r.paid_at || r.paid_amount != null
        ? { amount: num(r.paid_amount), currency: r.paid_currency ?? null, fxRate: num(r.paid_fx_rate), eurTryRate: num(r.paid_eur_try_rate), rateSource: r.paid_rate_source ?? null }
        : null,
    },
  };
}

export function mapChecklist(r: Row): ChecklistQuestion {
  return { id: r.id, tenantId: r.tenant_id, eventType: r.event_type, question: r.question, field: r.field, status: r.status, source: r.source };
}

export function mapCounter(r: Row): AutomationCounter {
  return {
    actionType: r.action_type as AiActionType, mode: r.mode, consecutiveClean: r.consecutive_clean, threshold: r.threshold,
    sampleRate: Number(r.sample_rate), promotedAt: iso(r.promoted_at), demotedAt: iso(r.demoted_at), totalAuto: r.total_auto,
    totalSampled: r.total_sampled, sampleErrors: r.sample_errors,
  };
}

export function mapAudit(r: Row): AuditEntry {
  return {
    id: String(r.id), tenantId: r.tenant_id, actorType: r.actor_type, actorId: r.actor_id, entity: r.entity, entityId: r.entity_id,
    action: r.action, before: r.before, after: r.after, device: r.device, at: iso(r.at)!,
  };
}
