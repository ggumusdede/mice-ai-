import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { IMPORT_FIELD_EN, IMPORT_ISSUE_CODES_EN, duplicateReasonText, importIssueText } from '../importIssues';
import { setLang } from '../lang';

const root = path.resolve(__dirname, '../../../../..');
function issueCodes(): string[] {
  const out = new Set<string>();
  for (const f of ['packages/domain/src/initial-import.ts', 'apps/api/src/services/initial-import.ts']) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of s.matchAll(/\b(?:err|warn|info)\('([A-Z][A-Z0-9_]+)'/g)) out.add(m[1]!);
    for (const m of s.matchAll(/'(SALES_OWNER_AMBIGUOUS|SALES_OWNER_NOT_FOUND)'/g)) out.add(m[1]!);
  }
  return [...out];
}

describe('import validation messages (TR server text + EN by code)', () => {
  it('every issue code emitted by the server has an English text', () => {
    const codes = issueCodes();
    expect(codes.length).toBeGreaterThan(60);
    expect(codes.filter((c) => !IMPORT_ISSUE_CODES_EN.includes(c))).toEqual([]);
  });

  it('every template column key has an English label', () => {
    const s = fs.readFileSync(path.join(root, 'packages/domain/src/initial-import.ts'), 'utf8');
    const keys = [...s.matchAll(/\bcol\('([a-z_]+)'/g)].map((m) => m[1]!);
    expect(keys.filter((k) => !IMPORT_FIELD_EN[k])).toEqual([]);
  });

  it('Turkish keeps the server message; English renders by code + params', () => {
    const issue = { code: 'NEGATIVE', message: 'Kapasite 0 veya üstü olmalı', field: 'capacity_pax', params: { label: 'Kapasite', min: 0 } };
    setLang('tr');
    expect(importIssueText(issue)).toBe('Kapasite 0 veya üstü olmalı');
    setLang('en');
    expect(importIssueText(issue)).toBe('Capacity must be 0 or more');
    expect(importIssueText({ code: 'REQUIRED', message: 'Müşteri adı zorunlu', field: 'name', params: { label: 'Müşteri adı' } })).toBe('Name is required');
    expect(importIssueText({ code: 'SOMETHING_NEW', message: 'Yeni' })).toBe('Yeni');
    expect(duplicateReasonText({ reasons: ['phone', 'similar_name'], score: 0.91, confidence: 'probable', reasonText: 'aynı telefon' })).toBe('same phone, similar name (similarity 91%)');
    setLang('tr');
  });
});
