// Creates the synthetic roofing companies through the app itself, the way platform staff and owners would.
import { writeFileSync } from 'node:fs';
import { Client, ENV, STATE, assert, login, param, q1, setPassword, closeDb, rng } from './lib.mjs';

const R = rng(20261221);
const PW = 'Sim-test-pass-2026!';
const FIRST = ['Alex','Jordan','Taylor','Morgan','Casey','Riley','Avery','Quinn','Jamie','Drew','Reese','Hayden','Rowan','Emerson','Parker','Logan','Cameron','Skyler','Dakota','Sage'];
const LAST = ['Hale','Brooks','Vance','Rivera','Nguyen','Okafor','Lindqvist','Patel','Moreno','Kowalski','Bennett','Fischer','Yamada','Duarte','Abbott','Sinclair','Whitfield','Castro','Ibarra','Holt'];
const name = () => `${R.pick(FIRST)} ${R.pick(LAST)}`;

const PROFILES = [
  { slug: 'sim-small-1', company: 'SIM Ridgeline Roofing (3 people)', divisions: ['roofing'], staff: { sales: 1 }, crews: [1], gp: 32, floor: 25 },
  { slug: 'sim-growing-1', company: 'SIM Summit Roofing (15 people)', divisions: ['roofing'], staff: { manager: 1, office: 1, production: 1, sales: 3 }, crews: [4, 4], gp: 35, floor: 25 },
  { slug: 'sim-established-1', company: 'SIM Keystone Exteriors (50 people)', divisions: ['roofing'], staff: { manager: 2, office: 3, production: 2, sales: 10 }, crews: [4, 4, 4, 4, 4, 4, 4, 4], gp: 38, floor: 28 },
  { slug: 'sim-large-1', company: 'SIM Titan Roofing Group (105 people)', divisions: ['roofing', 'restoration'], staff: { manager: 3, office: 5, production: 4, sales: 20 }, crews: Array(18).fill(4), gp: 40, floor: 30 },
  { slug: 'sim-multi-1', company: 'SIM Tri-State Roofing & Restoration (multi-location)', divisions: ['roofing', 'restoration'], staff: { manager: 2, office: 2, production: 2, sales: 6 }, crews: [3, 3, 3, 3], gp: 33, floor: 25 },
  { slug: 'sim-small-2', company: 'SIM Hometown Roof Repair', divisions: ['roofing'], staff: { sales: 1 }, crews: [2], gp: 30, floor: 25 },
  { slug: 'sim-small-3', company: 'SIM Blue Sky Roofing', divisions: ['roofing'], staff: { office: 1, sales: 2 }, crews: [3], gp: 34, floor: 26 },
  { slug: 'sim-growing-2', company: 'SIM Cornerstone Restoration', divisions: ['restoration', 'roofing'], staff: { manager: 1, office: 1, production: 1, sales: 4 }, crews: [3, 3], gp: 36, floor: 25 },
  { slug: 'sim-growing-3', company: 'SIM Lone Star Roofing', divisions: ['roofing'], staff: { manager: 1, office: 2, production: 1, sales: 5 }, crews: [4, 3], gp: 31, floor: 25 },
  { slug: 'sim-established-2', company: 'SIM Great Lakes Roofing', divisions: ['roofing'], staff: { manager: 2, office: 3, production: 2, sales: 12 }, crews: Array(7).fill(4), gp: 37, floor: 27 },
];

async function linkFromPage(r) {
  const m = r.text.match(/value="(http[^"]+)"/);
  assert(m, 'no link on page', { status: r.status, loc: r.location?.href, text: r.text.slice(0, 200) });
  return m[1].replace(/&amp;/g, '&');
}

// Platform admin signs in.
await setPassword(ENV.adminLink, PW).catch(() => {});
const admin = new Client('admin');
await login(admin, 'sim-admin@example.test', PW);

const companies = [];
let phoneSeq = 2000000;
const phone = () => `615${String(phoneSeq++).padStart(7, '0')}`;
const future = new Date(Date.now() + 200 * 86400000).toISOString().slice(0, 10);

// Restoration is paused for the roofing launch unless this test copy turns it on.
for (const p of PROFILES) p.divisions = p.divisions.filter((d) => d === 'roofing' || process.env.RESTORATION_ENABLED === 'on');
for (const p of PROFILES) {
  const ownerEmail = `owner@${p.slug}.example.test`;
  const r = await admin.post('/api/admin/companies', { company: p.company, slug: p.slug, ownerName: name(), ownerEmail, primary: '#16325C', secondary: '#0A0A0B', division: p.divisions });
  const link = await linkFromPage(r);
  await setPassword(link, PW);
  const tenant = await q1('SELECT id FROM tenants WHERE slug = $1', [p.slug]);
  const seats = await admin.post('/api/admin/seats', { tenant: tenant.id, seats: '200' });
  assert(seats.location?.search.includes('m=seats'), 'seat change failed', { loc: decodeURIComponent(seats.location?.href ?? '') });
  const owner = new Client(p.slug + ':owner');
  await login(owner, ownerEmail, PW);
  const co = { slug: p.slug, tenantId: tenant.id, divisions: p.divisions, gp: p.gp, floor: p.floor, users: { owner: [{ email: ownerEmail }] }, crews: {}, employees: 1 };

  for (const division of p.divisions) {
    await owner.post('/api/division', { division });
    // Price list and shingle options, pricing numbers, calendar, a carrier for insurance work.
    let s = await owner.post('/api/settings/sample-catalog', { next: '/settings/pricing' });
    assert(s.location?.search.includes('m=sample'), 'sample catalog failed', { loc: s.location?.href });
    const commission = R.pick([8, 10, 12]); const override = R.pick([0, 2, 3]);
    s = await owner.post('/api/settings/pricing-numbers', {
      gp: p.gp, floor: p.floor, commission, override, basis: 'stacked', tax: R.pick([7, 9.25, 9.75]), deposit: R.pick([25, 30, 50]),
      delivery: '175', dump: R.pick(['250', '325']), pm: '300', labor_rise_0: 8, labor_amt_0: '90', labor_rise_1: 10, labor_amt_1: '95', labor_amt_2: '100',
      drip: '0.70', ridgevent: '1.50', counter: '7', decking: '25', deadvalley: '200', layer: '10', waste_rise_0: 7, waste_rate_0: 12, waste_rate_1: 15,
      ice_eave_width: 3, ice_valley_width: 3, ice_per_pipe: 9, pipe_boots: 3,
    });
    assert(s.location?.search.includes('m=numbers'), 'pricing numbers rejected', { loc: decodeURIComponent(s.location?.href ?? '') });
    s = await owner.post('/api/calendar', { day: ['1', '2', '3', '4', '5'], per_day: String(R.int(1, 4)), lead: String(R.int(2, 5)) });
    assert(s.location?.search.includes('m=saved'), 'calendar rejected', { loc: decodeURIComponent(s.location?.href ?? '') });
    s = await owner.post('/api/settings/carriers', { name: `Sim Mutual ${division}`, email: 'claims@carrier.example.test' });
    assert(s.location?.search.includes('m=saved'), 'carrier rejected', { loc: decodeURIComponent(s.location?.href ?? '') });
  }

  // Office staff: invite through the onboarding team step, set passwords for the ones the simulation uses.
  for (const [role, n] of Object.entries(p.staff)) {
    co.users[role] = [];
    for (let i = 0; i < n; i++) {
      const email = `${role}${i + 1}@${p.slug}.example.test`;
      const div = p.divisions.length > 1 && R.chance(0.5) ? p.divisions : [p.divisions[i % p.divisions.length]];
      const r2 = await owner.post('/api/onboarding/team', { name: name(), email, phone: '', title: role, role, division: div });
      const url = await linkFromPage(r2);
      if (i < 3) { await setPassword(url, PW); co.users[role].push({ email, divisions: div }); }
      co.employees++;
    }
  }
  // Crews per division, with members (crew sign in by one-time link during the runs).
  for (const [ci, size] of p.crews.entries()) {
    const division = p.divisions[ci % p.divisions.length];
    await owner.post('/api/division', { division });
    const cname = `Crew ${ci + 1} ${division}`;
    const r3 = await owner.post('/api/crews', { action: 'save', name: cname, sub: R.chance(0.6) ? 'yes' : 'no', phone: phone(), coi: future, notes: '' });
    assert(r3.location?.search.includes('m=saved'), 'crew save failed', { loc: decodeURIComponent(r3.location?.href ?? '') });
    const crew = await q1('SELECT id FROM crews WHERE tenant_id = $1 AND name = $2', [tenant.id, cname]);
    const members = [];
    for (let k = 0; k < size; k++) {
      const r4 = await owner.post('/api/crews', { action: 'member', crew: crew.id, name: name(), phone: phone(), locale: R.chance(0.4) ? 'es' : 'en', lead: k === 0 ? '1' : '' });
      assert(r4.location?.search.includes('m=member'), 'crew member failed', { loc: decodeURIComponent(r4.location?.href ?? '') });
      co.employees++;
    }
    const ms = await (await import('./lib.mjs')).q('SELECT user_id FROM crew_members WHERE crew_id = $1', [crew.id]);
    co.crews[division] ??= [];
    co.crews[division].push({ id: crew.id, members: ms.map((m) => m.user_id) });
  }
  companies.push(co);
  console.log(`${p.slug}: ${co.employees} people, divisions ${p.divisions.join('+')}, crews ${p.crews.length}`);
}
writeFileSync(`${STATE}/companies.json`, JSON.stringify({ password: PW, companies }, null, 1));
await closeDb();
