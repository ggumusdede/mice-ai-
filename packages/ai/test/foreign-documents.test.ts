// v0.5-C §20.11 yurt dışı Faz 1 — yabancı tedarikçi teklif / fatura okuma (mock heuristics, no live API calls).
import { describe, expect, it } from 'vitest';
import { findDates, findMoney, fold, parseNumber, splitLines } from '../src/text.js';
import { heuristicParseInvoice, heuristicParseOffer } from '../src/heuristics.js';
import { SYSTEM_PARSE_INVOICE, SYSTEM_PARSE_OFFER } from '../src/prompts.js';

describe('foreign number / date / VAT formats', () => {
  it('numbers: 1.234,56 · 1,234.56 · 1 234,56 · 1\'234.50 · Arabic-Indic digits', () => {
    expect(parseNumber('1.234,56')).toBe(1234.56);
    expect(parseNumber('1,234.56')).toBe(1234.56);
    expect(parseNumber('1 234,56')).toBe(1234.56);
    expect(parseNumber("1'234.50")).toBe(1234.5);
    expect(parseNumber('١٬٢٣٤٫٥٦')).toBe(1234.56);
    expect(findMoney('Hébergement: 9 500,00 EUR')[0]).toMatchObject({ amount: 9500, currency: 'EUR' });
    expect(findMoney('Total: 1 234,56 euros')[0]).toMatchObject({ amount: 1234.56, currency: 'EUR' });
    expect(findMoney('Room: ١٢٠ USD')[0]).toMatchObject({ amount: 120, currency: 'USD' });
    // a plain space without decimals is NOT a thousands separator ("Tag 1 150 EUR" is 150)
    expect(findMoney('Tag 1 150 EUR')[0].amount).toBe(150);
  });

  it('dates: DE / ES / FR month names, "15 de marzo de 2027", Arabic-Indic digits, unambiguous US order', () => {
    expect(findDates('Optionsdatum: 15. März 2027', '2026-11-20')[0].start).toBe('2027-03-15');
    expect(findDates('Fecha de vencimiento: 14 de junio de 2027', '2026-11-20')[0].start).toBe('2027-06-14');
    expect(findDates('Échéance : 2 juillet 2027', '2026-11-20')[0].start).toBe('2027-07-02');
    expect(findDates('تاريخ الفاتورة: ٢٠/٠٣/٢٠٢٧', '2026-11-20')[0].start).toBe('2027-03-20');
    expect(findDates('Due: 03/25/2027', '2026-11-20')[0].start).toBe('2027-03-25');
    expect(findDates('Fecha: 05/03/2027', '2026-11-20')[0].start).toBe('2027-03-05'); // day first when ambiguous
    expect(fold('Fällig')).toBe('fallig');
    expect(splitLines('Doppelzimmer inkl. Frühstück: 189 EUR')).toHaveLength(1);
  });

  it('German offer: inkl. MwSt, DZ / EZ, Nächte, pro Person, Anzahlung %, Optionsdatum', () => {
    const o = heuristicParseOffer([
      'Lieferant: Spreeufer Tagungshotel GmbH',
      'Doppelzimmer (DZ) inkl. Frühstück: 189,00 EUR x 20 Zimmer x 2 Nächte',
      'Kaffeepause pro Person: 14,50 EUR x 40 Personen x 2 Tage',
      'Alle Preise inkl. MwSt.', 'Optionsdatum: 15. Januar 2027', 'Anzahlung 30 % bei Vertragsabschluss.',
    ].join('\n'), '2026-11-20');
    expect(o.supplierName).toBe('Spreeufer Tagungshotel GmbH');
    expect(o.lines[0]).toMatchObject({ kind: 'accommodation', unitPrice: 189, quantity: 20, nights: 2, roomType: 'DBL', board: 'BB', vatIncluded: true });
    expect(o.lines[1]).toMatchObject({ kind: 'fnb', unitPrice: 14.5, quantity: 80, unit: 'kişi' });
    expect(o).toMatchObject({ optionUntil: '2027-01-15', prepaymentRate: 0.3, currency: 'EUR' });
  });

  it('Spanish offer: + IVA (VAT excluded), habitaciones / noches, anticipo', () => {
    const o = heuristicParseOffer('Proveedor: Hotel Mirador S.L.\nHabitación doble: 145,00 EUR x 30 habitaciones x 3 noches\nPrecios + IVA.\nAnticipo del 40 %.', '2026-11-20');
    expect(o.lines[0]).toMatchObject({ kind: 'accommodation', unitPrice: 145, quantity: 30, nights: 3, vatIncluded: false });
    expect(o.prepaymentRate).toBe(0.4);
  });

  it('invoices: Rechnung (two MwSt rates summed), Factura (IVA), Facture (TVA, 1 234,56), bilingual Gulf tax invoice', () => {
    const de = heuristicParseInvoice('Rechnung Nr.: RE-2027-1\nRechnungsdatum: 18.03.2027\nFällig am: 17. April 2027\nNettobetrag: 1.000,00 EUR\nMwSt 7 %: 35,00 EUR\nMwSt 19 %: 95,00 EUR\nGesamtbetrag: 1.130,00 EUR', '2026-11-20');
    expect(de).toMatchObject({ invoiceNo: 'RE-2027-1', issueDate: '2027-03-18', dueDate: '2027-04-17', netAmount: 1000, vatAmount: 130, totalAmount: 1130, currency: 'EUR' });
    const fr = heuristicParseInvoice('Facture n° FA-9\nDate de facture: 02/06/2027\nTotal HT: 12 700,00 EUR\nTVA: 1 590,00 EUR\nTotal TTC: 14 290,00 EUR', '2026-11-20');
    expect(fr).toMatchObject({ invoiceNo: 'FA-9', netAmount: 12700, vatAmount: 1590, totalAmount: 14290 });
    const ar = heuristicParseInvoice('Tax Invoice No. / رقم الفاتورة: DPH-1\nSubtotal / المجموع الفرعي: 1,000.00 USD\nVAT 5% / ضريبة القيمة المضافة: 50.00 USD\nTotal Amount Due / الإجمالي: 1,050.00 USD', '2026-11-20');
    expect(ar).toMatchObject({ invoiceNo: 'DPH-1', netAmount: 1000, vatAmount: 50, totalAmount: 1050, currency: 'USD' });
    expect(ar.fieldConfidence.totalAmount).toBeGreaterThanOrEqual(0.9); // net + VAT = total
  });

  it('Claude prompts tell the model how to read foreign offers / invoices (no live call)', () => {
    expect(SYSTEM_PARSE_OFFER).toMatch(/MwSt/);
    expect(SYSTEM_PARSE_OFFER).toMatch(/1 234,56/);
    expect(SYSTEM_PARSE_INVOICE).toMatch(/Rechnungsnummer/);
    expect(SYSTEM_PARSE_INVOICE).toMatch(/never apply Turkish KDV/);
  });
});
