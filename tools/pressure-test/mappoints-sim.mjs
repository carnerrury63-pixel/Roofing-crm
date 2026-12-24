// End-to-end check of filling in map points for job addresses (stand-in US Census lookup on 127.0.0.1:3198) and
// the Weather panel on Home (stand-in National Weather Service). Uses the small test company.
// Run: node mappoints-sim.mjs
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { STATE, BASE, Client, q, q1, closeDb, login } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-small-1');
const big = companies.find((c) => c.slug === 'sim-growing-1');
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Start clean: this company's addresses have no map points; one address the lookup can't find.
await q('UPDATE properties SET latitude = NULL, longitude = NULL, map_point_tried_at = NULL, map_point_result = NULL WHERE tenant_id = $1', [co.tenantId]);
const lost = await q1('SELECT id FROM properties WHERE tenant_id = $1 ORDER BY created_at LIMIT 1', [co.tenantId]);
await q("UPDATE properties SET street = '1 Nowhere Rd' WHERE id = $1", [lost.id]);
const bigBefore = (await q1('SELECT count(latitude)::int n FROM properties WHERE tenant_id = $1', [big.tenantId])).n;
const total = (await q1('SELECT count(*)::int n FROM properties p JOIN jobs j ON j.property_id = p.id WHERE p.tenant_id = $1', [co.tenantId])).n;
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const plus = (n) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const job = await q1("SELECT id FROM jobs WHERE tenant_id = $1 AND stage <> 'lost' ORDER BY created_at DESC LIMIT 1", [co.tenantId]);
await q('UPDATE jobs SET install_date = $2 WHERE id = $1', [job.id, plus(1)]);

let lookups = 0;
const seen = new Set();
const periods = Array.from({ length: 14 }, (_, i) => {
  const date = plus(Math.floor(i / 2));
  const wet = date === plus(1);
  return { name: 'P', startTime: `${date}T${i % 2 ? '18' : '06'}:00:00-06:00`, isDaytime: i % 2 === 0, temperature: i % 2 ? 40 : 61,
    windSpeed: '5 to 10 mph', shortForecast: wet ? 'Rain Likely' : 'Mostly Sunny', probabilityOfPrecipitation: { value: wet ? 70 : 10 } };
});
const fake = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/census/locations/onelineaddress') {
    lookups++;
    const a = u.searchParams.get('address') ?? '';
    seen.add(a);
    if (u.searchParams.get('benchmark') !== 'Public_AR_Current' || u.searchParams.get('format') !== 'json') return json({});
    if (/Nowhere/.test(a)) return json({ result: { addressMatches: [] } });
    const h = [...a].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 100000, 7);
    return json({ result: { addressMatches: [{ coordinates: { x: -86.78 + (h % 100) / 400, y: 36.16 + ((h / 100) % 100) / 400 } }] } });
  }
  if (u.pathname.startsWith('/nws/points/')) return json({ properties: { forecast: 'http://127.0.0.1:3198/nws/gridpoints/OHX/9,9/forecast' } });
  if (u.pathname === '/nws/gridpoints/OHX/9,9/forecast') return json({ properties: { periods } });
  if (u.pathname.startsWith('/spc/')) { res.writeHead(200, { 'content-type': 'text/csv' }); return res.end('Time,Size,Location,County,State,Lat,Lon,Comments\n'); }
  res.writeHead(404); res.end();
});
await new Promise((ok) => fake.listen(3198, '127.0.0.1', ok));

try {
  const o = new Client('owner');
  await login(o, co.users.owner[0].email, PW);
  await o.post('/api/division', { division: 'roofing', next: '/' });

  let r = await o.get('/weather');
  check('Weather says addresses are being put on the map', /Putting \d+ job address/.test(r.text.replace(/<!-- -->/g, '')), r.status);
  for (let i = 0; i < 60; i++) {
    await sleep(1200);
    const left = (await q1("SELECT count(*)::int n FROM properties WHERE tenant_id = $1 AND latitude IS NULL AND map_point_result IS DISTINCT FROM 'not_found'", [co.tenantId])).n;
    if (left === 0) break;
    await o.get('/weather');
  }
  const after = await q1("SELECT count(latitude)::int found, count(*) FILTER (WHERE map_point_result = 'not_found')::int nf FROM properties WHERE tenant_id = $1", [co.tenantId]);
  check('every findable address got a map point', after.found >= total - 1, { after, total });
  check("an address the lookup can't find is marked, not guessed", after.nf === 1 && (await q1('SELECT latitude, map_point_result FROM properties WHERE id = $1', [lost.id])).map_point_result === 'not_found');
  check('the lookup gets the full address', [...seen].some((a) => /, TN \d{5}$/.test(a) || /, TN$/.test(a)), [...seen].slice(0, 2));
  const n1 = lookups;
  await o.get('/weather'); await sleep(1500);
  check("finished addresses aren't looked up again", lookups === n1, { before: n1, after: lookups });
  check("another company's addresses aren't touched", (await q1('SELECT count(latitude)::int n FROM properties WHERE tenant_id = $1', [big.tenantId])).n === bigBefore);
  r = await o.get('/weather');
  check('Weather now works by distance', !/Putting \d+ job address/.test(r.text) && /within 50 miles/.test(r.text.replace(/<!-- -->/g, '')));

  // Home: the Weather panel.
  r = await o.get('/home');
  const home = r.text.replace(/<!-- -->/g, '');
  check('Home has the Weather panel', /home-wx/.test(home) && /Open Weather/.test(home));
  check("Home shows today's weather", /61°/.test(home) && /Mostly Sunny/.test(home), home.match(/home-wx-now.{0,200}/)?.[0]);
  check('Home flags a rainy install day', /(has|have) a weather heads-up/.test(home) && home.includes(`/jobs/${job.id}`) && /70% chance of rain/.test(home));
  const sales = new Client('sales');
  await login(sales, co.users.sales[0].email, PW);
  r = await sales.get('/home');
  check('a salesperson sees the panel too', r.status === 200 && /home-wx/.test(r.text));

  // A new job gets its map point right away.
  r = await o.post('/api/jobs', { origin: 'company', name: 'Map Point Tester', phone: '6155550190', email: '', street: '77 New Map St', city: 'Nashville', state: 'TN', zip: '37203', track: 'retail', source: 'web', locale: 'en', rep: '' });
  const nid = r.location?.pathname.split('/')[2];
  let pt = null;
  for (let i = 0; i < 10 && !pt?.latitude; i++) { await sleep(700); pt = await q1('SELECT p.latitude FROM jobs j JOIN properties p ON p.id = j.property_id WHERE j.id = $1', [nid]); }
  check('a new job gets its map point within seconds', pt?.latitude != null, pt);

  // The regular run does it too.
  await q("UPDATE properties SET latitude = NULL, longitude = NULL, map_point_result = NULL, map_point_tried_at = NULL WHERE id = (SELECT property_id FROM jobs WHERE id = $1)", [nid]);
  const cr = await fetch(`${BASE}/api/cron/outbox`, { headers: { authorization: 'Bearer sim-cron-secret' } });
  const cj = await cr.json().catch(() => ({}));
  check('the regular run fills in map points', cr.status === 200 && cj.mapPoints?.found >= 1, { status: cr.status, cj });
  const unauth = await fetch(`${BASE}/api/cron/outbox`);
  check('the regular run needs its secret', unauth.status === 401, unauth.status);
} catch (e) {
  check('run finished', false, e.stack);
} finally {
  fake.close();
  await closeDb();
}
const bad = results.filter((x) => !x.ok);
for (const x of results) console.log(`${x.ok ? 'PASS' : 'FAIL'} ${x.name}${x.ok ? '' : ` ${JSON.stringify(x.extra)?.slice(0, 400)}`}`);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
