// Route registration index — EXTENSION POINT for phase B: add operations/finance/closing/reports/admin route modules here.
import type { FastifyInstance } from 'fastify';
import { authRoutes } from './auth.js';
import { coreRoutes } from './core.js';
import { referenceRoutes } from './reference.js';
import { publicRoutes } from './public.js';
import { operationsRoutes } from './operations.js';
import { adminRoutes } from './admin.js';
import { publicPhaseBRoutes } from './public-b.js';
import { healthRoutes } from './health.js';
import { pushRoutes } from './push.js';
import { inboundRoutes, inboundStaffRoutes } from './inbound.js';
import { importRoutes } from './import.js';
import { privacyRoutes } from './privacy.js';
import { mergeRoutes } from './merge.js';
import { integrationRoutes } from './integrations.js';
import { teamRoutes } from './team.js';
import { procurementRoutes } from './procurement.js';
import { v05bRoutes } from './v05b.js';
import { registerAccountantGuard } from '../services/accountant.js';
import { v05RulesARoutes } from './v05-rules-a.js';
import { v05cRoutes } from './v05c.js';
import { pilotPublicRoutes } from './pilot.js';

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  // v0.5 §20.13: read-only accountant — allowlist + audit of every request (root hook, before any route)
  registerAccountantGuard(app);
  // GET /api/health (liveness + db status), GET /api/ready (readiness)
  await app.register(healthRoutes);
  // Web Push subscriptions (§15)
  await app.register(pushRoutes);
  await app.register(authRoutes);
  await app.register(coreRoutes);
  await app.register(referenceRoutes);
  // encapsulated: rate limiting applies to /api/public/* only
  await app.register(publicRoutes);
  // phase B: steps 6–8, reports, admin; public rooming / consent / extras / survey (own rate-limited scope)
  await app.register(operationsRoutes);
  await app.register(adminRoutes);
  await app.register(publicPhaseBRoutes);
  // inbound e-mail / WhatsApp webhooks (signature-authenticated, raw body, own rate limit) + staff inbox views
  await app.register(inboundRoutes);
  await app.register(inboundStaffRoutes);
  // outbound integrations: per-user mailbox OAuth, §15 notification acknowledge / fallback phone
  await app.register(integrationRoutes);
  // §8 initial historical data import (admin only)
  await app.register(importRoutes);
  // v0.6 K-1 contact data privacy: masked contact list, "Göster", list exports (admin / bulk grant)
  await app.register(privacyRoutes);
  // v0.6 kayıt birleştirme: "Olası mükerrerler", birleştir / geri al (admin only)
  await app.register(mergeRoutes);
  // v0.5-A ekip, iletişim ve kontrol (hızlı onay, nöbet, ekipler, devir-teslim, saha paketi, istisnalar)
  await app.register(teamRoutes);
  // v0.5-A para ve tedarik çekirdeği: settings (base currency), contract rates, allotments, supplier options
  await app.register(procurementRoutes);
  // PRD v0.5 §20 kurallar A: split quote merge, penalty schedules, supplier volume, customer documents
  await app.register(v05RulesARoutes);
  // PRD v0.5 kurallar B: prim paneli, etkinlik sonrası, program, kapsam (tatiller / yurt dışı / IATA), SSO
  await app.register(v05bRoutes);
  // PRD v0.5 kalan kod işleri: yabancı banka bilgisi, etkinlik yerel saati, haftalık kapora önce istisnaları
  await app.register(v05cRoutes);
  // pilot: staff invite / first-admin setup link acceptance, KVKK aydınlatma metni link for public pages (own rate limit)
  await app.register(pilotPublicRoutes);
}
