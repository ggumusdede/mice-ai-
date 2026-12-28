// scripts/backup-docker.sh — pure parts (no Docker): retention selection (daily N days + first backup of each month for M
// months) and the dry-run command plan.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/backup-docker.sh');
const run = (args: string[], env: Record<string, string>) =>
  execFileSync('bash', [SCRIPT, ...args], { env: { PATH: process.env.PATH ?? '', COMPOSE_DIR: '/nonexistent', ...env }, encoding: 'utf8' });

describe('backup-docker.sh retention', () => {
  it('keeps every backup < 35 days and the first backup of each of the last 12 months; deletes the rest', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mice-bk-'));
    const names: string[] = [];
    // one backup per day at 02:15 UTC from 2025-10-01 to 2026-12-06 (+ a .sha256 and an unrelated file)
    for (let d = new Date('2025-10-01T02:15:00Z'); d <= new Date('2026-12-06T02:15:00Z'); d = new Date(d.getTime() + 86_400_000)) {
      const stamp = d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
      names.push(`mice-${stamp}.dump.gz${d.getUTCMonth() % 2 ? '.gpg' : ''}`);
    }
    for (const n of names) {
      writeFileSync(path.join(dir, n), '');
      writeFileSync(path.join(dir, `${n}.sha256`), '');
    }
    writeFileSync(path.join(dir, 'notes.txt'), '');
    const expired = run(['--list-expired', dir], { BACKUP_NOW: '2026-12-06T03:00:00Z', BACKUP_DAILY_DAYS: '35', BACKUP_MONTHLY_MONTHS: '12' })
      .split('\n').filter(Boolean);
    const kept = names.filter((n) => !expired.includes(n));
    expect(expired.every((n) => names.includes(n))).toBe(true); // never a checksum / unrelated file
    // daily window: 2026-11-01 … 2026-12-06 (age < 35 days)
    const daily = kept.filter((n) => n >= 'mice-20261101');
    expect(daily[0]).toMatch(/^mice-20261101T/);
    expect(daily).toHaveLength(36);
    // monthly: first of each month 2026-01 … 2026-10 (+ 2026-11 / 2026-12 inside the daily window); 2025-12 is 12 months back → gone
    const monthly = kept.filter((n) => n < 'mice-20261101');
    expect(monthly.map((n) => n.slice(5, 13))).toEqual(['20260101', '20260201', '20260301', '20260401', '20260501', '20260601', '20260701', '20260801', '20260901', '20261001']);
    expect(expired).toContain(names.find((n) => n.startsWith('mice-20251201'))!);
    expect(expired).toContain(names.find((n) => n.startsWith('mice-20261002'))!);
  });

  it('dry run prints the docker compose exec plan (no host pg_dump, no published DB port)', () => {
    const out = run(['--dry-run'], { BACKUP_DIR: '/var/backups/mice', BACKUP_NOW: '2027-01-01T02:15:00Z', BACKUP_GPG_RECIPIENT: 'yedek@x', BACKUP_OFFSITE_CMD: 'rclone copy x y' });
    expect(out).toContain('docker compose exec -T db pg_dump -U postgres -d mice --format=custom');
    expect(out).toContain('/var/backups/mice/mice-20270101T021500Z.dump.gz');
    expect(out).toContain('gpg --encrypt --recipient yedek@x');
    expect(out).toContain('daily 35 days + monthly 12 months');
    expect(out).toContain('off-site: rclone copy x y');
  });
});
