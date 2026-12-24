// Isolated test environment: a private Postgres and the built app on localhost. Nothing reaches the internet.
// Usage: node sim/env.mjs  (keeps running; writes sim/state/env.json when ready)
import EmbeddedPostgres from 'embedded-postgres';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';

const PORT_PG = 54340, PORT_WEB = 3140;
const DIR = '/tmp/simpg';
const STATE = new URL('./state', import.meta.url).pathname;
mkdirSync(STATE, { recursive: true });
const fresh = process.argv.includes('--fresh') || !existsSync(DIR);
if (fresh && existsSync(DIR)) rmSync(DIR, { recursive: true, force: true });

const pg = new EmbeddedPostgres({ databaseDir: DIR, user: 'postgres', password: 'pw', port: PORT_PG, persistent: true,
  postgresFlags: ['-c', 'max_connections=300', '-c', 'shared_buffers=256MB'] });
if (fresh) await pg.initialise();
await pg.start();
const OWNER_URL = `postgres://owner:pw2@localhost:${PORT_PG}/app`;
const web = new URL('../../apps/web', import.meta.url).pathname;
// Billing in test mode with made-up keys: Stripe itself is never reached (no internet); its messages are signed by billing-sim.mjs.
const env = { ...process.env, DATABASE_URL: OWNER_URL, APP_URL: `http://localhost:${PORT_WEB}`, NODE_ENV: 'production', STRIPE_SECRET_KEY: 'sk_test_sim_only', STRIPE_WEBHOOK_SECRET: 'whsec_sim_only', CRON_SECRET: 'sim-cron-secret',
  // Email through a stand-in for Google and Microsoft (mail-sim.mjs runs it on 3199); nothing real is ever sent.
  GOOGLE_CLIENT_ID: 'sim-google-id', GOOGLE_CLIENT_SECRET: 'sim-google-secret', MICROSOFT_CLIENT_ID: 'sim-ms-id', MICROSOFT_CLIENT_SECRET: 'sim-ms-secret',
  MAIL_TOKEN_KEY: 'c2ltLW9ubHktbWFpbC1rZXktMzItYnl0ZXMtbG9uZyE=', MAIL_PROVIDER_BASE: 'http://127.0.0.1:3199', WEATHER_SPC_BASE: 'http://127.0.0.1:3198/spc', WEATHER_NWS_BASE: 'http://127.0.0.1:3198/nws', GEOCODE_BASE: 'http://127.0.0.1:3198/census' };
let adminLink = null;
if (fresh) {
  const c = pg.getPgClient(); await c.connect();
  await c.query("CREATE ROLE owner LOGIN PASSWORD 'pw2' NOSUPERUSER NOBYPASSRLS CREATEROLE");
  await c.query('CREATE DATABASE app OWNER owner'); await c.end();
  execSync('node --experimental-strip-types scripts/migrate.ts', { cwd: web, env, stdio: 'inherit' });
  const out = execSync('node --experimental-strip-types scripts/create-owner.ts --company "SIM Platform Admin Co" --slug sim-platform --email sim-admin@example.test --name "Sim Admin" --primary "#16325C" --secondary "#0A0A0B"', { cwd: web, env }).toString();
  adminLink = out.match(/http\S+/)[0];
  // create-owner marks the first owner a platform admin only for the sample slug; make this one admin for the test.
  const c2 = pg.getPgClient('app'); await c2.connect();
  await c2.query("UPDATE users SET is_platform_admin = true WHERE email = 'sim-admin@example.test'");
  await c2.end();
}
const server = spawn('npx', ['next', 'start', '-p', String(PORT_WEB)], { cwd: web, env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', (d) => process.stdout.write('[web] ' + d));
server.stderr.on('data', (d) => process.stdout.write('[web!] ' + d));
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(`http://localhost:${PORT_WEB}/login`); if (r.ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 500));
}
writeFileSync(`${STATE}/env.json`, JSON.stringify({ ownerUrl: OWNER_URL, superUrl: `postgres://postgres:pw@localhost:${PORT_PG}/app`, base: `http://localhost:${PORT_WEB}`, adminLink, fresh }, null, 1));
console.log('READY', adminLink ?? '(existing database)');
const stop = async () => { server.kill('SIGTERM'); await pg.stop(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
setInterval(() => {}, 1 << 30);
