import { describe, expect, it } from 'vitest';
import { tr } from '../tr';
import { en } from '../en';
import { v5tr, v5en } from '../v05a';
import { v6tr, v6en } from '../v06ui';
import { pvTr, pvEn } from '../v06privacy';
import { impTr, impEn } from '../v06import';
import { mgTr, mgEn } from '../v06merge';
import { defineDict, getLang, resolveLang, setLang } from '../lang';

/** Flattens a dictionary into `path → kind` (string / function / array / object) so key sets and value kinds can be compared. */
function shape(o: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) shape(v, p, out);
      else out[p] = Array.isArray(v) ? `array${v.length}` : typeof v;
    }
  }
  return out;
}

describe.each([
  ['shared dictionary', tr, en],
  ['v05a dictionary', v5tr, v5en],
  ['v06ui dictionary', v6tr, v6en],
  ['v06privacy dictionary', pvTr, pvEn],
  ['v06import dictionary', impTr, impEn],
  ['v06merge dictionary', mgTr, mgEn],
])('%s: tr and en match', (_n, a, b) => {
  it('has identical key sets and value kinds', () => {
    const sa = shape(a);
    const sb = shape(b);
    expect(Object.keys(sb).sort()).toEqual(Object.keys(sa).sort());
    expect(sb).toEqual(sa);
  });
  it('has no empty English strings', () => {
    const empty = Object.entries(shape(b)).filter(([p, k]) => k === 'string' && p.split('.').reduce<any>((x, s) => x[s], b) === '' && p.split('.').reduce<any>((x, s) => x[s], a) !== '');
    expect(empty).toEqual([]);
  });
});

describe('resolveLang', () => {
  it('public pages: ?lang= first, then browser language', () => {
    expect(resolveLang('/q/abc', '?lang=en', 'tr', 'tr')).toBe('en');
    expect(resolveLang('/q/abc', '?lang=tr', 'en', 'en')).toBe('tr');
    expect(resolveLang('/s/rfq/x', '', 'tr', 'en')).toBe('en');
    expect(resolveLang('/r/x', '?lang=xx', null, 'tr')).toBe('tr');
  });
  it('staff pages: stored choice, default tr (browser language ignored)', () => {
    expect(resolveLang('/', '', 'en', 'tr')).toBe('en');
    expect(resolveLang('/projeler', '', null, 'en')).toBe('tr');
    expect(resolveLang('/', '?lang=en', null, 'tr')).toBe('tr');
  });
});

describe('defineDict', () => {
  it('follows the active language', () => {
    const d = defineDict({ a: 'merhaba', f: (n: number) => `${n} kişi`, o: { x: 'x-tr' } }, { a: 'hello', f: (n: number) => `${n} people`, o: { x: 'x-en' } });
    setLang('tr', false);
    expect(d.a).toBe('merhaba');
    expect(d.f(2)).toBe('2 kişi');
    expect(d.o.x).toBe('x-tr');
    setLang('en', false);
    expect(getLang()).toBe('en');
    expect(d.a).toBe('hello');
    expect(d.f(2)).toBe('2 people');
    expect(d.o.x).toBe('x-en');
    setLang('tr', false);
  });
});

describe('L and API error codes', () => {
  it('L picks the active language at call time', async () => {
    const { L } = await import('../lang');
    setLang('tr', false);
    expect(L('Kaydet', 'Save')).toBe('Kaydet');
    setLang('en', false);
    expect(L('Kaydet', 'Save')).toBe('Save');
    setLang('tr', false);
  });
  it('maps known API error codes to English only when the UI is English', async () => {
    const { localizedApiMessage } = await import('../errors');
    setLang('tr', false);
    expect(localizedApiMessage('DOCUMENT_STALE', 'Belge eski')).toBe('Belge eski');
    setLang('en', false);
    expect(localizedApiMessage('DOCUMENT_STALE', 'Belge eski')).toMatch(/regenerate/);
    expect(localizedApiMessage('SOMETHING_NEW', 'Sunucu mesajı')).toBe('Sunucu mesajı');
    setLang('tr', false);
  });
});
