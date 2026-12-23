// Security pass: tries to get around sign-in, roles, company walls and input handling. Each check records pass/fail.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Client, STATE, login, q, q1, todayChicago, closeDb, BASE, log } from './lib.mjs';

const PNG = readFileSync(new URL('./fixtures/signature.png', import.meta.url));
const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) console.log('FAIL', name, JSON.stringify(detail)?.slice(0, 300)); };

// Every API route in the app, found from the source tree.
const API = new URL('../../apps/web/app/api', import.meta.url).pathname;
const routes = [];
(function walk(dir, rel) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, `${rel}/${f}`);
    else if (f === 'route.ts') {
      const src = readFileSync(p, 'utf8');
      for (const m of src.matchAll(/export async function (GET|POST)/g)) routes.push({ method: m[1], path: '/api' + rel });
    }
  }
})(API, '');

const A = companies[1], B = companies[2]; // two independent companies
const ownerA = new Client('ownerA'); await login(ownerA, A.users.owner[0].email, PW, A.slug);
const ownerB = new Client('ownerB'); await login(ownerB, B.users.owner[0].email, PW, B.slug);
const jobB = await q1("SELECT id FROM jobs WHERE tenant_id = $1 AND stage = 'closed' ORDER BY created_at LIMIT 1", [B.tenantId]);
const openJobB = await q1("SELECT id, stage FROM jobs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1", [B.tenantId]);
const photoB = await q1('SELECT id FROM job_photos WHERE tenant_id = $1 LIMIT 1', [B.tenantId]);
const fill = (p, id) => p.replace('[id]', id).replace('[token]', 'x'.repeat(43)).replace('[tenant]', B.tenantId).replace('[step]', 'company');
const snapshot = async (id) => q1(`SELECT j.stage, j.price_cents, j.crew_id, j.install_date, j.selections, j.updated_at,
   (SELECT count(*) FROM job_payments WHERE job_id = j.id) p, (SELECT count(*) FROM job_costs WHERE job_id = j.id) c,
   (SELECT count(*) FROM roof_measurements WHERE job_id = j.id) m, (SELECT count(*) FROM quotes WHERE job_id = j.id) qn,
   (SELECT count(*) FROM job_photos WHERE job_id = j.id) ph, (SELECT count(*) FROM install_offers WHERE job_id = j.id) o,
   (SELECT row_to_json(x) FROM job_claims x WHERE x.job_id = j.id) cl FROM jobs j WHERE j.id = $1`, [id]);

// 1. Company walls: company A's owner hits every job route on company B's jobs.
for (const target of [jobB, openJobB].filter(Boolean)) {
  const before = await snapshot(target.id);
  for (const r of routes.filter((x) => x.path.includes('[id]') && x.path.startsWith('/api/jobs'))) {
    const forms = [{ to: 'lost', from: before.stage }, { action: 'save', claim: 'HACK', carrier: '' }, { kind: 'other', method: 'cash', amount: '5', received: todayChicago(), reference: 'x', category: 'other', date: todayChicago() }, { crew: A.crews[A.divisions[0]][0].id }, { squares: '20', pitch: '6' }, { option: 'highlander', signed: todayChicago() }, { action: 'set', status: '' }, { field: 'notes', value: 'hack' }];
    for (const form of forms) {
      const res = await ownerA.post(fill(r.path, target.id), form);
      check(`wall ${r.path} no crash`, res.status < 500, { status: res.status });
    }
  }
  const after = await snapshot(target.id);
  check(`company A changed nothing on company B's job (${before.stage})`, JSON.stringify(before) === JSON.stringify(after), { before, after });
  for (const page of [`/jobs/${target.id}`, `/jobs/${target.id}/present`, `/jobs/${target.id}/certificate`]) {
    const res = await ownerA.get(page);
    const street = (await q1('SELECT p.street FROM jobs j JOIN properties p ON p.id = j.property_id WHERE j.id = $1', [target.id]).catch(() => null))?.street;
    check(`wall page ${page.replace(target.id, ':id')}`, res.status === 404 || (street ? !res.text.includes(street) : res.status !== 200), { status: res.status });
  }
}
if (photoB) { const res = await ownerA.get(`/api/photos/${photoB.id}`); check('wall photo', res.status === 404 || res.status === 403, res.status); }
{ const res = await ownerA.get('/api/books/export'); const bName = await q1('SELECT c.name FROM customers c WHERE c.tenant_id = $1 LIMIT 1', [B.tenantId]); check('books export only own company', res.status !== 200 || !res.text.includes(bName?.name ?? '@@'), res.status); }
{ // Search for words of company B's customers and streets; nothing of B's may appear (exact match, not a longer A name).
  const bRows = await q(`SELECT c.name, p.street FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id WHERE j.tenant_id = $1 ORDER BY random() LIMIT 5`, [B.tenantId]);
  for (const b of bRows) {
    const res = await ownerA.get('/search?q=' + encodeURIComponent(b.name.split(' ').pop()));
    const plain = res.text.replace(/<[^>]+>/g, ' ');
    const exact = new RegExp(`\\b${b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`);
    check('search only own company', !exact.test(plain) && !plain.includes(b.street), { name: b.name, status: res.status });
  } }

// 2. Not signed in: every route refuses.
const anon = new Client('anon');
for (const r of routes) {
  if (['/api/auth/login', '/api/auth/setup', '/api/auth/crew-link', '/api/pick', '/api/logo/[tenant]', '/api/coc/[token]/sign', '/api/coc/[token]/signature', '/api/auth/logout', '/api/billing/webhook'].includes(r.path)) continue;
  const res = r.method === 'GET' ? await anon.get(fill(r.path, openJobB.id)) : await anon.post(fill(r.path, openJobB.id), { a: '1' });
  check(`signed out ${r.method} ${r.path}`, res.status === 303 || res.status === 401 || res.status === 403 || res.status === 404, { status: res.status, loc: res.location?.pathname });
}
// Stripe's messages come from outside, so the address is public; only correctly signed messages are accepted.
{ const res = await anon.post('/api/billing/webhook', { a: '1' }); check('unsigned billing message refused', res.status === 400 || res.status === 503, res.status); }
for (const page of ['/', '/jobs/new', '/books', '/settings/pricing', '/settings/commissions', '/dashboard', '/admin', '/crews', '/outbox', '/photos', `/jobs/${openJobB.id}`]) {
  const res = await anon.get(page);
  check(`signed out page ${page.replace(openJobB.id, ':id')}`, res.status === 307 || res.status === 303 || res.status === 302 || res.status === 404 || (res.status === 200 && res.text.includes('name="password"')), res.status);
}

// 3. Forged requests from another website (wrong or missing Origin).
{ const res = await ownerB.req('POST', `/api/jobs/${openJobB.id}/move`, { form: { from: openJobB.stage, to: 'lost' }, origin: 'https://evil.example' }); check('foreign origin refused', res.status === 403, res.status); }
{ const res = await ownerB.req('POST', `/api/jobs/${openJobB.id}/move`, { form: { from: openJobB.stage, to: 'lost' }, origin: null }); check('missing origin refused', res.status === 403, res.status); }

// Purchase orders: company A tries to cancel or rewrite company B's PO, through its own job and through B's.
{
  const poB = await q1("SELECT p.id, p.job_id, p.status FROM purchase_orders p WHERE p.tenant_id = $1 AND p.status = 'open' LIMIT 1", [B.tenantId]);
  const jobA = await q1("SELECT id FROM jobs WHERE tenant_id = $1 LIMIT 1", [A.tenantId]);
  if (poB) {
    for (const job of [poB.job_id, jobA?.id].filter(Boolean)) {
      for (const form of [{ action: 'cancel', po: poB.id, reason: 'hacked from outside' }, { action: 'revise', po: poB.id, item: 'X', desc: 'hack', qty: '1', uom: 'EA', price: '1' }]) {
        const res = await ownerA.post(`/api/jobs/${job}/purchase-orders`, form);
        check('PO wall no crash', res.status < 500, res.status);
      }
    }
    const after = await q1('SELECT status, (SELECT count(*)::int FROM purchase_orders WHERE job_id = $2) n FROM purchase_orders WHERE id = $1', [poB.id, poB.job_id]);
    check("company A couldn't cancel or revise company B's PO", after.status === 'open' && after.n === Number((await q1('SELECT count(*)::int n FROM purchase_orders WHERE job_id = $1', [poB.job_id])).n), after);
  }
}

// Company documents: A can't read, sign or download B's documents or uploaded PDFs.
{
  const tplB = await q1("SELECT id FROM document_templates WHERE tenant_id = $1 AND kind = 'pdf' LIMIT 1", [B.tenantId]);
  const docB = await q1('SELECT id, job_id FROM job_documents WHERE tenant_id = $1 LIMIT 1', [B.tenantId]);
  if (tplB) {
    const res = await ownerA.get(`/api/documents/${tplB.id}/pdf`);
    check("company A can't open company B's uploaded document", res.status === 404, res.status);
  }
  if (docB) {
    for (const path of [`/api/jobs/${docB.job_id}/documents/${docB.id}/pdf`, `/api/jobs/${docB.job_id}/documents/${docB.id}/signature`, `/jobs/${docB.job_id}/documents/${docB.id}`]) {
      const res = await ownerA.get(path);
      check(`company A can't open company B's signed document (${path.split('/').slice(-1)[0]})`, res.status === 404, res.status);
    }
    const sg = await ownerA.post(`/api/jobs/${docB.job_id}/documents/${docB.id}/sign`, { who: 'homeowner', name: 'Eve Outsider', signature: new File([PNG], 's.png', { type: 'image/png' }), consent: 'yes' });
    check("company A can't sign company B's document", sg.status >= 400 && sg.status < 500, sg.status);
  }
}

// 4. Roles: sales and crew can't use office or owner tools.
const salesA = new Client('salesA'); await login(salesA, A.users.sales[0].email, PW, A.slug);
const ownJobA = await q1('SELECT j.id, j.stage FROM jobs j JOIN users u ON u.id = j.sales_rep_id WHERE u.email = $1 LIMIT 1', [A.users.sales[0].email]);
for (const [path, form] of [['/api/settings/pricing-numbers', { gp: '1' }], ['/api/settings/price-list', {}], ['/api/settings/sample-catalog', {}], ['/api/crews', { action: 'save', name: 'x' }], ['/api/onboarding/team', { name: 'x', email: 'x@x.example.test', role: 'owner' }], ['/api/admin/companies', { company: 'x' }], ['/api/admin/seats', { tenant: A.tenantId, seats: '999' }], ['/api/admin/open', { tenant: B.tenantId }], ['/api/admin/carriers', { action: 'save', displayName: 'Hacked Mutual', slug: 'hacked-mutual' }], ['/api/books', {}], ['/api/calendar', { day: '1' }], ['/api/outbox', {}], ['/api/settings/send-rules', {}], ['/api/settings/commissions', { company_rate: '90' }], ...(ownJobA ? [[`/api/jobs/${ownJobA.id}/payments`, { kind: 'other', method: 'cash', amount: '1', received: todayChicago() }], [`/api/jobs/${ownJobA.id}/costs`, { category: 'other', amount: '1', date: todayChicago() }], [`/api/jobs/${ownJobA.id}/purchase-orders`, { action: 'cancel', po: '00000000-0000-0000-0000-000000000000', reason: 'sales trying' }]] : [])]) {
  const res = await salesA.post(path, form);
  check(`sales refused ${path.replace(/[0-9a-f-]{36}/, ':id')}`, res.status === 403 || res.status === 404, { status: res.status, loc: res.location?.href });
}
// Sales trying to raise the team's seat count or make themselves owner through the team form.
{ const h = await salesA.get('/home'); check('sales Home shows their own numbers', h.status === 200 && h.text.includes('Your numbers at a glance'), h.status);
  const prodHome = await ownerA.get('/home'); check('Home opens for owners', prodHome.status === 200 && prodHome.text.includes('Your company at a glance'), prodHome.status); }
{ // Insurance box: another company can't read or change a claim, and the shared directory can't be changed from a company.
  const insJob = await q1("SELECT id FROM jobs WHERE tenant_id = $1 AND track = 'insurance' LIMIT 1", [A.tenantId]);
  if (insJob) {
    const before = await q1('SELECT claim_number, status FROM job_claims WHERE job_id = $1', [insJob.id]);
    const x = await ownerB.post(`/api/jobs/${insJob.id}/insurance`, { action: 'details', claim: 'HACKED', policy: '', loss: '', cause: '', underwriter: '', field_name: '', field_phone: '', field_email: '', desk_name: '', desk_phone: '', desk_email: '', supplement_contact: '', docs_to: '', assigned: '', meeting: '', status: 'closed', notes: '', follow_up: '' });
    const after = await q1('SELECT claim_number, status FROM job_claims WHERE job_id = $1', [insJob.id]);
    check('other company cannot change a claim', JSON.stringify(before) === JSON.stringify(after), { status: x.status, before, after });
    const lg = await ownerB.post(`/api/jobs/${insJob.id}/insurance`, { action: 'log', kind: 'note', notes: 'snoop' });
    check('other company cannot log on a claim', (await q1("SELECT count(*)::int n FROM claim_communications WHERE job_id = $1 AND notes = 'snoop'", [insJob.id])).n === 0, lg.status);
    const page = await ownerB.get(`/jobs/${insJob.id}`); check('other company cannot open the insurance job', page.status === 404 || !page.text.includes('id="insurance"'), page.status);
  }
  const anonSearch = await anon.get('/api/carriers?q=state'); check('carrier search needs sign-in', anonSearch.status === 401 || anonSearch.status === 303, anonSearch.status);
  const dirBefore = await q1("SELECT claims_phone FROM carrier_directory WHERE slug = 'state-farm'");
  check('directory unchanged by companies', dirBefore?.claims_phone === '8007325246', dirBefore); }
{ const ex = await ownerA.get('/api/admin/carriers/export'); check('carrier export is platform-only', ex.status === 404, ex.status);
  const own = await ownerA.post('/api/admin/carriers', { action: 'save', displayName: 'Owner Mutual', slug: 'owner-mutual' });
  check('company owners cannot add to the shared directory', !(await q1("SELECT 1 x FROM carrier_directory WHERE slug IN ('owner-mutual','hacked-mutual')")), own.status); }
{ // A salesperson's commission page shows only their own jobs; they can't record or take back payments.
  const others = await q('SELECT DISTINCT c.name FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN users u ON u.id = j.sales_rep_id WHERE j.tenant_id = $1 AND u.email <> $2 AND j.job_number IS NOT NULL LIMIT 20', [A.tenantId, A.users.sales[0].email]);
  const page = await salesA.get('/commissions');
  check('sales sees My commissions', page.status === 200 && page.text.includes('My commissions'), page.status);
  const leaked = others.filter((o) => o.name.length > 6 && page.text.includes(`> ${o.name}<`) );
  check('sales commission page shows no one else\'s jobs', leaked.length === 0, leaked.map((o) => o.name));
  const anyJob = await q1('SELECT id FROM jobs WHERE tenant_id = $1 AND job_number IS NOT NULL LIMIT 1', [A.tenantId]);
  const pay = await salesA.post('/api/books', { job: anyJob.id, amount: '1', date: '2026-01-01', back: '/commissions' });
  check('sales cannot record a commission payment', pay.status === 403, pay.status);
  const tb = await salesA.post('/api/books', { job: anyJob.id, action: 'take_back', back: '/commissions' });
  check('sales cannot take back commission', tb.status === 403, tb.status);
  const crewPage = await ownerB.get('/commissions'); check('other company owner sees own commissions page only', crewPage.status === 200 && !crewPage.text.includes(A.users.sales[0].email), crewPage.status); }
{ const me = await q1("SELECT m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1", [A.users.sales[0].email]); check('sales still sales', me.role === 'sales', me); }

// Crew: sign in by link, then try office routes and other jobs.
const crewA = A.crews[A.divisions[0]][0];
const prod = new Client('prodA'); await login(prod, A.users.owner[0].email, PW, A.slug);
const lr = await prod.post('/api/crews', { action: 'link', crew: crewA.id, user: crewA.members[0] });
const tok = lr.text.match(/\/c\/([^"]+)"/)?.[1];
const crew = new Client('crewA'); await crew.post('/api/auth/crew-link', { token: tok });
const otherCrewJob = await q1('SELECT id FROM jobs WHERE tenant_id = $1 AND (crew_id IS NULL OR crew_id <> $2) LIMIT 1', [A.tenantId, crewA.id]);
for (const [path, form] of [[`/api/jobs/${otherCrewJob.id}/move`, { from: 'closed', to: 'lost' }], [`/api/jobs/${otherCrewJob.id}/payments`, { kind: 'other', method: 'cash', amount: '1', received: todayChicago() }], ['/api/jobs', { name: 'crew lead' }], ['/api/settings/pricing-numbers', {}], ['/api/crew/step', { job: otherCrewJob.id, step: 'tear_off', done: '1' }], ['/api/crew/note', { job: otherCrewJob.id, kind: 'note', body: 'x' }]]) {
  const res = await crew.post(path, form);
  // Refused outright, or sent home with nothing done (the data checks below confirm nothing changed).
  check(`crew refused ${path.replace(/[0-9a-f-]{36}/, ':id')}`, res.status === 403 || res.status === 404 || (res.status === 303 && !res.location.search.includes('m=moved') && !res.location.search.includes('m=paid')), { status: res.status, loc: res.location?.href });
}
{ const steps = await q1('SELECT count(*)::int n FROM job_steps WHERE job_id = $1 AND done_by = $2', [otherCrewJob.id, crewA.members[0]]); check('crew could not check steps on a job not theirs', steps.n === 0, steps); }
{ const res = await crew.get(`/jobs/${otherCrewJob.id}`); check('crew cannot open office job page', res.status !== 200 || !res.text.includes('Payments'), res.status); }
{ const res = await crew.get('/books'); check('crew cannot open books', res.status !== 200 || !res.text.includes('Books'), res.status); }

// 5. Account takeover through the team form (the bug fixed earlier).
{ const res = await ownerA.post('/api/onboarding/team', { name: 'Victim', email: B.users.owner[0].email, role: 'office', division: A.divisions[0] });
  check('cannot invite another company\'s person and get their password link', !/\/setup\//.test(res.text) && res.status === 303, { status: res.status, loc: decodeURIComponent(res.location?.href ?? '') }); }

// 6. Sign-in: wrong passwords lock, tampered cookies fail, sign-out ends the session.
{ const victim = A.users.office?.[0]?.email ?? A.users.owner[0].email; const c = new Client();
  for (let i = 0; i < 6; i++) await c.post('/api/auth/login', { email: victim, password: 'wrong-password-' + i });
  const r = await c.post('/api/auth/login', { email: victim, password: PW });
  check('lockout after repeated wrong passwords', r.location?.search.includes('locked'), r.location?.href);
  await q("UPDATE sign_in_attempts SET failures = 0, locked_until = NULL WHERE identifier = $1", [victim]); }
{ const c = new Client(); c.cookies.set('session', 'forged' + 'A'.repeat(40)); const r = await c.get('/books'); check('forged session refused', r.status !== 200 || r.text.includes('name="password"'), r.status); }
{ const c = new Client(); await login(c, A.users.owner[0].email, PW, A.slug); const tokenBefore = c.cookies.get('session'); await c.post('/api/auth/logout', {});
  const again = new Client(); again.cookies.set('session', tokenBefore); const r = await again.get('/books'); check('signed-out session cannot be reused', r.status !== 200 || r.text.includes('name="password"'), r.status); }
{ const res = await anon.post('/api/auth/setup', { token: 'x'.repeat(43), password: 'Whatever-pass-123', confirm: 'Whatever-pass-123' }); check('made-up setup link refused', res.location?.search.includes('expired'), res.location?.href); }
{ const res = await anon.post('/api/auth/crew-link', { token: 'y'.repeat(43) }); check('made-up crew link refused', !res.location?.pathname.startsWith('/crew'), res.location?.href); }
{ const res = await anon.post('/api/pick', { token: 'z'.repeat(43), day: todayChicago(10) }); check('made-up pick link harmless', res.status < 500, res.status); }
{ const res = await anon.get('/invoice/' + 'q'.repeat(43)); check('made-up invoice link shows no invoice', res.status === 404 || !/Balance due|Paid so far/i.test(res.text), res.status); }
check('crew could not create a lead', (await q1("SELECT count(*)::int n FROM customers WHERE name = 'crew lead'")).n === 0);
check('crew could not pay or move', (await q1("SELECT count(*)::int n FROM job_payments WHERE job_id = $1 AND recorded_by = $2", [otherCrewJob.id, crewA.members[0]])).n === 0);

// 7. Injection: SQL and script payloads in every text box we post, then the app must still work and show them as text.
const payloads = ["'; DROP TABLE jobs; --", "\" OR 1=1 --", '<img src=x onerror=alert(1)>', '${7*7}{{7*7}}', '\u0000nul', 'ñandú 😀 ' + 'x'.repeat(390)];
for (const p of payloads) {
  const r = await ownerA.post('/api/jobs', { name: p, phone: '6155550000', email: 'inj@example.test', street: p, city: p, state: 'TN', zip: '37201', track: 'retail' });
  check(`injection lead ${JSON.stringify(p).slice(0, 20)} no crash`, r.status < 500, r.status);
  const s = await ownerA.get('/search?q=' + encodeURIComponent(p)); check(`injection search ${JSON.stringify(p).slice(0, 20)}`, s.status < 500 && !s.text.includes('<img src=x onerror'), s.status);
  if (r.location?.pathname.startsWith('/jobs/')) { const page = await ownerA.get(r.location.pathname); check(`injection shown as text ${JSON.stringify(p).slice(0, 20)}`, page.status === 200 && !page.text.includes('<img src=x onerror'), page.status); }
}
check('jobs table survived', (await q1('SELECT count(*)::int n FROM jobs')).n > 0);
// Extreme money values.
for (const amount of ['0', '-5', '0.001', '1e9', '999999999', '1,000,000.01', 'NaN', '12.345', ' ', '$1,000.00']) {
  const target = await q1("SELECT id FROM jobs WHERE tenant_id = $1 AND stage NOT IN ('lost') ORDER BY created_at DESC LIMIT 1", [A.tenantId]);
  const before = (await q1('SELECT count(*)::int n FROM job_payments WHERE job_id = $1', [target.id])).n;
  const r = await ownerA.post(`/api/jobs/${target.id}/payments`, { kind: 'other', method: 'cash', amount, received: todayChicago(), reference: 'edge ' + amount });
  const after = (await q1('SELECT count(*)::int n FROM job_payments WHERE job_id = $1', [target.id])).n;
  const shouldSave = ['$1,000.00'].includes(amount);
  check(`payment amount ${JSON.stringify(amount)}`, r.status < 500 && (after - before === (shouldSave ? 1 : 0)), { status: r.status, saved: after - before, loc: decodeURIComponent(r.location?.href ?? '') });
  if (shouldSave) { const row = await q1('SELECT id, amount_cents FROM job_payments WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [target.id]); check('$1,000.00 saved as 100000 cents', row.amount_cents === 100000, row); await ownerA.post(`/api/jobs/${target.id}/payments`, { action: 'void', payment: row.id }); }
}
{ const target = await q1("SELECT id FROM jobs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1", [A.tenantId]);
  const r = await ownerA.post(`/api/jobs/${target.id}/payments`, { kind: 'other', method: 'cash', amount: '5', received: todayChicago(3), reference: 'future' });
  check('payment dated in the future refused', r.location?.searchParams.get('pp'), r.location?.href); }

// 8. Security headers on pages.
{ const r = await fetch(BASE + '/login'); for (const h of ['content-security-policy', 'x-frame-options', 'x-content-type-options', 'strict-transport-security']) check(`header ${h}`, r.headers.get(h), r.headers.get(h)); 
  const c = r.headers.getSetCookie?.() ?? []; }
{ const c = new Client(); const r = await c.post('/api/auth/login', { email: A.users.owner[0].email, password: PW, tenant: A.slug }); const sc = (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { origin: BASE }, body: (() => { const f = new FormData(); f.append('email', A.users.owner[0].email); f.append('password', PW); f.append('tenant', A.slug); return f; })(), redirect: 'manual' })).headers.getSetCookie().join(';');
  check('session cookie is HttpOnly and SameSite', /httponly/i.test(sc) && /samesite=lax|samesite=strict/i.test(sc), sc.replace(/session=[^;]+/, 'session=…')); }

const failed = results.filter((r) => !r.ok);
log('attack.jsonl', { total: results.length, failed: failed.length, failures: failed });
console.log(JSON.stringify({ checks: results.length, failed: failed.length, routes: routes.length }));
await closeDb();
