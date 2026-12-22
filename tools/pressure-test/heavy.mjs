// One company loaded with years of data, built through the app, then its staff use it at once.
// Usage: node sim/heavy.mjs --jobs 3000 --users 10 --seconds 45
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Client, STATE, assert, login, q1, setPassword, todayChicago, closeDb, log } from './lib.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => a.startsWith('--') ? [a.slice(2), all[i + 1]] : null).filter(Boolean));
const JOBS = Number(args.jobs ?? 3000), USERS = Number(args.users ?? 10), SECONDS = Number(args.seconds ?? 45);
const MAXBUILD = Number(args['build-minutes'] ?? 8.5) * 60000;
const PW = 'Sim-test-pass-2026!'; const slug = 'sim-heavy-1'; const email = `owner@${slug}.example.test`;
const F = `${STATE}/heavy.json`;
const st = existsSync(F) ? JSON.parse(readFileSync(F, 'utf8')) : { jobs: [] };
const t0 = Date.now();
async function pool(items, width, fn) { let i = 0; await Promise.all(Array.from({ length: width }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }

if (!st.created) {
  const admin = new Client(); await login(admin, 'sim-admin@example.test', PW);
  const r = await admin.post('/api/admin/companies', { company: 'SIM Heavy Data Roofing', slug, ownerName: 'Heavy Owner', ownerEmail: email, primary: '#16325C', secondary: '#0A0A0B', division: 'roofing' });
  await setPassword(r.text.match(/value="(http[^"]+)"/)[1], PW);
  const c0 = new Client(); await login(c0, email, PW, slug); await c0.post('/api/settings/sample-catalog', {});
  st.created = true; writeFileSync(F, JSON.stringify(st));
}
const c = new Client(); await login(c, email, PW, slug);
const todo = Array.from({ length: Math.max(0, JOBS - st.jobs.length) }, (_, k) => st.jobs.length + k);
await pool(todo, 8, async (n) => {
  if (Date.now() - t0 > MAXBUILD) return;
  const x = await c.post('/api/jobs', { name: `Heavy Home ${n} Smith`, phone: `972555${String(n % 10000).padStart(4, "0")}`, email: `h${n}@homeowner.example.test`, street: `${n} Heavy Ave`, city: 'Plano', state: 'TX', zip: '75024', track: n % 3 ? 'retail' : 'insurance' });
  const id = x.location.pathname.split('/')[2];
  await c.post(`/api/jobs/${id}/measurement`, { squares: String(12 + n % 50), pitch: String(4 + n % 9), eave: '160', rake: '100', ridge: '45', hip: '20', valley: '24', penetrations: '4' });
  const m = await q1('SELECT id FROM roof_measurements WHERE job_id = $1', [id]);
  await c.post(`/api/jobs/${id}/measurement/check`, { measurement: m.id });
  if (n % 5 !== 4) {
    await c.post(`/api/jobs/${id}/quote`, {});
    const qt = await q1('SELECT options, price_list_id FROM quotes WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [id]);
    const opt = qt.options[n % qt.options.length]; const fl = opt.materialLines.find((l) => l.role === 'field');
    const col = await q1(`SELECT item_number FROM price_list_items WHERE price_list_id = $1 AND left(item_number, length($2) - 2) = left($2, length($2) - 2) AND length(item_number) = length($2) AND unit_cents = $3 AND uom = $4 LIMIT 1`, [qt.price_list_id, fl.itemNumber, fl.unitCents, fl.uom]);
    await c.post(`/api/jobs/${id}/selection`, { option: opt.key, signed: todayChicago(-1), ...(col ? { [`color_${opt.key}_field`]: col.item_number } : {}) });
    await c.post(`/api/jobs/${id}/move`, { from: 'presented', to: 'sold' });
    await c.post(`/api/jobs/${id}/payments`, { kind: 'deposit', method: 'check', amount: String(Math.round(opt.priceCents * 0.3 / 100)), received: todayChicago(), reference: `H${n}` });
    await c.post(`/api/jobs/${id}/costs`, { category: 'materials', vendor: 'ABC', note: `PO ${n}`, amount: String(Math.round(opt.materialCents / 100)), date: todayChicago() });
  }
  st.jobs.push(id);
  if (st.jobs.length % 250 === 0) { writeFileSync(F, JSON.stringify(st)); console.log(`${st.jobs.length} jobs (${Math.round((Date.now() - t0) / 1000)}s)`); }
});
writeFileSync(F, JSON.stringify(st));
if (st.jobs.length < JOBS) { console.log(`built ${st.jobs.length}/${JOBS}; rerun to continue`); await closeDb(); process.exit(0); }

const counts = await q1(`SELECT count(*)::int jobs, count(*) FILTER (WHERE stage = 'sold')::int sold,
  (SELECT count(*)::int FROM job_payments p WHERE p.tenant_id = t.id) payments, (SELECT count(*)::int FROM quotes x WHERE x.tenant_id = t.id) quotes
  FROM jobs j JOIN tenants t ON t.id = j.tenant_id WHERE t.slug = $1 GROUP BY t.id`, [slug]);
const lat = {}; let errors = 0, done = 0;
const sessions = await Promise.all(Array.from({ length: USERS }, async () => { const s = new Client(); await login(s, email, PW, slug); return s; }));
const until = Date.now() + SECONDS * 1000;
const year = new Date().getFullYear();
await Promise.all(sessions.map(async (s) => {
  while (Date.now() < until) {
    const job = st.jobs[Math.floor(Math.random() * st.jobs.length)];
    const roll = Math.random();
    const [k, p] = roll < 0.3 ? ['pipeline', () => s.get('/')] : roll < 0.55 ? ['job page', () => s.get(`/jobs/${job}`)] : roll < 0.7 ? ['search', () => s.get('/search?q=Smith')]
      : roll < 0.8 ? ['books (year)', () => s.get('/books')] : roll < 0.85 ? ['books export', () => s.get(`/api/books/export?from=${year}-01-01&to=${year}-12-31`)]
      : roll < 0.9 ? ['photos', () => s.get('/photos')] : roll < 0.95 ? ['new lead', () => s.post('/api/jobs', { name: 'Heavy Load Lead', street: '1 Load', city: 'Plano', state: 'TX', zip: '75024', track: 'retail' })]
      : ['payment', () => s.post(`/api/jobs/${job}/payments`, { kind: 'other', method: 'cash', amount: (Math.random() * 90 + 1).toFixed(2), received: todayChicago(), reference: 'hl' + Math.random() })];
    const t = performance.now(); let status = 0;
    try { status = (await p()).status; } catch {}
    (lat[k] ??= []).push(performance.now() - t); if (status >= 500 || status === 0) errors++; done++;
  }
}));
const pct = (a, x) => { const s = [...a].sort((m, n) => m - n); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * x))]); };
const summary = { company: slug, ...counts, users: USERS, seconds: SECONDS, requests: done, perSecond: +(done / SECONDS).toFixed(1), errors, endpoints: Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, { n: v.length, p50: pct(v, 0.5), p95: pct(v, 0.95), max: pct(v, 1) }])) };
console.log(JSON.stringify(summary));
log('heavy.jsonl', summary);
await closeDb(); process.exit(0);
