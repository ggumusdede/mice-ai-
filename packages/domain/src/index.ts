// @mice/domain — pure, deterministic business rules (no I/O). Every function is unit-tested.
// CONTRACT: the exported names and signatures below are FIXED (apps/api codes against them).
// Implementations live in the per-topic modules; additional exports may be added.
export * from './pricing.js';
export * from './normalization.js';
export * from './evaluation.js';
export * from './quote-validation.js';
export * from './contract-diff.js';
export * from './business-time.js';
export * from './project-code.js';
export * from './followups.js';
export * from './operations-calendar.js';
export * from './automation.js';
export * from './authority.js';
export * from './field-extras.js';
export * from './closing.js';
export * from './bank-matching.js';
export * from './shortlist.js';
export * from './intake.js';
export * from './propagation.js';
export * from './kvkk.js';
export * from './negotiation.js';
export * from './scoped-rules.js';
export * from './rule-suggestions.js';
export * from './initial-import.js';
export * from './import-dedup.js';
export * from './realized-fx.js';
export * from './fx-rates.js';
export * from './base-currency.js';
export * from './procurement.js';
export * from './money-controls.js';
export * from './team-control.js';
export * from './v05-rules-a.js';
export * from './holidays.js';
export * from './bonus.js';
export * from './event-scope.js';
export * from './outbound.js';
export * from './contact-privacy.js';
