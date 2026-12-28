// v0.6 kayıt birleştirme (docs/14 §15a ek, docs/12 [Ürün kararı]) — pure rules for merging two records that are BOTH already
// in the database (contact / customer / supplier). No I/O: the API (services/record-merge.ts) feeds the rows in.
//
//   * existingDuplicatePairs: the import duplicate logic (DuplicateIndex) run over the live records of one kind → pairs;
//   * planMerge: per field, which value the survivor keeps. Default = the survivor's value; only its EMPTY fields are filled from
//     the merged record. Sensitive fields (bank / tax / invoice) are NEVER auto-filled: a differing, non-empty value on the merged
//     record needs an explicit choice (else `missingSensitive` → the API refuses with SENSITIVE_CHOICE_REQUIRED);
//   * mergeUndoAvailable: undo only when nothing was repointed and it was not undone yet.
import type { MergeChoice, MergeFieldSpec } from '@mice/shared';
import { DuplicateIndex, type DedupKind, type DedupRecord, type DuplicateConfidence, type DuplicateReason } from './import-dedup.js';

// ------------------------------------------------------------------ suggestions
export interface ExistingDuplicatePair {
  /** the older record (first in input order) */
  aId: string;
  bId: string;
  confidence: DuplicateConfidence;
  score: number;
  reasons: DuplicateReason[];
}

/** Canonical key of an unordered pair. */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Probable duplicate pairs among live records of one kind (input order = age, oldest first). Each pair once; `dismissed` pair
 * keys ("ayrı kayıtlar") are skipped. Best first (exact, then score), at most `limit`.
 */
export function existingDuplicatePairs(kind: DedupKind, records: DedupRecord[], opts: { dismissed?: Set<string>; limit?: number; perRecord?: number } = {}): ExistingDuplicatePair[] {
  const idx = new DuplicateIndex(kind);
  const seen = new Set<string>();
  const out: ExistingDuplicatePair[] = [];
  for (const r of records) {
    for (const c of idx.candidates(r, opts.perRecord ?? 5)) {
      const k = pairKey(c.id, r.id);
      if (seen.has(k) || opts.dismissed?.has(k)) continue;
      seen.add(k);
      out.push({ aId: c.id, bId: r.id, confidence: c.confidence, score: c.score, reasons: c.reasons });
    }
    idx.add(r, 'existing');
  }
  out.sort((x, y) => (x.confidence === y.confidence ? 0 : x.confidence === 'exact' ? -1 : 1) || y.score - x.score);
  return out.slice(0, opts.limit ?? 200);
}

// ------------------------------------------------------------------ field plan
export function isEmptyValue(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
}

const canon = (v: unknown): string => (isEmptyValue(v) ? '' : typeof v === 'string' ? v.trim() : JSON.stringify(v));

export function sameValue(a: unknown, b: unknown): boolean {
  return canon(a) === canon(b);
}

function union(a: unknown, b: unknown): unknown[] {
  const out: unknown[] = [];
  const keys = new Set<string>();
  for (const x of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    const k = JSON.stringify(x);
    if (keys.has(k)) continue;
    keys.add(k);
    out.push(x);
  }
  return out;
}

export interface MergePlan {
  /** the survivor's resulting value of every field */
  values: Record<string, unknown>;
  /** fields whose value changes on the survivor */
  changed: string[];
  /** where each resulting value came from */
  source: Record<string, 'survivor' | 'merged' | 'both'>;
  /** sensitive fields where the merged record holds another, non-empty value and no explicit choice was given */
  missingSensitive: string[];
  /** choices that are not allowed (unknown field, 'both' on a non-list field) */
  invalidChoices: string[];
}

/**
 * The survivor's values after the merge. `choices[field]`: 'survivor' keeps, 'merged' takes the other record's value, 'both'
 * (list fields) keeps the union. Without a choice: the survivor's value; an empty survivor field is filled from the merged
 * record — except sensitive fields, which are never auto-filled.
 */
export function planMerge(fields: MergeFieldSpec[], survivor: Record<string, unknown>, merged: Record<string, unknown>, choices: Record<string, MergeChoice> = {}): MergePlan {
  const plan: MergePlan = { values: {}, changed: [], source: {}, missingSensitive: [], invalidChoices: [] };
  const known = new Set(fields.map((f) => f.key));
  for (const k of Object.keys(choices)) if (!known.has(k)) plan.invalidChoices.push(k);
  for (const f of fields) {
    const s = survivor[f.key];
    const m = merged[f.key];
    const choice = choices[f.key];
    let value: unknown = s;
    let source: 'survivor' | 'merged' | 'both' = 'survivor';
    if (choice === 'both' && !f.list) plan.invalidChoices.push(f.key);
    if (choice === 'merged') {
      value = m;
      source = 'merged';
    } else if (choice === 'both' && f.list) {
      value = union(s, m);
      source = 'both';
    } else if (choice === 'survivor') {
      value = s;
    } else if (f.sensitive) {
      if (!isEmptyValue(m) && !sameValue(s, m)) plan.missingSensitive.push(f.key);
    } else if (isEmptyValue(s) && !isEmptyValue(m)) {
      value = m;
      source = 'merged';
    }
    plan.values[f.key] = value ?? null;
    plan.source[f.key] = source;
    if (!sameValue(s, value)) plan.changed.push(f.key);
  }
  return plan;
}

// ------------------------------------------------------------------ undo
export function mergeUndoAvailable(m: { repointedTotal: number; undoneAt: string | Date | null; survivorMerged?: boolean }): { available: boolean; reason: 'repointed' | 'undone' | 'survivor_merged' | null } {
  if (m.undoneAt) return { available: false, reason: 'undone' };
  if (m.repointedTotal > 0) return { available: false, reason: 'repointed' };
  if (m.survivorMerged) return { available: false, reason: 'survivor_merged' };
  return { available: true, reason: null };
}

/** Sum of a repoint summary ({ projects: 2, contacts: 1 }). */
export function repointedTotal(r: Record<string, number> | null | undefined): number {
  return Object.values(r ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
}
