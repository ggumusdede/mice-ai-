// Liveness / readiness.
//   GET /api/health — liveness (always 200 while the process serves): { ok, status, db, uptimeS }
//   GET /api/ready  — readiness: 200 only when the DB answers, every shipped migration is applied and the process is not
//                     shutting down; else 503 (load balancer / compose healthcheck stop routing traffic). Also reports
//                     `worker` (heartbeat; informational — does not change readiness).
//   GET /api/health/worker — 200 / 503 by the worker heartbeat (external uptime monitor).
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import type { WorkerHeartbeat } from '@mice/shared';
import { getPool } from '../db/pool.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
let shuttingDown = false;
export function markShuttingDown(): void {
  shuttingDown = true;
}

async function dbStatus(): Promise<'up' | 'down'> {
  try {
    await Promise.race([
      getPool().query('SELECT 1'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2000).unref()),
    ]);
    return 'up';
  } catch {
    return 'down';
  }
}

async function pendingMigrations(): Promise<string[] | null> {
  try {
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql'));
    const applied = new Set((await getPool().query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    return files.filter((f) => !applied.has(f)).sort();
  } catch {
    return null; // schema_migrations not readable (older DB without the 006 grant) → unknown
  }
}

/** Worker heartbeat (pilot): newest per-tenant pass (worker_last_run(), SECURITY DEFINER). Stale after WORKER_STALE_SECONDS
 *  (default: 3 × WORKER_INTERVAL_MS, at least 15 min). Never makes the API unready — the worker is a separate service. */
export async function workerHeartbeat(now: Date, intervalMs: number, env: Record<string, string | undefined> = process.env): Promise<WorkerHeartbeat> {
  const staleS = Number(env.WORKER_STALE_SECONDS) > 0 ? Number(env.WORKER_STALE_SECONDS) : Math.max(900, Math.round((3 * intervalMs) / 1000));
  try {
    const row = (await getPool().query<{ last_run_at: Date | null; instance: string | null }>('SELECT last_run_at, instance FROM worker_last_run()')).rows[0];
    if (!row?.last_run_at) return { lastRunAt: null, ageSeconds: null, stale: true, instance: null };
    const age = Math.max(0, Math.round((now.getTime() - new Date(row.last_run_at).getTime()) / 1000));
    return { lastRunAt: new Date(row.last_run_at).toISOString(), ageSeconds: age, stale: age > staleS, instance: row.instance };
  } catch {
    return { lastRunAt: null, ageSeconds: null, stale: true, instance: null };
  }
}

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  const quiet = { logLevel: 'warn' as const };
  app.get('/api/health', quiet, async () => {
    const db = await dbStatus();
    return { ok: true, status: shuttingDown ? 'shutting_down' : 'ok', db, uptimeS: Math.round(process.uptime()) };
  });
  app.get('/api/ready', quiet, async (_req, reply) => {
    const db = await dbStatus();
    const pending = db === 'up' ? await pendingMigrations() : null;
    const ready = !shuttingDown && db === 'up' && (pending === null || pending.length === 0);
    reply.status(ready ? 200 : 503);
    const worker = db === 'up' ? await workerHeartbeat(new Date(), app.deps.config.workerIntervalMs) : null;
    return { ready, db, pendingMigrations: pending ?? 'unknown', shuttingDown, worker };
  });
  // external uptime monitor for the background worker: 503 when no tenant pass finished recently
  app.get('/api/health/worker', quiet, async (_req, reply) => {
    const w = await workerHeartbeat(new Date(), app.deps.config.workerIntervalMs);
    reply.status(w.stale ? 503 : 200);
    return w;
  });
}
