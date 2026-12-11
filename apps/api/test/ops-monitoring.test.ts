// Ops scripts without Docker (docs/15 §6.2 / §6.4): health-check.sh alert deduplication + check parsing (stubbed
// `docker compose`), alert-send.sh senders (dry run), the db image entrypoint / pgBackRest config generator, and the
// dry-run plans + refusals of pitr-backup.sh / pitr-restore.sh. The real WAL archive / PITR round trip is
// pitr-local.test.ts (needs pgbackrest + PostgreSQL 16 binaries).
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const S = (name: string) => path.join(ROOT, name);
// COMPOSE_DIR: an empty directory (no .env is read; the scripts cd into it before `docker compose`)
const EMPTY_DIR = mkdtempSync(path.join(tmpdir(), 'mice-compose-dir-'));
const baseEnv = (extra: Record<string, string>) => ({ PATH: process.env.PATH ?? '', HOME: tmpdir(), COMPOSE_DIR: EMPTY_DIR, ...extra });

/** run a bash script; never throws — returns status / stdout / stderr */
function sh(script: string, args: string[], env: Record<string, string>, input?: string) {
  try {
    const stdout = execFileSync('bash', [S(script), ...args], { env: baseEnv(env), encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
    return { status: 0, stdout, stderr: '' };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { status: err.status, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}
function shAsync(script: string, args: string[], env: Record<string, string>): Promise<{ status: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile('bash', [S(script), ...args], { env: baseEnv(env), encoding: 'utf8' }, (err, stdout) => {
      resolve({ status: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout });
    });
  });
}

describe('health-check.sh alert deduplication (state file)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mice-health-'));
  const state = path.join(dir, 'state', 'health.state');
  const log = path.join(dir, 'alerts.log');
  const results = path.join(dir, 'results.tsv');
  const T0 = 1_800_000_000;
  const ALERT_CMD = `printf '%s|%s|%s\\n' "$ALERT_KIND" "$ALERT_LEVEL" "$ALERT_SUBJECT" >> ${log}; cat > ${log}.body`;
  const OK = ['OK\tapi_ready\t/api/ready 200', 'OK\tworker\t/api/health/worker 200', 'OK\tdisk_pgdata\t60% free on the database volume'];
  const run = (lines: string[], at: number, extra: Record<string, string> = {}) => {
    writeFileSync(results, lines.join('\n') + '\n');
    return sh('scripts/health-check.sh', [], { HEALTH_RESULTS_FILE: results, HEALTH_STATE_FILE: state, HEALTH_NOW: String(at), ALERT_CMD, HEALTH_HOST_LABEL: 'pilot', ...extra });
  };
  const alerts = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);

  it('alerts on change, stays quiet while unchanged, reminds daily, reports resolution, retries a failed ALERT_CMD', () => {
    // 1. everything OK, first run: no alert, state initialised, exit 0
    expect(run(OK, T0).status).toBe(0);
    expect(alerts()).toEqual([]);
    expect(readFileSync(state, 'utf8')).toContain('sig=\n');

    // 2. disk drops below the warning threshold → one alert (WARN), exit 1
    const warn = [OK[0], OK[1], 'WARN\tdisk_pgdata\t18% free on the database volume'];
    expect(run(warn, T0 + 300).status).toBe(1);
    expect(alerts()).toEqual(['alert|WARN|[MICE pilot] WARN: disk_pgdata=WARN']);
    expect(readFileSync(`${log}.body`, 'utf8')).toContain('WARN disk_pgdata: 18% free on the database volume');
    expect(readFileSync(`${log}.body`, 'utf8')).toContain('Not sent to customers or suppliers');

    // 3. same failure, different message (17%) five minutes later → no new alert (no spam every 5 minutes)
    run([OK[0], OK[1], 'WARN\tdisk_pgdata\t17% free on the database volume'], T0 + 600);
    expect(alerts()).toHaveLength(1);

    // 4. escalation WARN → CRIT plus a second failing check → alert (set changed), exit 2
    const crit = ['CRIT\tapi_ready\t/api/ready → HTTP 503', OK[1], 'CRIT\tdisk_pgdata\t8% free on the database volume'];
    expect(run(crit, T0 + 900).status).toBe(2);
    expect(alerts()[1]).toBe('alert|CRIT|[MICE pilot] CRIT: api_ready=CRIT disk_pgdata=CRIT');

    // 5. unchanged for 23 h → quiet; after 24 h since the last alert → one reminder; then quiet again
    run(crit, T0 + 900 + 23 * 3600);
    expect(alerts()).toHaveLength(2);
    run(crit, T0 + 900 + 24 * 3600);
    expect(alerts()[2]).toBe('reminder|CRIT|[MICE pilot] CRIT (still failing): api_ready=CRIT disk_pgdata=CRIT');
    run(crit, T0 + 900 + 24 * 3600 + 300);
    expect(alerts()).toHaveLength(3);

    // 6. all OK → "resolved" naming what was failing; then quiet
    expect(run(OK, T0 + 2 * 86400).status).toBe(0);
    expect(alerts()[3]).toBe('resolved|OK|[MICE pilot] OK — resolved: api_ready=CRIT disk_pgdata=CRIT');
    run(OK, T0 + 2 * 86400 + 300);
    expect(alerts()).toHaveLength(4);

    // 7. ALERT_CMD fails → state not advanced → the next run tries again
    const failing = ['CRIT\tworker\t/api/health/worker → HTTP 503'];
    const r = run(failing, T0 + 3 * 86400, { ALERT_CMD: 'exit 3' });
    expect(r.stderr).toContain('ALERT_CMD failed');
    run(failing, T0 + 3 * 86400 + 300);
    expect(alerts()[4]).toBe('alert|CRIT|[MICE pilot] CRIT: worker=CRIT');

    // SKIP lines never alert
    run([...OK, 'SKIP\ttls\tapp.example.com not reachable — expiry not checked'], T0 + 4 * 86400);
    expect(alerts()[5]).toBe('resolved|OK|[MICE pilot] OK — resolved: worker=CRIT');
    run([...OK, 'SKIP\ttls\tunreachable'], T0 + 4 * 86400 + 300);
    expect(alerts()).toHaveLength(6);
  });

  it('--print runs the checks without alerting or touching the state', () => {
    const st = path.join(dir, 'print.state');
    writeFileSync(results, 'CRIT\tworker\tdown\n');
    const r = sh('scripts/health-check.sh', ['--print'], { HEALTH_RESULTS_FILE: results, HEALTH_STATE_FILE: st, ALERT_CMD: `touch ${dir}/should-not-exist` });
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/CRIT +worker +down/);
    expect(existsSync(st)).toBe(false);
    expect(existsSync(path.join(dir, 'should-not-exist'))).toBe(false);
  });
});

describe('health-check.sh real checks (stubbed docker compose + HTTP)', () => {
  let server: Server;
  let base = '';
  const dir = mkdtempSync(path.join(tmpdir(), 'mice-health-checks-'));
  const now = Math.floor(Date.now() / 1000);
  beforeAll(async () => {
    server = createServer((req, res) => {
      res.statusCode = req.url === '/api/ready' ? 200 : 503;
      res.end('{}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // fake `docker compose`: df / psql (pg_stat_archiver) / pgbackrest info answers
    const stub = path.join(dir, 'compose.sh');
    writeFileSync(
      stub,
      `#!/usr/bin/env bash
case "$*" in
  *" df -P "*) printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/sda1 100 93 7 93%% /var/lib/postgresql/data\\n' ;;
  *psql*) echo "on 4 f ${now - 120} 2 1500" ;;
  *"pgbackrest"*info*) echo '[{"backup":[{"timestamp":{"start":${now - 10 * 86400},"stop":${now - 10 * 86400 + 60}}},{"timestamp":{"start":${now - 3 * 86400},"stop":${now - 3 * 86400 + 60}}}],"name":"mice"}]' ;;
  *) exit 1 ;;
esac
`,
    );
    chmodSync(stub, 0o755);
    mkdirSync(path.join(dir, 'backups'));
    const dump = path.join(dir, 'backups', 'mice-20261210T021500Z.dump.gz.gpg');
    writeFileSync(dump, '');
    utimesSync(dump, now - 30 * 3600, now - 30 * 3600);
    writeFileSync(path.join(dir, 'backups', '.verify-last-ok'), '2026-12-07T04:40:00Z logical=checksum-only pitr=restored-latest\n');
  });
  afterAll(() => server.close());

  it('reads HTTP status, container df, pg_stat_archiver / archive_status lag, pgBackRest info, dump age, verify marker', async () => {
    const r = await shAsync('scripts/health-check.sh', ['--print'], {
      COMPOSE: `bash ${path.join(dir, 'compose.sh')}`,
      HEALTH_BASE_URL: base,
      BACKUP_DIR: path.join(dir, 'backups'),
      HEALTH_DISK_PATHS: dir,
      HEALTH_SKIP: 'tls',
      HEALTH_DISK_CRIT_PCT: '5',
    });
    const out = r.stdout;
    expect(out).toMatch(/OK +api_ready +\/api\/ready 200/);
    expect(out).toMatch(/CRIT +worker +\/api\/health\/worker → HTTP 503/);
    expect(out).toMatch(/WARN +disk_pgdata +7% free on the database volume/); // < 20 % warn, ≥ 5 % crit
    expect(out).toMatch(new RegExp(`(OK|WARN|CRIT) +disk:${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} +\\d+% free`));
    expect(out).toMatch(/CRIT +backup_age +newest mice-20261210T021500Z\.dump\.gz\.gpg is 30h old \(max 26h\)/);
    expect(out).toMatch(/CRIT +wal_archive +2 WAL segment\(s\) waiting, oldest 25 min \(max 15\)/);
    expect(out).toMatch(/OK +pitr_backup +newest base backup 2 day\(s\) old/);
    expect(out).toMatch(/OK +backup_verify +verified 0 day\(s\) ago/);
    expect(r.status).toBe(2);
  });

  it('archive_mode off with PITR enabled and failing archiving are critical; PITR_ENABLED=0 skips the WAL checks', async () => {
    const stub2 = path.join(dir, 'compose2.sh');
    writeFileSync(stub2, `#!/usr/bin/env bash\ncase "$*" in *psql*) echo "\${FAKE_ARCHIVER}" ;; *) exit 1 ;; esac\n`);
    const common = { COMPOSE: `bash ${stub2}`, HEALTH_BASE_URL: base, HEALTH_SKIP: 'api_ready worker disk_pgdata tls backup_age backup_verify pitr_backup', HEALTH_DISK_PATHS: '/nonexistent' };
    let r = await shAsync('scripts/health-check.sh', ['--print'], { ...common, FAKE_ARCHIVER: 'off 0 f 0 0 0' });
    expect(r.stdout).toMatch(/CRIT +wal_archive +archive_mode=off while PITR_ENABLED=1/);
    r = await shAsync('scripts/health-check.sh', ['--print'], { ...common, FAKE_ARCHIVER: `on 7 t ${now - 600} 1 30` });
    expect(r.stdout).toMatch(/CRIT +wal_archive +archiving is failing \(failed_count=7/);
    r = await shAsync('scripts/health-check.sh', ['--print'], { ...common, FAKE_ARCHIVER: `on 7 f ${now - 60} 0 0` });
    expect(r.stdout).toMatch(/OK +wal_archive +last archived 1 min ago, waiting 0, failed_count 7/);
    expect(r.status).toBe(0);
    r = await shAsync('scripts/health-check.sh', ['--print'], { ...common, PITR_ENABLED: '0', FAKE_ARCHIVER: 'off 0 f 0 0 0' });
    expect(r.stdout).not.toContain('wal_archive');
    // database container down → CRIT, not silently OK
    r = await shAsync('scripts/health-check.sh', ['--print'], { ...common, COMPOSE: 'false' });
    expect(r.stdout).toMatch(/CRIT +wal_archive +cannot query pg_stat_archiver/);
  });
});

describe('alert-send.sh (dry run)', () => {
  const env = { ALERT_DRY_RUN: '1', ALERT_SUBJECT: '[MICE pilot] CRIT: disk_pgdata=CRIT', ALERT_BODY: 'CRIT disk_pgdata: 8% free\nline "2"', ALERT_LEVEL: 'CRIT' };
  it('mail uses the API SMTP settings (STARTTLS on 587, credentials only in the curl config) to the admin address', () => {
    const r = sh('scripts/alert-send.sh', ['mail'], { ...env, SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_USER: 'ops@acenta.example', SMTP_PASS: 'p"w', ALERT_MAIL_TO: 'admin@acenta.example, ops@acenta.example' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('url = "smtp://smtp.example.com:587"');
    expect(r.stdout).toContain('ssl-reqd');
    expect(r.stdout).toContain('mail-rcpt = "admin@acenta.example"');
    expect(r.stdout).toContain('mail-rcpt = "ops@acenta.example"');
    expect(r.stdout).toContain('user = "ops@acenta.example:p\\"w"');
    expect(r.stdout).toContain('Subject: [MICE pilot] CRIT: disk_pgdata=CRIT');
    expect(r.stdout).toContain('X-Mice-Ops-Alert: CRIT');
    const tls = sh('scripts/alert-send.sh', ['mail'], { ...env, SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465', ALERT_MAIL_TO: 'a@b.example', ALERT_MAIL_FROM: 'noreply@b.example' });
    expect(tls.stdout).toContain('url = "smtps://smtp.example.com:465"');
    expect(sh('scripts/alert-send.sh', ['mail'], { ...env, SMTP_HOST: 'smtp.example.com', SMTP_USER: 'x' }).status).toBe(2); // no ALERT_MAIL_TO
  });
  it('ntfy / slack / telegram / webhook', () => {
    const n = sh('scripts/alert-send.sh', ['ntfy'], { ...env, ALERT_NTFY_URL: 'https://ntfy.sh/mice-secret-topic' });
    expect(n.stdout).toContain('header = "Priority: high"');
    expect(n.stdout).toContain('header = "Title: [MICE pilot] CRIT: disk_pgdata=CRIT"');
    const s = sh('scripts/alert-send.sh', ['slack'], { ...env, ALERT_SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/X' });
    const payload = s.stdout.split('\n').find((l) => l.startsWith('ARG {'))!.slice(4);
    expect(JSON.parse(payload)).toEqual({ text: 'CRIT disk_pgdata: 8% free\nline "2"' });
    const t = sh('scripts/alert-send.sh', ['telegram'], { ...env, ALERT_TELEGRAM_BOT_TOKEN: '123:abc', ALERT_TELEGRAM_CHAT_ID: '42' });
    expect(t.stdout).toContain('url = "https://api.telegram.org/bot123:abc/sendMessage"'); // token in the stdin config, not argv
    expect(t.stdout).toContain('ARG chat_id=42');
    const w = sh('scripts/alert-send.sh', ['webhook'], { ...env, ALERT_WEBHOOK_URL: 'https://mon.example/hook' });
    const body = JSON.parse(w.stdout.split('\n').find((l) => l.startsWith('ARG {'))!.slice(4));
    expect(body).toMatchObject({ level: 'CRIT', kind: 'alert', subject: '[MICE pilot] CRIT: disk_pgdata=CRIT' });
    expect(sh('scripts/alert-send.sh', ['sms'], env).status).toBe(2);
  });

  it('whatsapp: critical_alert template to the admin number only, no personal data; mail,whatsapp succeeds if one channel works', () => {
    const wa = { ...env, ALERT_WHATSAPP_TO: '+905321112233', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_TOKEN: 'tok', ALERT_SUBJECT: '[MICE] CRIT disk 95%' };
    const r = sh('scripts/alert-send.sh', ['whatsapp'], wa);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('graph.facebook.com/v21.0/123/messages');
    const body = JSON.parse(r.stdout.split('\n').find((l) => l.startsWith('ARG {'))!.slice(4));
    expect(body).toMatchObject({ to: '905321112233', type: 'template', template: { name: 'critical_alert' } });
    expect(body.template.components[0].parameters[1].text).toBe('[MICE] CRIT disk 95%');
    expect(sh('scripts/alert-send.sh', ['whatsapp'], { ...env, WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_TOKEN: 't' }).status).toBe(2); // no ALERT_WHATSAPP_TO
    // mail not configured, WhatsApp configured → still delivered (exit 0); neither configured → exit 2
    expect(sh('scripts/alert-send.sh', ['mail,whatsapp'], wa).status).toBe(0);
    expect(sh('scripts/alert-send.sh', ['mail,whatsapp'], env).status).toBe(2);
  });
});

describe('db image: pgBackRest config generator + entrypoint', () => {
  const conf = (env: Record<string, string>) => sh('docker/db/pgbackrest-conf.sh', [], env);
  it('local repository by default; off-site S3 only with bucket + keys + cipher passphrase', () => {
    const r = conf({});
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('repo1-path=/var/lib/pgbackrest');
    expect(r.stdout).toContain('repo1-retention-full-type=time\nrepo1-retention-full=35');
    expect(r.stdout).toContain('archive-async=y');
    expect(r.stdout).toContain('archive-push-queue-max=4GiB');
    expect(r.stdout).toContain('[mice]\npg1-path=/var/lib/postgresql/data\npg1-socket-path=/var/run/postgresql');
    expect(r.stdout).not.toContain('repo2');
    const s3 = { PITR_S3_BUCKET: 'mice-wal', PITR_S3_ENDPOINT: 's3.eu-central-1.amazonaws.com', PITR_S3_REGION: 'eu-central-1', PITR_S3_KEY: 'AK', PITR_S3_KEY_SECRET: 'SK' };
    const noCipher = conf(s3);
    expect(noCipher.status).toBe(2);
    expect(noCipher.stderr).toContain('PITR_S3_CIPHER_PASS is required');
    const full = conf({ ...s3, PITR_S3_CIPHER_PASS: 'cp', PITR_RETENTION_DAYS: '42', PITR_S3_URI_STYLE: 'path', PITR_S3_PORT: '9000' });
    expect(full.stdout).toContain('repo2-type=s3\nrepo2-path=/mice\nrepo2-s3-bucket=mice-wal');
    expect(full.stdout).toContain('repo2-cipher-type=aes-256-cbc\nrepo2-cipher-pass=cp');
    expect(full.stdout).toContain('repo2-retention-full=42');
    expect(full.stdout).toContain('repo2-s3-uri-style=path');
    expect(full.stdout).toContain('repo2-storage-port=9000');
    expect(conf({ ...s3, PITR_S3_CIPHER_PASS: 'a\nrepo1-path=/evil' }).status).toBe(2); // no option injection
    expect(conf({ PITR_RETENTION_DAYS: '35d' }).status).toBe(2);
  });

  const ep = (args: string[], env: Record<string, string>) => sh('docker/db/db-entrypoint.sh', args, { MICE_DB_ENTRYPOINT_DRY: '1', ...env });
  it('live db: continuous archiving with archive_timeout (RPO ≤ 5 min); PITR_ENABLED=0 leaves PostgreSQL unchanged', () => {
    const r = ep(['postgres'], {});
    expect(r.stdout.trim()).toBe(
      "docker-entrypoint.sh postgres -c wal_level=replica -c archive_mode=on -c archive_command=pgbackrest\\ --stanza=mice\\ archive-push\\ %p -c archive_timeout=300",
    );
    expect(ep(['postgres'], { PITR_ENABLED: '0' }).stdout.trim()).toBe('docker-entrypoint.sh postgres');
    expect(ep(['postgres'], { PITR_ARCHIVE_TIMEOUT: '30' }).status).toBe(2);
    expect(ep(['psql', '-c', 'x'], {}).stdout.trim()).toBe('docker-entrypoint.sh psql -c x');
  });
  it('restore container: archive_mode=off, never initdb, pitr-restore only there and only with an explicit offset', () => {
    const data = mkdtempSync(path.join(tmpdir(), 'mice-pgdata-'));
    expect(ep(['postgres'], { MICE_DB_MODE: 'restore', PGDATA: data }).status).toBe(2); // empty → refuse (no blank initdb)
    writeFileSync(path.join(data, 'PG_VERSION'), '16\n');
    expect(ep(['postgres'], { MICE_DB_MODE: 'restore', PGDATA: data }).stdout.trim()).toBe('docker-entrypoint.sh postgres -c archive_mode=off');
    expect(ep(['pitr-restore', 'latest'], {}).status).toBe(2); // live container
    const t = ep(['pitr-restore', '2026-12-11 14:30:00+03', '--repo', '2'], { MICE_DB_MODE: 'restore', PGDATA: '/var/lib/postgresql/data' });
    expect(t.stdout.trim()).toBe(
      'pgbackrest --stanza=mice --pg1-path=/var/lib/postgresql/data --repo=2 --archive-mode=off --log-level-console=info --type=time --target=2026-12-11\\ 14:30:00+03 --target-action=promote restore',
    );
    expect(ep(['pitr-restore', 'latest'], { MICE_DB_MODE: 'restore' }).stdout).toContain('--type=default restore');
    expect(ep(['pitr-restore', '2026-12-11 14:30:00'], { MICE_DB_MODE: 'restore' }).status).toBe(2); // no offset
    expect(ep(['pitr-restore', 'yesterday'], { MICE_DB_MODE: 'restore' }).status).toBe(2);
  });
});

describe('pitr-backup.sh / pitr-restore.sh plans and refusals', () => {
  it('pitr-backup.sh --dry-run: stanza-create, check, backup inside the db container', () => {
    const r = sh('scripts/pitr-backup.sh', ['--dry-run', 'diff'], {});
    expect(r.stdout).toContain('docker compose exec -T --user postgres db pgbackrest --stanza=mice stanza-create');
    expect(r.stdout).toContain('pgbackrest --stanza=mice check');
    expect(r.stdout).toContain('pgbackrest --stanza=mice --type=diff backup');
    expect(sh('scripts/pitr-backup.sh', ['full'], { PITR_ENABLED: '0' }).stdout).toContain('PITR_ENABLED is off');
  });
  it('pitr-restore.sh --dry-run uses the separate pitr service + volume; refuses the live / repository volume', () => {
    const r = sh('scripts/pitr-restore.sh', ['--dry-run', '2026-12-11 14:30:00+03', '--volume', 'mice_pitr_drill'], {});
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("docker compose --profile pitr run --rm --no-deps -T pitr pitr-restore 2026-12-11\\ 14:30:00+03");
    expect(r.stdout).toContain('docker compose --profile pitr up -d --no-deps pitr');
    for (const v of ['pgdata', 'mice_pgdata', 'pgbackrest', 'mice_pgbackrest']) {
      expect(sh('scripts/pitr-restore.sh', ['--dry-run', 'latest', '--volume', v], {}).status).toBe(2);
    }
    expect(sh('scripts/pitr-restore.sh', ['--dry-run', 'latest', '--volume', '/var/backups/mice-pitr'], { PITR_REPO: '/var/backups/mice-pitr' }).status).toBe(2);
    expect(sh('scripts/pitr-restore.sh', ['--dry-run', '2026-12-11 14:30'], {}).status).toBe(2);
    expect(sh('scripts/pitr-restore.sh', ['--dry-run', '--export', 'mice'], {}).status).toBe(2);
  });
});
