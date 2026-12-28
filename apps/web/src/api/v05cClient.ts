// PRD v0.5 kalan kod işleri (v0.5-C) — typed client (packages/shared/src/v05c.ts): yabancı tedarikçi banka bilgisi, etkinlik
// yerel saati, haftalık kapora önce istisnaları.
import type { DepositFirstExceptionList, EventTimeInfo, SupplierBanking } from '@mice/shared';
import { request } from './client';

const enc = encodeURIComponent;

export interface BankingInput {
  country?: string; foreignTaxId?: string | null; iban?: string | null; swiftBic?: string | null; accountNumber?: string | null;
  bankName?: string | null; bankAddress?: string | null; beneficiaryName?: string | null;
}

export const v05cApi = {
  banking: (supplierId: string) => request<SupplierBanking>('GET', `/suppliers/${enc(supplierId)}/banking`),
  setBanking: (supplierId: string, b: BankingInput) => request<SupplierBanking>('PUT', `/suppliers/${enc(supplierId)}/banking`, b),
  eventTime: (projectId: string) => request<EventTimeInfo>('GET', `/projects/${enc(projectId)}/event-time`),
  setEventTimezone: (projectId: string, eventTimezone: string | null) =>
    request<{ eventCountry: string; eventTimezone: string; eventTimezoneSource: string; timeDifference: string | null }>('PATCH', `/projects/${enc(projectId)}/scope`, { eventTimezone }),
  depositExceptions: (weekStart?: string) =>
    request<DepositFirstExceptionList>('GET', '/finance/deposit-exceptions', undefined, { query: weekStart ? { weekStart } : undefined }),
};
