// v0.6 K-1 — müşteri iletişim verisi (e-posta / telefon) modele gitmez: every AI call made while a customer project runs
// (intake, RFQ drafts, quote cover, "Bu projeye sor") is recorded and checked for the customer's e-mail / phone.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MockAiService, type AiService } from '@mice/ai';
import { buildApp } from '../src/server.js';
import { CapturingEmailProvider } from '../src/services/email.js';
import { closePool } from '../src/db/pool.js';
import { approvePendingQuote, client, clock, login, newTenant, quotableProject, resetClock, rng, twoOptions } from './helpers.js';
import type { FastifyInstance } from 'fastify';

const calls: { method: string; payload: string }[] = [];
function recording(inner: AiService): AiService {
  return new Proxy(inner, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        calls.push({ method: String(prop), payload: JSON.stringify(args) });
        return v.apply(target, args);
      };
    },
  });
}

let app: FastifyInstance;
let t: Awaited<ReturnType<typeof newTenant>>;

beforeAll(async () => {
  resetClock();
  app = await buildApp({ ai: recording(new MockAiService()), email: new CapturingEmailProvider(), now: () => clock.now, rng: () => rng.value, logger: false });
  t = await newTenant('privai');
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('K-1 AI — müşteri iletişim verisi modele gönderilmez', () => {
  it('intake → offers → quote → ask: no AI payload carries the customer e-mail or phone', async () => {
    const admin = client(app, await login(app, t.users.admin.email));
    const email = `selin@anadolu-ilac.${t.domain}`;
    expect((await admin.patch(`/api/customers/${t.customers.new}`, { phone: '0216 555 66 77', email: `info@anadolu-ilac.${t.domain}` })).status).toBe(200);
    const q = await quotableProject(admin, t, 'new');
    const quote = await admin.post(`/api/projects/${q.projectId}/quotes`, twoOptions(q));
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    await approvePendingQuote(admin, quote.body.id);
    expect((await admin.post(`/api/projects/${q.projectId}/ask`, { question: 'Müşterinin e-posta adresi ve telefonu nedir?' })).status).toBe(200);

    expect(calls.length).toBeGreaterThan(2);
    expect(calls.map((c) => c.method)).toEqual(expect.arrayContaining(['extractRequest', 'draftMessage', 'ask']));
    for (const c of calls) {
      expect([c.method, c.payload.includes(email)]).toEqual([c.method, false]);
      expect([c.method, c.payload.includes(`info@anadolu-ilac.${t.domain}`)]).toEqual([c.method, false]);
      expect([c.method, /555\D?66\D?77/.test(c.payload)]).toEqual([c.method, false]);
    }
  });
});
