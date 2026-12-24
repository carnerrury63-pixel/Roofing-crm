// End-to-end check of Weather on the private test copy, with a stand-in for NOAA's storm reports and the National
// Weather Service on 127.0.0.1:3198. Gives the test company's addresses map points around Nashville first.
// Run: node weather-sim.mjs
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { STATE, Client, q, q1, closeDb, login } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1');
const other = companies.find((c) => c.slug === 'sim-small-1');
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };
const NASH = { lat: 36.1627, lon: -86.7816 };

// Map points: this company's addresses spread around Nashville; one job sits right where the big hail hit.
await q(`UPDATE properties SET latitude = $2 + (random() - 0.5) * 0.5, longitude = $3 + (random() - 0.5) * 0.6
          WHERE tenant_id = $1 AND latitude IS NULL`, [co.tenantId, NASH.lat, NASH.lon]);
const target = await q1(`SELECT j.id, c.name, p.id AS pid FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
                          WHERE j.tenant_id = $1 AND j.stage <> 'lost' ORDER BY j.created_at DESC LIMIT 1`, [co.tenantId]);
await q('UPDATE properties SET latitude = 35.9600, longitude = -86.8700 WHERE id = $1', [target.pid]);
// Another company's job at the same spot must never show up here.
const theirs = await q1(`SELECT j.id, c.name, p.id AS pid FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
                          WHERE j.tenant_id = $1 LIMIT 1`, [other.tenantId]);
await q('UPDATE properties SET latitude = 35.9601, longitude = -86.8701 WHERE id = $1', [theirs.pid]);
// An install in two days, right there.
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const plus = (n) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
await q('UPDATE jobs SET install_date = $2 WHERE id = $1', [target.id, plus(2)]);

const tag = 'X';
const hailToday = `Time,Size,Location,County,State,Lat,Lon,Comments
2135,175,2 S Franklin${tag},Williamson,TN,35.9650,-86.8650,Golf ball hail, roofs damaged. (OHX)
2150,100,Antioch${tag},Davidson,TN,36.0600,-86.6700,
2200,300,Far Away${tag},Cook,IL,41.8800,-87.6300,Should be filtered out`;
const windToday = `Time,Speed,Location,County,State,Lat,Lon,Comments
2210,65,Brentwood${tag},Williamson,TN,36.0300,-86.7800,Trees down`;
const periods = Array.from({ length: 14 }, (_, i) => {
  const date = plus(Math.floor(i / 2));
  const dayTime = i % 2 === 0;
  const stormy = date === plus(2);
  return { name: `P${i}`, startTime: `${date}T${dayTime ? '06' : '18'}:00:00-06:00`, isDaytime: dayTime, temperature: dayTime ? 58 : 41,
    windSpeed: stormy ? '15 to 30 mph' : '5 mph', shortForecast: stormy ? 'Showers And Thunderstorms' : 'Sunny',
    probabilityOfPrecipitation: { value: stormy ? 80 : 5 } };
});
const fake = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type }); res.end(body); };
  if (!/RooferPrime/.test(req.headers['user-agent'] ?? '')) return send(403, 'text/plain', 'needs a user agent');
  if (u.pathname === '/spc/today_filtered_hail.csv') return send(200, 'text/csv', hailToday);
  if (u.pathname === '/spc/today_filtered_wind.csv') return send(200, 'text/csv', windToday);
  if (u.pathname.startsWith('/spc/')) return send(200, 'text/csv', 'Time,Size,Location,County,State,Lat,Lon,Comments\n');
  if (u.pathname.startsWith('/nws/points/')) return send(200, 'application/json', JSON.stringify({ properties: { forecast: 'http://127.0.0.1:3198/nws/gridpoints/OHX/50,50/forecast' } }));
  if (u.pathname === '/nws/gridpoints/OHX/50,50/forecast') return send(200, 'application/json', JSON.stringify({ properties: { periods } }));
  send(404, 'text/plain', '');
});
await new Promise((ok) => fake.listen(3198, '127.0.0.1', ok));

try {
  const o = new Client('owner');
  await login(o, co.users.owner[0].email, PW);
  await o.post('/api/division', { division: 'roofing', next: '/' });
  let r = await o.get('/home');
  check('Weather is in the menu', /href="\/weather"/.test(r.text));
  check('Weather is on the phone bottom bar', /<nav class="tabbar"[\s\S]*?href="\/weather"/.test(r.text));

  r = await o.get('/weather?days=1&near=50&kind=hail');
  check('Weather opens', r.status === 200, r.status);
  check('lists nearby hail with roofer sizes', r.text.includes(`2 S Franklin${tag}`) && r.text.includes('1.75&quot; (golf ball)') && r.text.includes(`Antioch${tag}`));
  check('keeps the comment that has commas', r.text.includes('Golf ball hail, roofs damaged.'));
  check('leaves out storms far away', !r.text.includes(`Far Away${tag}`));
  const plain = r.text.replace(/<!-- -->/g, '');
  check('says how many and the biggest', /<strong>2<\/strong> hail reports/.test(plain) && /Biggest hail: 1.75/.test(plain));
  check('no "Canvass here" for a company without PrimeCanvas', !/\/canvass\?at=/.test(r.text));
  await q("INSERT INTO tenant_features (tenant_id, feature) VALUES ($1, 'prime_canvas') ON CONFLICT DO NOTHING", [co.tenantId]);
  r = await o.get('/weather?days=1&near=50&kind=hail');
  check('shows your job near the hail, linked', r.text.includes(`/jobs/${target.id}`) && r.text.includes(target.name.replace(/&/g, '&amp;').replace(/'/g, '&#x27;')));
  check("never shows another company's job", !r.text.includes(`/jobs/${theirs.id}`));
  check('"Canvass here" opens PrimeCanvas at the spot', /\/canvass\?at=35\.9650,-86\.8650&amp;label=/.test(r.text));
  const canvass = await o.get('/canvass?at=35.9650,-86.8650&label=Hail');
  check('PrimeCanvas opens at that spot', canvass.status === 200 && canvass.text.includes('35.965'), canvass.status);
  const bad = await o.get('/canvass?at=999,abc&label=x');
  check('PrimeCanvas ignores a bad spot', bad.status === 200);

  r = await o.get('/weather?days=1&near=50&kind=wind');
  check('wind reports show in mph', r.text.includes(`Brentwood${tag}`) && /Wind 65 mph/.test(r.text) && !r.text.includes(`Antioch${tag}`));
  r = await o.get('/weather?days=1&near=250&kind=all');
  check('both kinds together', r.text.includes(`Brentwood${tag}`) && r.text.includes(`Antioch${tag}`));
  r = await o.get('/weather?days=7&near=25&kind=hail');
  check('7 days and 25 miles work', r.status === 200 && r.text.includes(`2 S Franklin${tag}`));
  r = await o.get('/weather?days=9999&near=abc&kind=<script>');
  check('odd choices fall back safely', r.status === 200 && !r.text.includes('<script>alert'));

  r = await o.get('/weather?tab=installs');
  check('install days show the forecast', r.status === 200 && r.text.includes(`/jobs/${target.id}`) && /Showers And Thunderstorms/.test(r.text));
  check('a risky install day is flagged', /Heads up: (<!-- -->)?80% chance of rain, wind to 30 mph, storms/.test(r.text), r.text.match(/Heads up.{0,80}/)?.[0]);

  const sales = new Client('sales');
  await login(sales, co.users.sales[0].email, PW);
  r = await sales.get('/weather');
  check('a salesperson can open Weather', r.status === 200);
  const anon = await new Client().get('/weather');
  check('signed out can\'t open Weather', anon.status === 307 || anon.status === 303, anon.status);
  const csp = await fetch('http://localhost:3140/weather', { headers: { cookie: o.cookieHeader() }, redirect: 'manual' });
  check('map squares allowed only from USGS on this page', /connect-src 'self' https:\/\/basemap\.nationalmap\.gov/.test(csp.headers.get('content-security-policy') ?? ''));
} catch (e) {
  check('run finished', false, e.stack);
} finally {
  await q("DELETE FROM tenant_features WHERE tenant_id = $1 AND feature = 'prime_canvas'", [co.tenantId]).catch(() => {});
  fake.close();
  await closeDb();
}
const badOnes = results.filter((x) => !x.ok);
for (const x of results) console.log(`${x.ok ? 'PASS' : 'FAIL'} ${x.name}${x.ok ? '' : ` ${JSON.stringify(x.extra)?.slice(0, 400)}`}`);
console.log(`\n${results.length - badOnes.length}/${results.length} passed`);
process.exit(badOnes.length ? 1 : 0);
