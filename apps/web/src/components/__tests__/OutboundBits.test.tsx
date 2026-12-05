// v0.5-C: draft foreign-tax rule note ("kural doğrulanmadı", never a block) and the one money style app-wide.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_RULES } from '@mice/shared';
import { TaxRuleNote, tzLabel } from '../EventScopeCards';
import { money, moneyDetail, eur, eurDetail, setDisplayBase } from '../../lib/format';

describe('outbound UI bits', () => {
  it('unverified tax rule shows "Kural doğrulanmadı" and says it never blocks; a verified one does not', () => {
    const rule = DEFAULT_RULES.foreignServiceTaxRules[0];
    const html = renderToStaticMarkup(<TaxRuleNote supplierName="Spreeufer GmbH" rule={rule} />);
    expect(html).toContain('Kural doğrulanmadı');
    expect(html).toContain('engellenmez');
    expect(html).toContain('Spreeufer GmbH');
    expect(renderToStaticMarkup(<TaxRuleNote rule={{ ...rule, verified: true }} />)).not.toContain('Kural doğrulanmadı');
    expect(tzLabel('America/New_York')).toBe('New York (America/New_York)');
  });
  it('summary amounts are whole, line items / finance tables always 2 decimals — the same in every currency', () => {
    setDisplayBase('EUR');
    expect(eur(3600)).toBe(money(3600, 'EUR'));
    expect(eur(3600)).not.toMatch(/,00/);
    expect(eur(16230)).not.toMatch(/,\d\d$/);
    expect(eurDetail(3600)).toMatch(/3\.600,00/);
    expect(moneyDetail(16230, 'TRY')).toMatch(/16\.230,00/);
    expect(money(1234.56, 'USD')).toMatch(/1\.235$/);
  });
});
