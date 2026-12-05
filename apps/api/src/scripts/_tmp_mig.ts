import { migrate, resetSchema } from '../db/migrate.js';
const url = process.env.MURL ?? 'postgres://postgres@localhost:5432/mice_test_v5a';
(async () => { await resetSchema(url); await migrate(url); console.log('ok'); })().catch((e) => { console.error(e); process.exit(1); });
