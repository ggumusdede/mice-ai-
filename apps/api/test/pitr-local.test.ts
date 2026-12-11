// WAL archive / point-in-time recovery round trip without Docker (scripts/test/pitr-local.sh): throwaway PostgreSQL 16
// clusters on ports 5544/5545, the real pgBackRest, the real db-image entrypoint + config generator and the real ops scripts
// (pitr-backup / pitr-restore / backup-docker / backup-verify / health-check) behind a `docker compose` emulator.
// Skipped when pgbackrest or the PostgreSQL 16 server binaries are not installed (e.g. CI without `apt install pgbackrest`).
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/test/pitr-local.sh');
const hasTool = (() => {
  try {
    execFileSync('pgbackrest', ['version'], { stdio: 'ignore' });
    return existsSync('/usr/lib/postgresql/16/bin/initdb');
  } catch {
    return false;
  }
})();

describe('PITR local round trip (pgBackRest)', () => {
  it.skipIf(!hasTool)('archives WAL, restores to a timestamp and to latest next to the live cluster, verifies, alerts on archive failure', () => {
    const r = spawnSync('bash', [SCRIPT], { encoding: 'utf8', timeout: 280_000, env: { ...process.env, PITR_TEST_PORT: process.env.PITR_TEST_PORT ?? '5544' } });
    const out = `${r.stdout}\n${r.stderr}`;
    if (r.status !== 0) console.error(out.split('\n').filter((l) => !/archive-(push|get)|pushed WAL|P00 +INFO/.test(l)).slice(-60).join('\n'));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('PITR LOCAL TEST OK');
    for (const step of ['pitr-backup.sh full', 'wal_archive OK → CRIT', 'refusals:', 'restored copy has batch1 only', '--export into a NEW database', 'backup-verify.sh: logical dump restored + PITR latest']) {
      expect(r.stdout).toContain(step);
    }
  }, 300_000);
});
