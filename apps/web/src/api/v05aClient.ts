// PRD v0.5 §20 "kurallar A" — typed client for the additive contract in @mice/shared (v05a.ts): split-quote merge, penalty
// schedules, supplier yearly volume, customer documents.
import type { CustomerDocument, List, PenaltyEstimate, PenaltySchedule, Quote, SupplierOffer, SupplierVolume } from '@mice/shared';
import { request } from './client';

const enc = encodeURIComponent;
const items = async <T>(p: Promise<List<T>>) => (await p).items;

export const v05aApi = {
  mergeCurrency: (quoteId: string, b: { currency: string; applyFxBufferSuggestion?: boolean; markupReason?: string }) =>
    request<Quote>('POST', `/quotes/${enc(quoteId)}/merge-currency`, b),
  extractPenalty: (offerId: string) => request<SupplierOffer>('POST', `/offers/${enc(offerId)}/penalty-schedule/extract`, {}),
  verifyPenalty: (offerId: string, schedule: PenaltySchedule) => request<SupplierOffer>('PUT', `/offers/${enc(offerId)}/penalty-schedule`, { schedule }),
  penaltyEstimate: (projectId: string, b: { type: 'cancellation' | 'pax_drop'; cancelDate?: string; oldPax?: number; newPax?: number; createCard?: boolean }) =>
    request<PenaltyEstimate & { decisionId?: string }>('POST', `/projects/${enc(projectId)}/penalty-estimate`, b),
  supplierVolume: (supplierId: string, year?: number) => request<SupplierVolume>('GET', `/suppliers/${enc(supplierId)}/volume${year ? `?year=${year}` : ''}`),
  setVolumeTarget: (supplierId: string, b: { year: number; targetRoomNights?: number | null; targetTurnover?: number | null }) =>
    request<SupplierVolume>('PUT', `/suppliers/${enc(supplierId)}/volume-target`, b),
  customerDocuments: (customerId: string) => items(request<List<CustomerDocument>>('GET', `/customers/${enc(customerId)}/documents`)),
  addCustomerDocument: (customerId: string, b: { title: string; kind?: CustomerDocument['kind']; validUntil?: string | null }) =>
    request<CustomerDocument>('POST', `/customers/${enc(customerId)}/documents`, b),
  archiveCustomerDocument: (id: string) => request<{ ok: true }>('POST', `/customer-documents/${enc(id)}/archive`, {}),
};
