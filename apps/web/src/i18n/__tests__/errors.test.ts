import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EN_ERROR_MESSAGES, localizedApiMessage } from '../errors';
import { setLang } from '../lang';

/** Every error code the API can throw, found by scanning apps/api/src (AppError + the badRequest/forbidden/conflict/gone
 *  helpers + `code: 'X'` literals). The server message is the Turkish text; errors.ts must carry the English one. */
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith('.ts') ? [p] : [];
  });
}

function apiErrorCodes(): Map<string, string> {
  const root = path.resolve(__dirname, '../../../../api/src');
  const codes = new Map<string, string>();
  const add = (c: string, f: string) => { if (!codes.has(c)) codes.set(c, path.relative(root, f)); };
  for (const f of walk(root)) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/new AppError\(\s*\d+\s*,\s*'([A-Z][A-Z0-9_]+)'/g)) add(m[1]!, f);
    for (const m of s.matchAll(/\b(?:badRequest|forbidden|conflict|gone)\((?:[^()]|\([^()]*\))*?,\s*'([A-Z][A-Z0-9_]{2,})'/g)) add(m[1]!, f);
    for (const m of s.matchAll(/\bcode: '([A-Z][A-Z0-9_]{2,})'/g)) add(m[1]!, f);
  }
  return codes;
}

describe('API error codes → English messages', () => {
  const codes = apiErrorCodes();

  it('finds the codes in apps/api/src', () => {
    expect(codes.size).toBeGreaterThan(150);
  });

  it('every code thrown by the API has an English message in errors.ts', () => {
    const missing = [...codes].filter(([c]) => !EN_ERROR_MESSAGES[c]).map(([c, f]) => `${c} (${f})`);
    expect(missing).toEqual([]);
  });

  it('English mode swaps the server (Turkish) message; Turkish mode keeps it', () => {
    setLang('en');
    expect(localizedApiMessage('DEVICE_KEY_UNKNOWN', 'Bu cihaz kayıtlı değil')).toBe(EN_ERROR_MESSAGES.DEVICE_KEY_UNKNOWN);
    setLang('tr');
    expect(localizedApiMessage('DEVICE_KEY_UNKNOWN', 'Bu cihaz kayıtlı değil')).toBe('Bu cihaz kayıtlı değil');
  });
});
