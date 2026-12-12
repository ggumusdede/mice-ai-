// Web Push subscription endpoints (§15). Records are never deleted: unsubscribe marks the row inactive.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { loadDeliveryConfig } from '../delivery-config.js';
import { subscribePush, unsubscribePush } from '../services/push.js';
import { registerNativePush, unregisterNativePush } from '../services/push-native.js';
import { asUser, parse, requireAuth } from './_helpers.js';

const auth = { preHandler: requireAuth };
const b64url = z.string().min(8).max(512).regex(/^[A-Za-z0-9_-]+=*$/);
const subscribeBody = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(2048),
    keys: z.object({ p256dh: b64url, auth: b64url }),
  }),
  userAgent: z.string().max(300).nullish(),
});
const unsubscribeBody = z.object({ endpoint: z.string().url().max(2048) });
const nativeRegisterBody = z.object({
  platform: z.enum(['ios', 'android']),
  token: z.string().min(20).max(4096),
  appId: z.string().max(200).regex(/^[A-Za-z0-9_.-]+$/).optional(),
  deviceLabel: z.string().max(200).optional(),
});

export async function pushRoutes(app: FastifyInstance): Promise<void> {
  const cfg = loadDeliveryConfig();
  app.get('/api/push/vapid-public-key', auth, async () => ({ enabled: !!cfg.push.vapid, publicKey: cfg.push.vapid?.publicKey ?? null }));
  app.post('/api/push/subscribe', auth, async (req) => {
    const b = parse(subscribeBody, req.body);
    return asUser(req, (ctx) => subscribePush(ctx, { ...b.subscription, userAgent: b.userAgent ?? (req.headers['user-agent'] as string | undefined) ?? null }, cfg.push.allowedHosts));
  });
  app.post('/api/push/unsubscribe', auth, async (req) => {
    const b = parse(unsubscribeBody, req.body);
    return asUser(req, (ctx) => unsubscribePush(ctx, b.endpoint));
  });
  // M-1 store app: APNs / FCM device tokens (stored next to Web Push subscriptions; nothing is deleted)
  app.get('/api/push/native/status', auth, async () => ({ ios: !!cfg.push.native.apns, android: !!cfg.push.native.fcm }));
  app.post('/api/push/native/register', auth, async (req) => {
    const b = parse(nativeRegisterBody, req.body);
    return asUser(req, (ctx) => registerNativePush(ctx, { ...b, userAgent: (req.headers['user-agent'] as string | undefined) ?? null }));
  });
  app.post('/api/push/native/unregister', auth, async (req) => {
    const b = parse(z.object({ token: z.string().min(20).max(4096) }), req.body);
    return asUser(req, (ctx) => unregisterNativePush(ctx, b.token));
  });
}
