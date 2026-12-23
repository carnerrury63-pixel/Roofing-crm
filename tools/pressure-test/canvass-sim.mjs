// PrimeCanvas end to end in a real phone-size browser: the switch, two-tap outcomes, no signal, booking,
// do not knock, territories, roles and company walls. Needs env.mjs started with CANVASS_MAP_STANDIN and setup-companies.mjs done.
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { STATE, BASE, Client, login, q, q1, closeDb, log } from './lib.mjs';
import { server, state, CENTER } from './map-standin.mjs';

await new Promise((r) => server.listen(3198, '127.0.0.1', r).on('error', r));
const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1'), other = companies.find((c) => c.slug === 'sim-growing-3');
const checks = []; const check = (name, ok, extra) => { checks.push({ name, ok: Boolean(ok) }); console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(extra ?? '')); };
const J = (c, path, body, o = {}) => c.req('POST', path, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, ...o });
const as = async (email) => { const c = new Client(email); await login(c, email, PW); return c; };
const SHOTS = process.env.SHOTS;

const admin = await as('sim-admin@example.test');
const repMail = co.users.sales[0].email, mgrMail = co.users.manager[0].email;
await admin.post('/api/admin/features', { tenant: co.tenantId, feature: 'prime_canvas', on: '0' });
const rep = await as(repMail);
check('off: page sends the rep home', (await rep.get('/canvass')).status === 307);
check('off: routes say not found', (await rep.get('/api/canvass/doors?in=-87,36,-86,37')).status === 404);
check('a company owner cannot turn it on', (await (await as(co.users.owner[0].email)).post('/api/admin/features', { tenant: co.tenantId, feature: 'prime_canvas', on: '1' })).status === 404);
await admin.post('/api/admin/features', { tenant: co.tenantId, feature: 'prime_canvas', on: '1' });
check('on: page opens', (await rep.get('/canvass')).status === 200);
check('on: menu link shows', (await rep.get('/more')).text.includes('href="/canvass"'));
for (const role of ['office', 'production']) check(`${role} is kept out`, (await (await as(co.users[role][0].email)).get('/canvass')).status === 307);
const stranger = await as(other.users.sales[0].email);
check('another company stays off', (await stranger.get('/canvass')).status === 307);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function phone(email, size = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, firstTime = false) {
  const ctx = await browser.createBrowserContext();
  await ctx.overridePermissions(BASE, ['geolocation']);
  const page = await ctx.newPage(); await page.setViewport(size);
  await page.setGeolocation({ latitude: CENTER.lat, longitude: CENTER.lon, accuracy: 8 });
  page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|502|basemap\.nationalmap\.gov|ERR_FAILED|tnmap\.tn\.gov|ERR_TUNNEL/.test(m.text())) page.errors.push(m.text()); });
  await page.goto(BASE + '/login'); await page.type('input[name=email]', email); await page.type('input[name=password]', PW);
  await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);
  if (!firstTime) await page.evaluate((k, v) => localStorage.setItem(k, v), `canvass:view:${co.tenantId}`, JSON.stringify({ ...CENTER, zoom: 18 }));
  await page.goto(BASE + '/canvass', { waitUntil: state.allDown ? 'load' : 'networkidle0' }); await new Promise((r) => setTimeout(r, 2500));
  return page;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (page, n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null);
/** Taps where a home is drawn: the map opens centered on CENTER at zoom 18. */
const R = 6378137, RAD = Math.PI / 180;
const { HOMES } = await import('./map-standin.mjs');
const cx = R * CENTER.lon * RAD, cy = R * Math.log(Math.tan(Math.PI / 4 + (CENTER.lat * RAD) / 2));
async function tapHome(page, h) {
  // The map slides as doors open, so start each tap from the same view.
  await page.evaluate((k, v) => localStorage.setItem(k, v), `canvass:view:${co.tenantId}`, JSON.stringify({ ...CENTER, zoom: 18 }));
  if (!page.offline) { await page.goto(BASE + '/canvass', { waitUntil: 'networkidle0' }); await wait(1800); }
  const b = await page.$eval('.cv-canvas', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const k = (512 * 2 ** 18) / (2 * Math.PI * R);
  await page.mouse.click(b.x + (h.x - cx) * k, b.y - (h.y - cy) * k); await wait(350);
}
const press = async (page, text) => {
  const done = await page.evaluate((t) => { const all = [...document.querySelectorAll('.cv button, .cv a')].map((b) => [b, b.textContent.replace(/^[^A-Za-z]+/, '').replace(/^[IA](?=[A-Z])/, '').trim()]); const el = (all.find(([, x]) => x === t) ?? all.find(([, x]) => x.startsWith(t)))?.[0]; el?.click(); return Boolean(el); }, text);
  await wait(450); return done;
};
const heading = (page) => page.$eval('.cv-sheet h2', (e) => e.childNodes[0].textContent).catch(() => null);
const k18 = (512 * 2 ** 18) / (2 * Math.PI * R);
/** Homes clear of the buttons on a phone screen. */
const visible = HOMES.filter((h) => { const x = (h.x - cx) * k18, y = -(h.y - cy) * k18; return Math.abs(x) < 160 && y > -200 && y < 270 && !(x > 90 && y > 180) && !h.unit; });
const name = (h) => `${h.n} ${h.street.toLowerCase().replace(/\b[a-z]/g, (m) => m.toUpperCase())}`;
const saved = (h) => q(`SELECT v.* FROM canvass_visits v JOIN canvass_doors d ON d.id = v.door_id WHERE d.tenant_id = $1 AND d.address = $2 ORDER BY v.received_at, v.happened_at`, [co.tenantId, name(h)]);

// Someone's very first visit, with no company history: it goes to where they are, and shows ground and house numbers
// even while the sharp-photo service is down.
state.sharpDown = true;
const first = await phone(repMail, undefined, true); await wait(3500); await shot(first, '0-first-visit');
const seenAt = await first.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), `canvass:view:${co.tenantId}`);
check('first visit: opens where the person is, close in', seenAt?.zoom >= 17 && Math.abs(seenAt.lat - CENTER.lat) < 0.001, seenAt);
const { default: sharp } = await import('sharp');
const pixel = async (p) => { const b = await p.screenshot(); const { data, info } = await sharp(b).removeAlpha().raw().toBuffer({ resolveWithObject: true }); const i = (Math.floor(info.height * 0.45) * info.width + Math.floor(info.width * 0.3)) * 3; return [data[i], data[i + 1], data[i + 2]]; };
const px = await pixel(first);
check('sharp photos down: the backup photos show', px[2] > px[0] + 25, px);
state.sharpDown = false; await first.close();
state.allDown = true;
const dark = await phone(mgrMail); await wait(9000); await shot(dark, '0-pictures-down');
check('all pictures down: it says so', (await dark.$$eval('.cv-toast', (e) => e.map((x) => x.textContent).join(' '))).includes("aren't loading"));
state.allDown = false; await dark.close();
const page = await phone(repMail);
await shot(page, '1-map');
check('the map loads with no script errors', page.errors.length === 0, page.errors);
const [h1, h2, h3, h4] = visible;
await tapHome(page, h1);
check('tapping a house opens its address', (await heading(page)) === name(h1), { got: await heading(page), want: name(h1) });
await shot(page, '2-door');
await press(page, 'Not home'); await wait(900);
check('two taps save a door', (await saved(h1)).length === 1 && (await saved(h1))[0].outcome === 'not_home');
check('no location is kept before starting', (await saved(h1))[0]?.latitude === null);
await shot(page, '3-left');
await press(page, 'Left a door hanger'); await wait(900);
check('what was left is added, not counted as another knock', (await saved(h1)).at(-1)?.left_info === 'door_hanger' && (await saved(h1)).at(-1)?.corrects !== null);

await press(page, 'Start canvassing'); await shot(page, '4-start'); await press(page, 'Start'); await wait(1500);
check('starting runs a session', (await q1('SELECT count(*)::int AS n FROM canvass_sessions WHERE tenant_id = $1 AND ended_at IS NULL', [co.tenantId])).n === 1);

// No signal: record, close the app, open it again with signal.
await page.evaluate((k, v) => localStorage.setItem(k, v), `canvass:view:${co.tenantId}`, JSON.stringify({ ...CENTER, zoom: 18 }));
await page.goto(BASE + '/canvass', { waitUntil: 'networkidle0' }); await wait(2500);
await page.setOfflineMode(true); page.offline = true;
await tapHome(page, h2); const offlineName = await heading(page);
await press(page, 'Not interested'); await press(page, 'Done'); await wait(400);
check('no signal: the door is kept on the phone', (await page.$eval('.cv-wait', (e) => e.textContent).catch(() => '')).includes('1 waiting'));
await shot(page, '5-offline');
check('no signal: nothing reached the server', (await saved(h2)).length === 0);
await page.setOfflineMode(false); page.offline = false; await page.goto(BASE + '/canvass', { waitUntil: 'networkidle0' }); await wait(2500);
check('signal back after closing the app: it sends by itself, once', (await saved(h2)).length === 1 && offlineName === name(h2), await saved(h2));
check('location is kept while canvassing', Number.isFinite((await saved(h2))[0]?.latitude));

// The same request twice, and a wrong page's request.
const v = { id: crypto.randomUUID(), door: { address: name(h3), city: 'Mount Juliet', state: 'TN', zip: '37122', latitude: CENTER.lat, longitude: CENTER.lon + 0.004 }, outcome: 'not_home', happenedAt: new Date().toISOString() };
await Promise.all([1, 2, 3, 4, 5].map(() => J(rep, '/api/canvass/visits', { visits: [v] })));
check('five copies at once save one visit', (await q1('SELECT count(*)::int AS n FROM canvass_visits WHERE id = $1', [v.id])).n === 1);
check('a request from another site is refused', (await J(rep, '/api/canvass/visits', { visits: [v] }, { origin: 'https://evil.example' })).status === 403);

// Booking an inspection from the door.
await tapHome(page, h4); await press(page, 'Inspection');
await page.type('.cv-form input[name=name]', 'Dana Testhome'); await page.type('.cv-form input[name=phone]', '6155550188');
await page.evaluate(() => { const t = document.querySelector('.cv-form input[name=start]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(t, '23:15'); t.dispatchEvent(new Event('input', { bubbles: true })); });
await shot(page, '6-book');
await press(page, 'Book inspection'); await wait(1500); await shot(page, '7-booked');
const job = await q1(`SELECT j.id, j.source, j.lead_origin, c.name, (SELECT count(*)::int FROM appointments a WHERE a.job_id = j.id AND a.kind = 'inspection') AS n
  FROM canvass_doors d JOIN jobs j ON j.id = d.job_id JOIN customers c ON c.id = j.customer_id WHERE d.tenant_id = $1 AND d.address = $2`, [co.tenantId, name(h4)]);
check('one form makes the customer, job and inspection', job?.name === 'Dana Testhome' && job.n === 1 && job.source === 'Door knocking', job);
check('the job opens', (await rep.get(`/jobs/${job?.id}`)).status === 200);
check('it is on My leads', (await rep.get('/canvass/leads')).text.includes('Dana Testhome'));
await page.goto(BASE + '/canvass', { waitUntil: 'networkidle0' }); await wait(2500); await shot(page, '8-worked');

// Another rep at the same door, and do not knock.
const rep2 = await as(co.users.sales[1].email);
const seen = JSON.parse((await rep2.get('/api/canvass/doors?in=-86.6,36.1,-86.4,36.3&zips=37122')).text);
const theirs = seen.doors.find((d) => d.address === name(h4));
check('another rep sees the door is taken, without the job or the name', theirs?.hasJob && theirs.jobId === null && !JSON.stringify(seen).includes('Dana'));
check('another rep cannot open the job', (await rep2.get(`/jobs/${job?.id}`)).status !== 200);
const again = await J(rep2, '/api/canvass/lead', { visit: { ...v, id: crypto.randomUUID(), door: { ...v.door, address: name(h4), latitude: theirs?.latitude, longitude: theirs?.longitude } }, name: 'Someone Else', city: 'Mount Juliet', state: 'TN', zip: '37122', track: 'retail' });
check('another rep cannot make a second lead there', again.status === 422, again.text);
await tapHome(page, h1); await press(page, 'Do not knock'); await press(page, 'Do not knock'); await wait(1000);
const dnk = await q1('SELECT id, status FROM canvass_doors WHERE tenant_id = $1 AND address = $2', [co.tenantId, name(h1)]);
check('do not knock is saved', dnk.status === 'do_not_knock', dnk);
check('a rep cannot clear it', (await J(rep, '/api/canvass/clear', { door: dnk.id, reason: 'I want to knock it' })).status === 404);
const mgr = await as(mgrMail);
check('a manager needs a reason', (await J(mgr, '/api/canvass/clear', { door: dnk.id, reason: '' })).status === 422);

// Territories, drawn on a desktop.
const desk = await phone(mgrMail, { width: 1440, height: 900 });
await press(desk, 'Territories'); await press(desk, 'Draw a territory');
for (const [x, y] of [[350, 250], [900, 250], [900, 700], [350, 700]]) { await desk.mouse.click(x, y); await wait(350); }
await shot(desk, '9-draw');
await press(desk, 'Next'); await desk.type('.cv-sheet input', 'Oak Ridge'); await desk.click('.cv-people input'); await press(desk, 'Save territory'); await wait(2000);
await shot(desk, '10-territory');
const t = await q1('SELECT id, known_doors FROM canvass_territories WHERE tenant_id = $1 AND archived_at IS NULL', [co.tenantId]);
check('a drawn territory saves with its count of homes', t?.known_doors === 5, t);
check('desktop has no script errors', desk.errors.length === 0, desk.errors);
check('a rep cannot save a territory', (await J(rep, '/api/canvass/territories', { action: 'save', name: 'X', ring: [[-86.5, 36.2], [-86.49, 36.2], [-86.49, 36.21]], people: [] })).status === 404);
for (const p of ['/canvass/board', '/canvass/board?p=today&by=leads', '/canvass/me', '/canvass/follow-ups', '/canvass/follow-ups?all=1', '/canvass/leads']) check(`${p} opens`, (await mgr.get(p)).status === 200);
await page.goto(BASE + '/canvass/board?p=today', { waitUntil: 'networkidle0' }); await shot(page, '11-board');
check('nothing is wider than the phone', (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1);
await desk.goto(BASE + '/canvass/board?p=today', { waitUntil: 'networkidle0' }); await shot(desk, '12-board-desktop');

// Company walls: turned on for another company, it still sees nothing of the first.
await admin.post('/api/admin/features', { tenant: other.tenantId, feature: 'prime_canvas', on: '1' });
const peek = JSON.parse((await stranger.get('/api/canvass/doors?in=-86.6,36.1,-86.4,36.3&zips=37122')).text);
check('another company sees none of these doors', peek.doors.length === 0 && peek.jobs.length === 0);
check('another company cannot read a door by its id', JSON.parse((await stranger.get(`/api/canvass/door/${dnk.id}`)).text).visits.length === 0);
const otherMgr = await as(other.users.manager[0].email);
check('another company cannot clear a door by its id', (await J(otherMgr, '/api/canvass/clear', { door: dnk.id, reason: 'trying to break in' })).status === 422);
check('another company cannot remove a territory by its id', (await J(otherMgr, '/api/canvass/territories', { action: 'remove', id: t?.id })).status === 422);
check('signed out gets nothing', (await new Client().get('/api/canvass/doors?in=-87,36,-86,37')).status === 404);

// Junk never crashes it.
const junk = [null, [], 'x', { visits: 'x' }, { visits: [null, 5, {}] }, { visits: [{ id: v.id }] }, { visits: [{ ...v, id: crypto.randomUUID(), door: null }] }, { visits: [{ ...v, id: crypto.randomUUID(), position: { latitude: 'a' } }] }, { visits: [{ ...v, id: crypto.randomUUID(), note: 5, leftInfo: {}, followUpOn: [] }] }, { visits: [{ ...v, id: crypto.randomUUID(), outcome: 'constructor' }] }];
const codes = []; for (const b of junk) codes.push((await J(rep, '/api/canvass/visits', b)).status);
for (const b of [{ visit: {} }, { visit: { ...v, id: 'x' }, name: 'A' }, { visit: v, book: { kind: 'x' } }]) codes.push((await J(rep, '/api/canvass/lead', b)).status);
for (const p of ['/api/canvass/doors', '/api/canvass/doors?in=a,b,c,d', '/api/canvass/homes?x=-1&y=2', '/api/canvass/homes', '/api/canvass/map/state/99/1/1', '/api/canvass/map/constructor/1/1/1', '/api/canvass/door/x', "/api/canvass/doors?in=-87,36,-86,37&zips=';DROP TABLE jobs"]) codes.push((await rep.get(p)).status);
check('junk never causes a server error', codes.every((c) => c < 500), codes);
state.listDown = true;
check('address list down: a clear message, not a crash', (await rep.get('/api/canvass/homes?x=17000&y=25700')).text.includes('house number list'));
state.listDown = false;

await browser.close(); server.close();
const bad = checks.filter((c) => !c.ok);
console.log(`${checks.length - bad.length}/${checks.length} passed`);
log('canvass.jsonl', { checked: checks.length, bad });
await closeDb(); process.exit(bad.length ? 1 : 0);
