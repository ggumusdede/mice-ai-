// v0.6 L-1: language of customer-facing documents (quote PDF). 'tr' is the default; every string of the English variant lives
// here so the generator code stays language-neutral. The internal P&L PDF stays Turkish (internal document).
import { DEFAULT_RULES } from '@mice/shared';

export type DocLang = 'tr' | 'en';

/** project.document_language wins; otherwise the customer's preferred language; only 'en' switches — everything else is Turkish. */
export function docLang(projectLang: string | null | undefined, customerLang: string | null | undefined): DocLang {
  const l = projectLang ?? customerLang;
  return l === 'en' ? 'en' : 'tr';
}

export const docLocale = (l: DocLang): string => (l === 'en' ? 'en-GB' : 'tr-TR');

export interface QuoteDocStrings {
  title: (code: string) => string;
  customer: string; date: string; event: string; guests: (pax: string | number) => string; reference: string; optionUntil: string;
  currency: string; version: string; splitCurrency: (cur: string) => string;
  option: (n: number, title: string) => string;
  service: string; quantity: string; unitPrice: string; amount: string; nights: (n: number) => string;
  subtotal: string; vat: (rate: string) => string; accTax: (rate: string) => string; grandTotal: string;
  partSubtotal: (c: string) => string; partVat: (c: string) => string; partAccTax: (c: string, rate: string) => string; partTotal: (c: string) => string;
  terms: string; paymentClause: string; cancellationClause: string;
  fxClause: (text: string, source: string, date: string, validUntil: string) => string;
  fxFixedUntil: (cur: string, until: string) => string;
  fxRate: (cur: string, base: string, fx: number, source: string, date: string, buffer: string | null) => string;
  fxClauseDefault: string;
  footer: (code: string, until: string) => string;
  fileName: (code: string, version: number) => string;
}

export const QUOTE_DOC: Record<DocLang, QuoteDocStrings> = {
  tr: {
    title: (c) => `Teklif — ${c}`,
    customer: 'Müşteri', date: 'Tarih', event: 'Etkinlik', guests: (n) => `${n} kişi`, reference: 'Referans', optionUntil: 'Opsiyon',
    currency: 'Para birimi', version: 'Teklif sürümü',
    splitCurrency: (c) => `${c} (her seçenek kendi para biriminde; bölünmüş seçenekte her kalem kendi para biriminde)`,
    option: (n, t) => `Seçenek ${n}: ${t}`,
    service: 'Hizmet', quantity: 'Miktar', unitPrice: 'Birim fiyat', amount: 'Tutar', nights: (n) => `${n} gece`,
    subtotal: 'Ara toplam (KDV hariç)', vat: (r) => `KDV ${r}`, accTax: (r) => `Konaklama vergisi ${r}`, grandTotal: 'Genel toplam',
    partSubtotal: (c) => `${c} ara toplam (KDV hariç)`, partVat: (c) => `${c} KDV`, partAccTax: (c, r) => `${c} konaklama vergisi ${r}`, partTotal: (c) => `${c} genel toplam`,
    terms: 'Koşullar',
    paymentClause: 'Ödeme: konfirmasyonla birlikte sözleşmede belirtilen takvime göre.',
    cancellationClause: 'İptal: tedarikçi iptal koşulları geçerlidir; detaylar sözleşmede.',
    fxClause: (t, s, d, v) => `${t} Kur esası: ${s} ${d}; geçerlilik: ${v}.`,
    fxFixedUntil: (c, u) => `${c} (fiyatlar ${u} tarihine kadar sabit)`,
    fxRate: (c, b, fx, s, d, buf) => `${c} (1 ${b} = ${fx} ${c}, ${s} ${d}${buf ? `, kur payı ${buf} dahil` : ''})`,
    fxClauseDefault: DEFAULT_RULES.quoteFxClauseText,
    footer: (c, u) => `Proje referansı ${c} — satın alma siparişinizde (PO) lütfen bu referansı belirtin. Fiyatlar ${u} tarihine kadar opsiyonludur. * Acenta hizmeti.`,
    fileName: (c, v) => `${c}-teklif-v${v}.pdf`,
  },
  en: {
    title: (c) => `Quote — ${c}`,
    customer: 'Customer', date: 'Date', event: 'Event', guests: (n) => `${n} guests`, reference: 'Reference', optionUntil: 'Option valid until',
    currency: 'Currency', version: 'Quote version',
    splitCurrency: (c) => `${c} (each option in its own currency; in a split option each line is in its own currency)`,
    option: (n, t) => `Option ${n}: ${t}`,
    service: 'Service', quantity: 'Quantity', unitPrice: 'Unit price', amount: 'Amount', nights: (n) => `${n} ${n === 1 ? 'night' : 'nights'}`,
    subtotal: 'Subtotal (excl. VAT)', vat: (r) => `VAT ${r}`, accTax: (r) => `Accommodation tax ${r}`, grandTotal: 'Grand total',
    partSubtotal: (c) => `${c} subtotal (excl. VAT)`, partVat: (c) => `${c} VAT`, partAccTax: (c, r) => `${c} accommodation tax ${r}`, partTotal: (c) => `${c} grand total`,
    terms: 'Terms and conditions',
    paymentClause: 'Payment: according to the schedule stated in the contract, starting at confirmation.',
    cancellationClause: 'Cancellation: the supplier cancellation terms apply; details are in the contract.',
    fxClause: (t, s, d, v) => `${t} Rate basis: ${s} ${d}; valid until: ${v}.`,
    fxFixedUntil: (c, u) => `${c} (prices fixed until ${u})`,
    fxRate: (c, b, fx, s, d, buf) => `${c} (1 ${b} = ${fx} ${c}, ${s} ${d}${buf ? `, includes ${buf} FX buffer` : ''})`,
    fxClauseDefault: 'Prices are calculated at the exchange rate on the quote date and are fixed until the date stated in the FX policy.',
    footer: (c, u) => `Project reference ${c} — please quote this reference on your purchase order (PO). Prices are held as an option until ${u}. * Agency service.`,
    fileName: (c, v) => `${c}-quote-v${v}.pdf`,
  },
};
