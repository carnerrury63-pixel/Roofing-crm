// Load test: grows the platform to N companies (through the app), then many people use it at once.
// Usage: node sim/perf.mjs --companies 100 --jobs 8 --users 40 --seconds 60
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Client, ENV, STATE, assert, login, q, q1, setPassword, todayChicago, closeDb, log } from './lib.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => a.startsWith('--') ? [a.slice(2), all[i + 1]] : null).filter(Boolean));
const N = Number(args.companies ?? 10), JOBS = Number(args.jobs ?? 8), USERS = Number(args.users ?? 40), SECONDS = Number(args.seconds ?? 60);
const MAXBUILD = Number(args['build-minutes'] ?? 8) * 60000;
const PW = 'Sim-test-pass-2026!';
const F = `${STATE}/perf-companies.json`;
const made = existsSync(F) ? JSON.parse(readFileSync(F, 'utf8')) : [];
const t0 = Date.now();

const admin = new Client('admin'); await login(admin, 'sim-admin@example.test', PW);
async function pool(items, width, fn) { let i = 0; await Promise.all(Array.from({ length: width }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }

// 1. Grow to N companies, each with a price list and JOBS sold jobs, built through the real routes.
const want = Array.from({ length: Math.max(0, N - made.length) }, (_, k) => made.length + k);
await pool(want, 6, async (k) => {
  if (Date.now() - t0 > MAXBUILD) return;
  const slug = `sim-perf-${String(k).padStart(4, '0')}`;
  const email = `owner@${slug}.example.test`;
  const r = await admin.post('/api/admin/companies', { company: `SIM Perf Roofing ${k}`, slug, ownerName: `Perf Owner ${k}`, ownerEmail: email, primary: '#16325C', secondary: '#0A0A0B', division: 'roofing' });
  const link = r.text.match(/value="(http[^"]+)"/)?.[1];
  assert(link, 'perf company not created', r.location?.href);
  await setPassword(link, PW);
  const c = new Client(slug); await login(c, email, PW, slug);
  await c.post('/api/settings/sample-catalog', {});
  const jobs = [];
  for (let n = 0; n < JOBS; n++) {
    let x = await c.post('/api/jobs', { name: `Perf Home ${k}-${n}`, street: `${n + 1} Perf St`, city: 'Dallas', state: 'TX', zip: '75201', track: n % 3 ? 'retail' : 'insurance', email: `p${k}-${n}@homeowner.example.test` });
    const id = x.location.pathname.split('/')[2];
    await c.post(`/api/jobs/${id}/measurement`, { squares: String(15 + (n * 7) % 40), pitch: String(4 + n % 9), eave: '150', rake: '90', ridge: '40', hip: '10', valley: '20', penetrations: '3' });
    const m = await q1('SELECT id FROM roof_measurements WHERE job_id = $1', [id]);
    await c.post(`/api/jobs/${id}/measurement/check`, { measurement: m.id });
    if (n % 4 !== 3) { // most get quoted and sold, some stay as open leads
      await c.post(`/api/jobs/${id}/quote`, {});
      const qt = await q1('SELECT options, price_list_id FROM quotes WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [id]);
      const opt = qt.options[0]; const fl = opt.materialLines.find((l) => l.role === 'field');
      const col = await q1(`SELECT item_number FROM price_list_items WHERE price_list_id = $1 AND left(item_number, length($2) - 2) = left($2, length($2) - 2) AND length(item_number) = length($2) AND unit_cents = $3 AND uom = $4 LIMIT 1`, [qt.price_list_id, fl.itemNumber, fl.unitCents, fl.uom]);
      await c.post(`/api/jobs/${id}/selection`, { option: opt.key, signed: todayChicago(-1), ...(col ? { [`color_${opt.key}_field`]: col.item_number } : {}) });
      await c.post(`/api/jobs/${id}/move`, { from: 'presented', to: 'sold' });
      await c.post(`/api/jobs/${id}/payments`, { kind: 'deposit', method: 'check', amount: '1000', received: todayChicago(), reference: `P${n}` });
    }
    jobs.push(id);
  }
  made.push({ slug, email, jobs });
  if (made.length % 25 === 0) { writeFileSync(F, JSON.stringify(made)); console.log(`built ${made.length} companies (${Math.round((Date.now() - t0) / 1000)}s)`); }
});
writeFileSync(F, JSON.stringify(made));
const totals = await q1("SELECT (SELECT count(*) FROM tenants)::int tenants, (SELECT count(*) FROM jobs)::int jobs, (SELECT count(*) FROM quotes)::int quotes, (SELECT count(*) FROM job_payments)::int payments, (SELECT count(*) FROM users)::int users, (SELECT count(*) FROM audit_log)::int audit, pg_size_pretty(pg_database_size('app')) size");
console.log('database now:', JSON.stringify(totals));
if (made.length < N) { console.log(`only ${made.length}/${N} built in time; rerun to continue`); await closeDb(); process.exit(0); }

// 2. USERS people at once, each in a different company, for SECONDS: the pages and saves people use most.
const pickCo = () => made[Math.floor(Math.random() * Math.min(made.length, N))];
const sessions = new Map();
const lat = {}; let errors = 0, done = 0; const errSamples = [];
const record = (k, ms, status) => { (lat[k] ??= []).push(ms); if (status >= 500 || status === 0) { errors++; if (errSamples.length < 5) errSamples.push({ k, status }); } done++; };
// People stay signed in for weeks, so sign everyone in before the clock starts.
await pool(made.slice(0, N), 6, async (co) => { const c = new Client(co.slug); await login(c, co.email, PW, co.slug); sessions.set(co.slug, c); });
const until = Date.now() + SECONDS * 1000;
await pool(Array.from({ length: USERS }, (_, i) => i), USERS, async () => {
  while (Date.now() < until) {
    const co = pickCo();
    let c = sessions.get(co.slug);
    if (!c) { c = new Client(co.slug); await login(c, co.email, PW, co.slug); sessions.set(co.slug, c); }
    const job = co.jobs[Math.floor(Math.random() * co.jobs.length)];
    const roll = Math.random();
    const time = async (k, p) => { const s = performance.now(); try { const r = await p(); record(k, performance.now() - s, r.status); } catch { record(k, performance.now() - s, 0); } };
    if (roll < 0.30) await time('GET pipeline', () => c.get('/'));
    else if (roll < 0.60) await time('GET job page', () => c.get(`/jobs/${job}`));
    else if (roll < 0.70) await time('GET search', () => c.get('/search?q=Perf'));
    else if (roll < 0.78) await time('GET books', () => c.get('/books'));
    else if (roll < 0.83) await time('GET calendar', () => c.get('/calendar'));
    else if (roll < 0.90) await time('POST new lead', () => c.post('/api/jobs', { name: 'Load Test Lead', street: '9 Load St', city: 'Dallas', state: 'TX', zip: '75201', track: 'retail' }));
    else if (roll < 0.95) await time('POST payment', () => c.post(`/api/jobs/${job}/payments`, { kind: 'other', method: 'cash', amount: (1 + Math.random() * 50).toFixed(2), received: todayChicago(), reference: 'load ' + Math.random() }));
    else await time('POST quote', () => c.post(`/api/jobs/${job}/quote`, {}));
  }
});
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const summary = { companies: N, totalCompaniesInDb: totals.tenants, jobsInDb: totals.jobs, dbSize: totals.size, concurrentUsers: USERS, seconds: SECONDS, requests: done, perSecond: +(done / SECONDS).toFixed(1), serverErrors: errors, errSamples,
  endpoints: Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, { n: v.length, p50: +pct(v, 0.5).toFixed(0), p95: +pct(v, 0.95).toFixed(0), max: +Math.max(...v).toFixed(0) }])) };
console.log(JSON.stringify(summary, null, 1));
log('perf.jsonl', summary);
await closeDb();
process.exit(0);
