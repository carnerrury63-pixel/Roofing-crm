// Randomized end-to-end job runs against the isolated test copy, through the app's real web routes.
// Every action goes over HTTP as a signed-in person; the database is only read to check results.
// Usage: node sim/run.mjs --target 1000 [--seed N] [--max-minutes M]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Client, STATE, AssertionError, assert, login, q, q1, todayChicago, rng, log, closeDb, timings } from './lib.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => a.startsWith('--') ? [a.slice(2), all[i + 1]] : null).filter(Boolean));
const TARGET = Number(args.target ?? 1000);
const MAX_MS = Number(args['max-minutes'] ?? 9) * 60000;
const CK = `${STATE}/checkpoint.json`;
const ck = existsSync(CK) ? JSON.parse(readFileSync(CK, 'utf8')) : { totalRuns: 0, consecutive: 0, failures: 0, seed: 1, bestStreak: 0, coverage: {} };
const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const started = Date.now();
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCjRRRXzZ9mFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQB//9k=', 'base64');
const PNG = readFileSync(new URL('./fixtures/signature.png', import.meta.url));
const file = (bytes, type, name) => new File([bytes], name, { type });

const sessions = new Map(); // email -> Client
async function as(email, tenant) {
  let c = sessions.get(email);
  if (!c) { c = new Client(email); await login(c, email, PW, tenant); sessions.set(email, c); }
  return c;
}
async function inDivision(c, division) {
  const r = await c.post('/api/division', { division, next: '/' });
  assert(r.status === 303 && !r.location.search.includes('denied'), 'division switch denied', { division, loc: r.location?.href });
}
const DEFAULT_RULES = { overrideRoles: ['owner', 'manager'], overridableStages: ['ready', 'claim_filed', 'closed'], repDiscount: 'floor', repDiscountMaxPct: 10, belowFloorRoles: ['owner', 'manager'], creditRoles: ['owner', 'manager'], refundRoles: ['owner', 'manager'], overpayment: 'confirm' };
async function rulesOf(tenantId) {
  const row = await q1('SELECT approval_rules FROM tenant_settings WHERE tenant_id = $1', [tenantId]);
  return { ...DEFAULT_RULES, ...(row?.approval_rules ?? {}) };
}
async function roleOf(email, tenantId) {
  return (await q1('SELECT m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1 AND m.tenant_id = $2', [email, tenantId])).role;
}
const cover = (k) => { ck.coverage[k] = (ck.coverage[k] ?? 0) + 1; };
const ok303 = (r, path) => r.status === 303 && (path ? r.location.pathname.startsWith(path) : true);
const qp = (r, k) => r.location?.searchParams.get(k);

// ---------- independent money math, written from the business rules, not from the app's code ----------
function band(bands, rise) { return bands.find((b) => b.maxRise === null || rise <= b.maxRise); }
function ceilDiv(a, per) { return a <= 0 ? 0 : Math.ceil(a / per - 1e-9); }
function descCoverage(role, d) {
  d = d.toUpperCase();
  const lf = /(\d+(?:\.\d+)?)\s*LF\b/.exec(d); const ft = /(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*")?/.exec(d); const sq = /(\d+(?:\.\d+)?)\s*SQ\b/.exec(d);
  const feet = lf ? Number(lf[1]) : ft ? Number(ft[1]) + (ft[2] ? Number(ft[2]) / 12 : 0) : null;
  if (['starter', 'hipRidge', 'ridgeVent'].includes(role)) return feet > 0 ? feet : null;
  if (role === 'underlayment') return sq ? Number(sq[1]) : null;
  if (role === 'iceWater') return sq ? Number(sq[1]) * 100 : null;
  return null;
}
function expectQuote(m, s, option, items) {
  const rise = Number(m.pitch.split('/')[0]);
  const waste = band(s.wasteByPitch, rise).rate;
  const orderSq = Math.round(m.squares * (1 + waste) * 100) / 100;
  const perim = m.eave + m.rake; const cap = m.ridge + m.hip; const vent = m.ridge; // vent on ridges only, never box vents
  const ice = (s.rules.iceWaterAtEaves ? m.eave * s.rules.iceWaterEaveWidthFt : 0) + m.valley * s.rules.iceWaterValleyWidthFt + m.penetrations * s.rules.iceWaterSqftPerPenetration;
  const amounts = { field: orderSq, starter: perim, hipRidge: cap, underlayment: orderSq, iceWater: ice, dripEdge: perim, ridgeVent: vent, nails: orderSq };
  const settingsPer = { field: s.coverage.fieldSquaresPerUnit, starter: s.coverage.starterFtPerUnit, hipRidge: s.coverage.hipRidgeFtPerUnit, underlayment: s.coverage.underlaymentSquaresPerUnit, iceWater: s.coverage.iceWaterSqftPerUnit, dripEdge: s.coverage.dripEdgeFtPerUnit, ridgeVent: s.coverage.ridgeVentFtPerUnit, nails: s.coverage.nailsSquaresPerUnit };
  const qty = (role, desc) => {
    if (role === 'pipeBoot') return m.penetrations;
    if (role === 'sealant') return s.rules.sealantPerJob;
    if (role === 'paint') return s.rules.paintPerJob;
    if (role === 'decking') return m.decking;
    const per = descCoverage(role, desc) ?? settingsPer[role];
    return ceilDiv(amounts[role], per);
  };
  let material = 0;
  for (const line of option.materialLines) {
    const item = items.get(line.itemNumber);
    assert(item, 'quoted item not on the price list', line.itemNumber);
    assert(item.unit_cents === line.unitCents, 'quoted unit price differs from price list', { item: line.itemNumber, list: item.unit_cents, quoted: line.unitCents });
    const want = qty(line.role, item.description);
    assert(line.quantity === want, `wrong ${line.role} quantity`, { want, got: line.quantity, desc: item.description, m });
    assert(line.extendedCents === line.quantity * line.unitCents, 'line total wrong', line);
    material += line.extendedCents;
  }
  // No zero-quantity roles may be silently dropped: nails and ridge vent must be there when the roof needs them.
  if (m.ridge > 0) assert(option.materialLines.some((l) => l.role === 'ridgeVent'), 'ridge vent missing');
  assert(option.materialLines.some((l) => l.role === 'nails'), 'nails missing');
  if (m.valley > 0 || m.penetrations > 0) assert(option.materialLines.some((l) => l.role === 'iceWater'), 'ice & water missing');
  const tax = Math.round(material * s.materialTaxRate);
  const l = s.labor;
  const labor = Math.round(m.squares * band(l.perSquareByPitch, rise).cents) + Math.round(perim * l.dripEdgePerFtCents) + Math.round(m.ridge * l.ridgeVentPerFtCents)
    + m.decking * l.deckingPerSheetCents + (m.valley > 0 ? 1 : 0) * l.deadValleyEachCents + Math.round(Math.max(0, m.layers - 1) * m.squares * l.extraLayerPerSquareCents);
  const direct = material + tax + s.deliveryCents + labor + s.dumpCents + s.projectManagementCents;
  const divisor = s.marginBasis === 'stacked' ? 1 - s.commissionRate - s.overrideRate - s.gpTarget : 1 - s.gpTarget;
  const price = Math.round(direct / divisor / 100) * 100;
  const commission = Math.round(price * s.commissionRate); const override = Math.round(price * s.overrideRate);
  const gp = price - direct - commission - override;
  return { material, tax, labor, direct, price, commission, override, gp, deposit: Math.round(price * s.depositRate / 100) * 100 };
}

// ---------- one randomized job ----------
async function oneRun(runNo) {
  const R = rng(ck.seed * 100003 + runNo);
  const co = R.pick(companies);
  const division = R.pick(co.divisions);
  const by = (roles) => {
    const pool = roles.flatMap((r) => (co.users[r] ?? []).filter((u) => !u.divisions || u.divisions.includes(division)).map((u) => u.email));
    return R.pick(pool.length ? pool : co.users.owner.map((u) => u.email));
  };
  const usersIn = async (email) => { const c = await as(email, co.slug); await inDivision(c, division); return c; };
  const ctx = { company: co.slug, division, steps: [] };
  const rules = await rulesOf(co.tenantId);
  const byRoles = (roles) => { const ok = roles.filter((r) => r !== 'sales'); return by(ok.length ? ok : ['owner']); };
  const step = (s) => ctx.steps.push(s);
  const track = division === 'restoration' ? R.pick(['insurance', 'insurance', 'retail']) : R.pick(['retail', 'retail', 'insurance']);
  const endLost = R.chance(0.08);
  const lostAt = R.pick(['measured', 'presented', 'sold', 'ready']);

  // Expired session: the person is signed out mid-day and must sign in again.
  const salesEmail = by(['sales', 'owner', 'manager']);
  if (R.chance(0.05) && sessions.has(salesEmail)) {
    await q('UPDATE sessions SET revoked_at = now() WHERE user_id = (SELECT id FROM users WHERE email = $1) AND revoked_at IS NULL', [salesEmail]);
    const stale = sessions.get(salesEmail);
    const r = await stale.post('/api/jobs', { name: 'Should Not Save' });
    assert(r.status === 303 && ['/', '/login'].includes(r.location.pathname), 'revoked session still worked', { status: r.status, loc: r.location?.href });
    sessions.delete(salesEmail); cover('expired_session');
  }
  const sales = await usersIn(salesEmail);

  // 1. Lead, sometimes with mistakes first, sometimes with script in the name.
  const xss = R.chance(0.1);
  const hoName = (xss ? '<script>alert(1)</script> ' : '') + `${R.pick(['Pat', 'Lee', 'Sam', 'Chris', 'Dana', 'Kim'])} Simtest${runNo}`;
  if (R.chance(0.15)) {
    const bad = await sales.post('/api/jobs', { name: '', street: '', city: 'X', state: 'ZZ', zip: '12', track });
    assert(ok303(bad, '/jobs/new') && qp(bad, 'e'), 'bad lead was not rejected', bad.location?.href); cover('invalid_lead');
  }
  const origin = R.chance(0.3) ? 'self' : 'company';
  const lead = { origin, name: hoName, phone: `615${String(5550000 + (runNo % 9999)).padStart(7, '0')}`, email: `ho${runNo}@homeowner.example.test`, street: `${R.int(10, 9999)} Simulated Ln`, city: 'Nashville', state: 'TN', zip: '37201', track, source: R.pick(['door_knock', 'referral', 'web', '']), locale: 'en', rep: '' };
  let r = await sales.post('/api/jobs', lead);
  assert(ok303(r, '/jobs/') && qp(r, 'created') === '1', 'lead not created', { loc: decodeURIComponent(r.location?.href ?? ''), text: r.text.slice(0, 200) });
  const jobId = r.location.pathname.split('/')[2];
  ctx.jobId = jobId; step('lead');
  const job0 = await q1('SELECT tenant_id, division, track, stage FROM jobs WHERE id = $1', [jobId]);
  assert(job0.tenant_id === co.tenantId && job0.division === division && job0.track === track, 'job saved in wrong company/division/track', job0);
  if (xss) {
    const page = await sales.get(`/jobs/${jobId}`);
    assert(page.status === 200, 'job page failed', page.status);
    assert(!page.text.includes('<script>alert(1)</script>'), 'script in a name reached the page unescaped'); cover('xss_escaped');
  }

  // 2. Measurement (sometimes bad numbers first).
  if (R.chance(0.15)) {
    r = await sales.post(`/api/jobs/${jobId}/measurement`, { squares: R.pick(['0', 'abc', '-5', '100000']), pitch: R.pick(['30', 'x', '6']), eave: '-1' });
    assert(ok303(r) && qp(r, 'me'), 'bad measurement accepted', r.location?.href);
    assert((await q1('SELECT count(*)::int n FROM roof_measurements WHERE job_id = $1', [jobId])).n === 0, 'bad measurement saved'); cover('invalid_measurement');
  }
  const m = { squares: R.chance(0.03) ? R.pick([0.5, 1, 999.9, 250.25]) : R.dec(8, 75, 1), pitch: `${R.int(3, 14)}/12`, eave: R.int(40, 260), rake: R.int(20, 200), ridge: R.int(0, 90), hip: R.chance(0.5) ? R.int(0, 120) : 0, valley: R.chance(0.6) ? R.int(0, 80) : 0, penetrations: R.int(0, 8), layers: R.chance(0.15) ? 2 : 1, decking: R.chance(0.3) ? R.int(1, 15) : 0 };
  r = await sales.post(`/api/jobs/${jobId}/measurement`, { squares: String(m.squares), pitch: m.pitch.split('/')[0], eave: String(m.eave), rake: String(m.rake), ridge: String(m.ridge), hip: String(m.hip), valley: String(m.valley), penetrations: String(m.penetrations), layers: String(m.layers), decking: String(m.decking), source: 'EagleView' });
  assert(ok303(r) && qp(r, 'm') === 'measured', 'measurement not saved', decodeURIComponent(r.location?.href ?? ''));
  const meas = await q1('SELECT id FROM roof_measurements WHERE job_id = $1 ORDER BY entered_at DESC LIMIT 1', [jobId]);
  step('measured');

  // 3. Office check. A sales rep can't do it.
  if (R.chance(0.2) && co.users.sales?.length) {
    const rep = await usersIn(co.users.sales.find((u) => !u.divisions || u.divisions.includes(division))?.email ?? co.users.sales[0].email).catch(() => null);
    if (rep) { const d = await rep.post(`/api/jobs/${jobId}/measurement/check`, { measurement: meas.id }); assert(d.status === 403 || d.status === 404, 'sales rep could do the office check', d.status); cover('perm_check_denied'); }
  }
  const office = await usersIn(by(['office', 'manager', 'owner', 'production']));
  r = await office.post(`/api/jobs/${jobId}/measurement/check`, { measurement: meas.id });
  assert(ok303(r) && qp(r, 'm') === 'checked', 'office check failed', r.location?.href);
  let j = await q1('SELECT stage FROM jobs WHERE id = $1', [jobId]);
  assert(j.stage === 'measured', 'job did not reach Measured after the check', j);
  if (endLost && lostAt === 'measured') return await loseJob(office, jobId, 'measured', ctx);

  // An appointment for the inspection, on the job (sometimes a clash that has to be booked anyway).
  if (R.chance(0.5)) {
    const repRow = await q1('SELECT sales_rep_id FROM jobs WHERE id = $1', [jobId]);
    if (repRow?.sales_rep_id) {
      const day = todayChicago(R.int(1, 20));
      const start = `${String(R.int(8, 17)).padStart(2, '0')}:${R.pick(['00', '15', '30', '45'])}`;
      const booker = await usersIn(by(['office', 'owner', 'manager']));
      r = await booker.post('/api/appointments', { job: jobId, user: repRow.sales_rep_id, kind: R.pick(['inspection', 'estimate', 'adjuster']), date: day, start, minutes: '60', back: `/jobs/${jobId}#appointments`, again: `/appointments/new?job=${jobId}` });
      if (qp(r, 'e')?.includes('already has')) {
        r = await booker.post('/api/appointments', { job: jobId, user: repRow.sales_rep_id, kind: 'inspection', date: day, start, minutes: '60', overlap: 'on', back: `/jobs/${jobId}#appointments` });
        cover('appointment_clash_booked_anyway');
      }
      assert(qp(r, 'm') === 'appt_saved', 'appointment not booked', decodeURIComponent(r.location?.href ?? ''));
      const appt = await q1("SELECT a.id, (a.starts_at AT TIME ZONE s.time_zone)::date::text d FROM appointments a JOIN tenant_settings s ON s.tenant_id = a.tenant_id WHERE a.job_id = $1 ORDER BY a.created_at DESC LIMIT 1", [jobId]);
      assert(appt?.d === day, 'appointment on the wrong day', { appt, day });
      const page = await booker.get(`/jobs/${jobId}`);
      assert(page.text.includes(`/appointments/${appt.id}`), 'appointment missing from the job page');
      if (R.chance(0.3)) {
        r = await booker.post('/api/appointments', { action: 'status', id: appt.id, status: 'done', back: `/appointments/${appt.id}` });
        assert(qp(r, 'm') === 'appt_done', 'appointment not marked done', decodeURIComponent(r.location?.href ?? ''));
        cover('appointment_done');
      }
      cover('appointment_booked');
    }
  }

  // Inspection checklist: the salesperson ticks a few items on the job page.
  if (R.chance(0.4)) {
    const own = await q1("SELECT items FROM company_checklists WHERE tenant_id = $1 AND division = $2 AND kind = 'inspection'", [co.tenantId, division]);
    const ids = own ? own.items.map((i) => i.id) : ['front_photo', 'roof_age_layers', 'decking'];
    for (const item of ids.slice(0, 3)) {
      r = await sales.post(`/api/jobs/${jobId}/checklist`, { kind: 'inspection', item, done: '1' });
      assert(r.status === 303 && !qp(r, 'ckp'), 'inspection tick failed', decodeURIComponent(r.location?.href ?? ''));
    }
    const n = await q1("SELECT count(*)::int n FROM job_steps WHERE job_id = $1 AND kind = 'inspection'", [jobId]);
    assert(n.n === Math.min(3, ids.length), 'inspection ticks not saved', n);
    cover('inspection_ticked');
  }

  // 4. Quote (rapid double tap sometimes).
  const quoter = sales;
  // A different sales rep must not see this rep's job.
  const otherRep = (co.users.sales ?? []).find((u) => u.email !== salesEmail && (!u.divisions || u.divisions.includes(division)));
  if (otherRep && (await q1("SELECT role FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1 AND m.tenant_id = $2", [salesEmail, co.tenantId])).role === 'sales') {
    const peer = await usersIn(otherRep.email);
    const pr = await peer.get(`/jobs/${jobId}`);
    assert(pr.status === 404 || !pr.text.includes(lead.street), 'one sales rep could open another rep\'s job', pr.status);
    cover('sales_rep_isolation');
  }
  const taps = R.chance(0.15) ? 2 : 1; if (taps === 2) cover('double_tap_quote');
  const qs = await Promise.all(Array.from({ length: taps }, () => quoter.post(`/api/jobs/${jobId}/quote`, {})));
  for (const x of qs) assert(ok303(x) && qp(x, 'm') === 'quoted', 'quote failed', { status: x.status, loc: decodeURIComponent(x.location?.href ?? ''), who: quoter.label, text: x.text.slice(0, 120) });
  const quote = await q1('SELECT id, settings, options, price_list_id FROM quotes WHERE job_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1', [jobId]);
  const items = new Map((await q('SELECT item_number, description, unit_cents, uom FROM price_list_items WHERE price_list_id = $1', [quote.price_list_id])).map((i) => [i.item_number, i]));
  const s = quote.settings;
  assert(Math.abs(s.gpTarget - co.gp / 100) < 1e-9, 'quote used the wrong profit target', { want: co.gp, got: s.gpTarget });
  for (const opt of quote.options) {
    const e = expectQuote(m, s, opt, items);
    for (const k of ['material', 'tax', 'labor', 'direct', 'price', 'commission', 'override']) {
      const got = { material: opt.materialCents, tax: opt.taxCents, labor: opt.laborCents, direct: opt.directCents, price: opt.priceCents, commission: opt.commissionCents, override: opt.overrideCents }[k];
      assert(got === e[k], `money mismatch: ${k}`, { option: opt.key, expected: e[k], app: got });
    }
    assert(opt.gpCents === e.gp, 'gross profit mismatch', { expected: e.gp, app: opt.gpCents });
    assert(e.gp / e.price >= s.gpFloor - 0.005, 'quote below the profit floor', { gp: e.gp, price: e.price });
    assert(opt.depositCents === e.deposit, 'deposit mismatch', { expected: e.deposit, app: opt.depositCents });
    assert(Number.isInteger(opt.priceCents) && opt.priceCents % 100 === 0, 'price not whole dollars');
  }
  cover('quote_verified'); step('quoted');

  // 5. Homeowner picks an option and color; sometimes forgets the color first.
  const opt = R.pick(quote.options);
  const fieldLine = opt.materialLines.find((l) => l.role === 'field');
  const colorRows = await q(
    `SELECT item_number FROM price_list_items WHERE price_list_id = $1 AND left(item_number, length($2) - 2) = left($2, length($2) - 2)
      AND length(item_number) = length($2) AND unit_cents = $3 AND uom = $4 ORDER BY description`,
    [quote.price_list_id, fieldLine.itemNumber, fieldLine.unitCents, fieldLine.uom]);
  const signed = todayChicago(-R.int(0, 4));
  if (R.chance(0.15) && colorRows.length > 1) {
    r = await sales.post(`/api/jobs/${jobId}/selection`, { option: opt.key, signed });
    assert(qp(r, 'sp'), 'selection without a color was accepted'); cover('missing_color');
  }
  if (R.chance(0.05)) {
    r = await sales.post(`/api/jobs/${jobId}/selection`, { option: opt.key, signed: todayChicago(5), [`color_${opt.key}_field`]: colorRows[0]?.item_number ?? '' });
    assert(qp(r, 'sp'), 'contract signed in the future was accepted'); cover('future_signed_date');
  }
  const color = colorRows.length ? R.pick(colorRows).item_number : '';
  // Selling price: usually the quote; sometimes a discount within the floor; sometimes a manager-approved price under it.
  const share = s.marginBasis === 'stacked' ? s.commissionRate + s.overrideRate : 0;
  const marginAt = (p) => (s.marginBasis === 'stacked' ? p - opt.directCents - Math.round(p * s.commissionRate) - Math.round(p * s.overrideRate) : p - opt.directCents) / p;
  let floorPrice = Math.round(Math.ceil(opt.directCents / (1 - share - s.gpFloor)) / 100) * 100;
  while (marginAt(floorPrice) + 1e-9 < s.gpFloor) floorPrice += 100;
  let sellPrice = opt.priceCents; let sellBy = sales; let extra = {};
  const sellerRole = await roleOf(salesEmail, co.tenantId);
  const sellerApproves = rules.belowFloorRoles.includes(sellerRole);
  // The lowest the seller may go on their own, by the company's rule.
  const pctLowest = Math.ceil((opt.priceCents * (100 - rules.repDiscountMaxPct)) / 100 / 100) * 100;
  const ownLowest = sellerApproves ? 0 : rules.repDiscount === 'none' ? opt.priceCents : rules.repDiscount === 'percent' ? Math.max(floorPrice, pctLowest) : floorPrice;
  const roll = R.next();
  if (roll < 0.12 && ownLowest < opt.priceCents && floorPrice < opt.priceCents) { // a discount the seller may give on their own
    const low = Math.max(ownLowest, floorPrice);
    sellPrice = low + Math.round(R.next() * (opt.priceCents - low) / 100) * 100;
    extra = { price: (sellPrice / 100).toLocaleString('en-US') }; cover(`discount_${rules.repDiscount}`);
  } else if (roll < 0.17) { // past what the seller may give: refused, then someone the company allows approves it
    sellPrice = Math.max(100, Math.min(floorPrice, ownLowest || floorPrice) - 100 * R.int(1, 20));
    if (!sellerApproves) {
      r = await sales.post(`/api/jobs/${jobId}/selection`, { option: opt.key, signed, price: (sellPrice / 100).toFixed(2), ...(color ? { [`color_${opt.key}_field`]: color } : {}) });
      assert(qp(r, 'sp'), 'a seller went past the company\'s discount rule', decodeURIComponent(r.location?.href ?? '')); cover('discount_refused_by_rule');
    }
    sellBy = await usersIn(byRoles(rules.belowFloorRoles));
    extra = { price: `$${(sellPrice / 100).toFixed(2)}`, price_reason: 'Matching a competitor bid; owner approved.' }; cover('below_floor_approved');
  }
  r = await sellBy.post(`/api/jobs/${jobId}/selection`, { option: opt.key, signed, ...extra, ...(color ? { [`color_${opt.key}_field`]: color } : {}) });
  assert(ok303(r) && qp(r, 'm') === 'chosen', 'selection not saved', decodeURIComponent(r.location?.href ?? ''));
  j = await q1('SELECT stage, price_cents, selected_option_key, sold_terms FROM jobs WHERE id = $1', [jobId]);
  assert(j.stage === 'presented', 'not Presented after the choice', j);
  assert(j.price_cents === sellPrice && j.selected_option_key === opt.key, 'contract price is not the agreed price', { job: j.price_cents, want: sellPrice });
  const sell = { price: sellPrice, commission: sellPrice === opt.priceCents ? opt.commissionCents : Math.round(sellPrice * s.commissionRate), override: sellPrice === opt.priceCents ? opt.overrideCents : Math.round(sellPrice * s.overrideRate) };
  if (sellPrice !== opt.priceCents) {
    assert(j.sold_terms?.commissionCents === sell.commission && j.sold_terms?.overrideCents === sell.override, 'discounted commission wrong', { terms: j.sold_terms, want: sell });
    assert(j.sold_terms.belowFloor === (marginAt(sellPrice) + 1e-9 < s.gpFloor), 'floor flag wrong', j.sold_terms);
  }
  if (endLost && lostAt === 'presented') return await loseJob(sales, jobId, 'presented', ctx);

  // 5b. The agreement: written up from the saved choice and signed on screen (always when the company requires it).
  if (rules.requireAgreement || R.chance(0.35)) {
    if (rules.requireAgreement) {
      r = await sales.post(`/api/jobs/${jobId}/move`, { from: 'presented', to: 'sold' });
      assert(qp(r, 'm') === 'blocked', 'sold without the required signed agreement', decodeURIComponent(r.location?.href ?? '')); cover('agreement_required_blocked');
    }
    r = await sellBy.post(`/api/jobs/${jobId}/agreement`, { action: 'prepare' });
    assert(r.status === 303 && r.location?.pathname === `/jobs/${jobId}/agreement`, 'agreement not written up', decodeURIComponent(r.location?.href ?? ''));
    const ag = await q1('SELECT id, price_cents, deposit_cents, terms FROM job_agreements WHERE job_id = $1 AND voided_at IS NULL', [jobId]);
    assert(ag.price_cents === sellPrice, 'agreement price is not the agreed price', { ag: ag.price_cents, want: sellPrice });
    const page = await sellBy.get(`/jobs/${jobId}/agreement`);
    assert(page.status === 200 && page.text.includes('Sign the agreement'), 'agreement page did not open for signing', page.status);
    const sg = await sellBy.post(`/api/jobs/${jobId}/agreement/sign`, { agreement: ag.id, name: hoName.replace(/<[^>]+>/g, '').trim() || 'Home Owner', signature: file(PNG, 'image/png', 'sig.png'), consent: 'yes', loc: 'shared', lat: '36.1627', lng: '-86.7816', acc: '15', tz: 'America/Chicago' });
    assert(sg.status === 200, 'agreement signing failed', sg.text.slice(0, 200));
    const signed = await q1('SELECT homeowner_signed_at IS NOT NULL AS ok, contract_template_id FROM job_agreements WHERE id = $1', [ag.id]);
    assert(signed.ok, 'agreement signature not saved');
    if (signed.contract_template_id) {
      assert(ag.terms.startsWith('Contract between ') && ag.terms.includes((sellPrice / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })), "company's own contract not used or not filled in", ag.terms.slice(0, 160));
      cover('agreement_own_contract');
    }
    const agPdf = await sellBy.get(`/api/jobs/${jobId}/agreement/pdf`);
    assert(agPdf.status === 200 && agPdf.text.startsWith('%PDF-'), 'agreement PDF did not build', agPdf.status);
    cover('agreement_signed');
  }

  // 6. Wrong order and stale moves are refused; then Sold, sometimes from two tabs at once.
  r = await sales.post(`/api/jobs/${jobId}/move`, { from: 'presented', to: 'ready' });
  assert(qp(r, 'm') === 'blocked', 'skipping a stage was allowed', r.location?.href);
  r = await sales.post(`/api/jobs/${jobId}/move`, { from: 'lead', to: 'sold' });
  assert(qp(r, 'm') === 'stale', 'stale move not caught', r.location?.href);
  const tabs = R.chance(0.2) ? 2 : 1; if (tabs === 2) cover('double_sold');
  const sold = await Promise.all(Array.from({ length: tabs }, () => sales.post(`/api/jobs/${jobId}/move`, { from: 'presented', to: 'sold' })));
  const moved = sold.filter((x) => qp(x, 'm') === 'moved').length;
  assert(moved === 1, 'Sold should happen exactly once', sold.map((x) => x.location?.search ?? x.status));
  const pos = await q('SELECT id, total_cents, lines, option_key, quote_id FROM purchase_orders WHERE job_id = $1', [jobId]);
  assert(pos.length === 1, 'expected exactly one supplier order', pos.length);
  const poLines = pos[0].lines; const optLines = opt.materialLines;
  assert(pos[0].option_key === opt.key && pos[0].quote_id === quote.id, 'order is for a different option or quote');
  assert(pos[0].total_cents === poLines.reduce((a, l) => a + (l.extendedCents ?? l.quantity * l.unitCents), 0), 'order total does not add up', pos[0].total_cents);
  assert(poLines.length === optLines.length, 'order lines differ from the quote', { po: poLines.length, quote: optLines.length });
  const sent = await q1("SELECT count(*)::int n FROM outbox WHERE job_id = $1 AND status = 'sent'", [jobId]);
  assert(sent.n === 0, 'something was sent while sending is off'); step('sold'); cover('po_verified');
  // Commission frozen at the sale, from the company's plan, checked independently.
  const planRow = await q1('SELECT commission_plan FROM tenant_settings WHERE tenant_id = $1', [co.tenantId]);
  const plan = { basis: 'contract', companyLeadRate: null, selfLeadRate: null, repRates: [], payOn: 'sold', ...(planRow?.commission_plan ?? {}) };
  const jt = await q1('SELECT sales_rep_id, lead_origin, commission_terms FROM jobs WHERE id = $1', [jobId]);
  assert(jt.lead_origin === origin, 'lead origin not saved', jt);
  const planRate = plan.repRates.find((x) => x.userId === jt.sales_rep_id)?.rate ?? (origin === 'self' ? plan.selfLeadRate : plan.companyLeadRate) ?? s.commissionRate;
  const planBase = plan.basis === 'profit' ? Math.max(0, sell.price - opt.directCents - sell.override) : sell.price;
  const wantCommission = jt.sales_rep_id === null ? 0 : Math.round(planBase * planRate);
  assert(jt.commission_terms?.commissionCents === wantCommission, 'frozen commission does not match the plan', { app: jt.commission_terms, want: wantCommission, planRate, basis: plan.basis });
  sell.commission = wantCommission; sell.rate = jt.sales_rep_id === null ? 0 : planRate; sell.basis = plan.basis; sell.payOn = plan.payOn;
  cover(`commission_plan_${plan.basis}_${origin}`);
  if (endLost && lostAt === 'sold') return await loseJob(sales, jobId, 'sold', ctx);

  // 7. Money in: deposit for retail; claim path for insurance.
  const books = await usersIn(by(['office', 'owner', 'manager']));
  let claimVals = null;
  let price = sell.price;
  if (track === 'retail' && R.chance(0.08) && rules.overridableStages.includes('ready')) {
    // Financing job: someone the company allows moves it to Ready without the deposit, with a reason. Others can't.
    const mgrEmail = byRoles(rules.overrideRoles);
    if (!rules.overrideRoles.includes(await roleOf(salesEmail, co.tenantId))) {
      r = await sales.post(`/api/jobs/${jobId}/move`, { from: 'sold', to: 'ready', override: 'Financing approved, deposit later.' });
      assert(qp(r, 'm') === 'blocked', 'a sales rep could override a blocked step'); cover('override_refused_rep');
    }
    const mgr = await usersIn(mgrEmail);
    r = await mgr.post(`/api/jobs/${jobId}/move`, { from: 'sold', to: 'ready', override: 'short' });
    assert(qp(r, 'm') === 'blocked', 'override without a real reason went through');
    r = await mgr.post(`/api/jobs/${jobId}/move`, { from: 'sold', to: 'ready', override: 'Financing approved; deposit comes with the first draw.' });
    assert(qp(r, 'm') === 'overridden', 'manager override failed', decodeURIComponent(r.location?.href ?? ''));
    const ev = await q1("SELECT warnings FROM stage_events WHERE job_id = $1 AND to_stage = 'ready' ORDER BY at DESC LIMIT 1", [jobId]);
    assert(ev.warnings.some((w) => w.startsWith('Override reason: Financing approved')), 'override reason not kept on the job', ev);
    const au = await q1("SELECT count(*)::int n FROM audit_log WHERE entity_id = $1 AND action = 'job.override'", [jobId]);
    assert(au.n === 1, 'override not in the audit log', au); cover('override');
  } else if (track === 'retail') {
    if (!rules.overridableStages.includes('ready') && R.chance(0.15)) { // this company doesn't allow it, not even the owner
      const own = await usersIn(co.users.owner[0].email);
      r = await own.post(`/api/jobs/${jobId}/move`, { from: 'sold', to: 'ready', override: 'Financing approved; deposit comes later.' });
      assert(qp(r, 'm') === 'blocked', 'override went through on a step the company does not allow'); cover('override_step_not_allowed');
    }
    r = await sales.post(`/api/jobs/${jobId}/move`, { from: 'sold', to: 'ready' });
    assert(qp(r, 'm') === 'blocked', 'Ready allowed before the deposit');
    const dep = Math.round(price * s.depositRate / 100) * 100;
    if (R.chance(0.1)) { // wrong amount entered, then voided
      await books.post(`/api/jobs/${jobId}/payments`, { kind: 'deposit', method: 'check', amount: '12.34', received: todayChicago(), reference: 'typo' });
      const typo = await q1("SELECT id FROM job_payments WHERE job_id = $1 AND amount_cents = 1234", [jobId]);
      r = await books.post(`/api/jobs/${jobId}/payments`, { action: 'void', payment: typo.id }); cover('void_payment');
    }
    const payTaps = R.chance(0.15) ? 2 : 1; if (payTaps === 2) cover('double_tap_payment');
    const ref = `Check ${R.int(1000, 9999)}`;
    const depAmt = (dep / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
    const method = R.pick(['check', 'ach', 'card']);
    if (R.chance(0.06)) { // the connection drops while saving; the person taps save again
      books.abortAfter = R.pick([1, 5, 20]);
      await books.post(`/api/jobs/${jobId}/payments`, { kind: 'deposit', method, amount: depAmt, received: todayChicago(), reference: ref }).catch(() => null);
      books.abortAfter = 0; cover('dropped_connection');
      await new Promise((ok) => setTimeout(ok, 150));
    }
    await Promise.all(Array.from({ length: payTaps }, () => books.post(`/api/jobs/${jobId}/payments`, { kind: 'deposit', method, amount: depAmt, received: todayChicago(), reference: ref })));
    const paid = await q1('SELECT COALESCE(sum(amount_cents),0)::int s, count(*)::int n FROM job_payments WHERE job_id = $1 AND voided_at IS NULL', [jobId]);
    assert(paid.s === dep && paid.n === 1, 'deposit recorded wrong (duplicate or missing)', { want: dep, got: paid });
    // Recording the full deposit moves the job to Ready to schedule by itself.
    const st = await q1('SELECT stage FROM jobs WHERE id = $1', [jobId]);
    if (st.stage === 'ready') cover('auto_ready_on_deposit');
    else {
      r = await sales.post(`/api/jobs/${jobId}/move`, { from: 'sold', to: 'ready' });
      assert(qp(r, 'm') === 'moved', 'Ready blocked after a full deposit', decodeURIComponent(r.location?.href ?? ''));
    }
  } else {
    const carrier = await q1('SELECT id FROM insurance_carriers WHERE tenant_id = $1 AND division = $2 ORDER BY created_at LIMIT 1', [co.tenantId, division]).catch(() => null)
      ?? await q1('SELECT id FROM insurance_carriers WHERE tenant_id = $1 LIMIT 1', [co.tenantId]);
    r = await sales.post(`/api/jobs/${jobId}/move`, { from: 'sold', to: 'claim_filed' });
    assert(qp(r, 'm') === 'blocked', 'Claim filed allowed without a claim number');
    // The carrier's numbers: scope plus supplements is usually the contract (sometimes less: the homeowner pays the upgrades).
    const supp = R.chance(0.3) ? R.int(4, 30) * 5000 : 0;
    const approved = R.chance(0.8) ? price : price - R.int(2, 20) * 5000;
    claimVals = { scope: approved - supp, supp, ded: R.pick([100000, 250000]), dep: R.chance(0.8) ? Math.round(price * 0.15 / 100) * 100 : 0 };
    r = await sales.post(`/api/jobs/${jobId}/claim`, { action: 'save', carrier: carrier.id, claim: `CLM-${runNo}-${R.int(100, 999)}`, policy: `POL${R.int(10000, 99999)}`, loss: todayChicago(-R.int(10, 200)), adjuster: 'Sim Adjuster', adjuster_email: 'adj@carrier.example.test', adjuster_phone: '6155551234', scope: (claimVals.scope / 100).toFixed(2), supplements: supp ? (supp / 100).toFixed(2) : '', deductible: (claimVals.ded / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }), depreciation: (claimVals.dep / 100).toFixed(2) });
    assert(qp(r, 'm') === 'claim_saved', 'claim not saved', decodeURIComponent(r.location?.href ?? ''));
    // Most of the time the salesperson picks the carrier from the nationwide directory in the Insurance box.
    if (R.chance(0.7)) {
      const term = R.pick(['State Farm', 'SF', 'usaa', 'NatGen', 'ASI', 'Safeco', 'TN Farm Bureau', 'allstate', 'Liberty', 'Tower Hill', 'Citizens', 'Chubb']);
      const found = JSON.parse((await sales.get(`/api/carriers?q=${encodeURIComponent(term)}`)).text);
      assert(found.hits?.length > 0, 'carrier search found nothing', term);
      const pick = found.hits[0];
      r = await sales.post(`/api/jobs/${jobId}/insurance`, { action: 'carrier', carrier: pick.key });
      assert(qp(r, 'm') === 'ins_carrier', 'carrier not picked', decodeURIComponent(r.location?.href ?? ''));
      const now = await q1('SELECT claim_number, directory_carrier_id FROM job_claims WHERE job_id = $1', [jobId]);
      assert(now?.directory_carrier_id, 'directory carrier not on the claim', now);
      r = await sales.post(`/api/jobs/${jobId}/insurance`, {
        action: 'details', claim: now.claim_number, policy: `POL${R.int(10000, 99999)}`, loss: todayChicago(-R.int(10, 200)), cause: R.pick(['hail', 'wind', 'hail_wind']),
        status: R.pick(['filed', 'inspection_set', 'approved']), field_name: 'Sim Adjuster', field_phone: R.chance(0.1) ? '555' : '615-555-1234', field_email: 'adj@carrier.example.test',
        follow_up: todayChicago(R.int(1, 10)), meeting: todayChicago(R.int(1, 10)),
      });
      if (qp(r, 'ins_e')) {
        assert(qp(r, 'ins_e').includes('field adjuster'), 'unexpected claim details problem', qp(r, 'ins_e'));
        cover('ins_bad_phone_caught');
      } else {
        assert(qp(r, 'm') === 'ins_details', 'claim details not saved', decodeURIComponent(r.location?.href ?? ''));
      }
      // Tapping Call logs only that the dialer opened (twice in a row is still one), then the outcome is logged.
      for (let i = 0; i < (R.chance(0.3) ? 2 : 1); i++) {
        const d = await sales.post(`/api/jobs/${jobId}/insurance`, { action: 'dialer', with: `${pick.name} claims` });
        assert(d.status === 204, 'dialer note failed', d.status);
      }
      r = await sales.post(`/api/jobs/${jobId}/insurance`, { action: 'log', kind: 'call_carrier', with: `${pick.name} claims`, outcome: R.pick(['reached', 'voicemail', 'no_answer']), notes: 'Sim call' });
      assert(qp(r, 'm') === 'ins_log', 'call not logged', decodeURIComponent(r.location?.href ?? ''));
      const opened = await q1("SELECT count(*)::int n FROM claim_communications WHERE job_id = $1 AND kind = 'dialer_opened'", [jobId]);
      assert(opened.n === 1, 'dialer openings not deduplicated', opened);
      const page = await sales.get(`/jobs/${jobId}`);
      assert(page.text.includes('id="insurance"'), 'Insurance box missing');
      if (pick.claimsPhone) assert(page.text.includes(`tel:+1${pick.claimsPhone}`), 'call link missing', pick);
      if (R.chance(0.4) && !qp(r, 'ins_e')) {
        const doc = R.pick(['inspection_report', 'estimate', 'supplement', 'photos', 'follow_up']);
        const bad = await sales.post(`/api/jobs/${jobId}/insurance`, { action: 'email', doc, to: 'guess@claims.example.test', note: '' });
        assert(qp(bad, 'ins_e')?.includes('verified'), 'claim email to an unverified address was allowed', decodeURIComponent(bad.location?.href ?? ''));
        r = await sales.post(`/api/jobs/${jobId}/insurance`, { action: 'email', doc, to: 'adj@carrier.example.test', note: 'Sim note' });
        assert(qp(r, 'm') === 'ins_email', 'claim email not prepared', decodeURIComponent(r.location?.href ?? ''));
        const mail = await q1("SELECT status, subject FROM outbox WHERE job_id = $1 AND kind = 'claim_correspondence' ORDER BY created_at DESC LIMIT 1", [jobId]);
        assert(mail?.status === 'waiting_approval' && mail.subject.startsWith('Claim #'), 'claim email not waiting for approval', mail);
        cover('claim_email');
      }
      cover('insurance_box');
    }
    for (const [from, to] of [['sold', 'claim_filed'], ...(R.chance(0.5) ? [['claim_filed', 'adjuster_meeting'], ['adjuster_meeting', 'scope_received']] : [['claim_filed', 'scope_received']]), ...(R.chance(0.3) ? [['scope_received', 'supplement'], ['supplement', 'ready']] : [['scope_received', 'ready']])]) {
      r = await sales.post(`/api/jobs/${jobId}/move`, { from, to });
      assert(qp(r, 'm') === 'moved', `insurance move ${from}->${to} failed`, decodeURIComponent(r.location?.href ?? ''));
    }
    cover('insurance_path');
  }
  step('ready');
  if (endLost && lostAt === 'ready') return await loseJob(sales, jobId, 'ready', ctx);

  // 8. Schedule: crew, dates offered, homeowner picks; sometimes weather pushes it back and it's re-picked.
  const sched = await usersIn(by(['production', 'office', 'owner', 'manager']));
  const crews = co.crews[division];
  const crew = R.pick(crews);
  r = await sched.post(`/api/jobs/${jobId}/crew`, { crew: crew.id });
  assert(qp(r, 'm') === 'crew', 'crew not assigned', decodeURIComponent(r.location?.href ?? ''));
  const pick = async () => {
    r = await sched.post(`/api/jobs/${jobId}/dates`, {});
    if (qp(r, 'dp')?.includes('no open install days')) {
      // Booked solid (in this test time never passes): the office adds a crew's worth of daily capacity.
      const cal = await q1('SELECT work_days, jobs_per_day, lead_days FROM install_calendar WHERE tenant_id = $1 AND division = $2', [co.tenantId, division]);
      if ((cal?.jobs_per_day ?? 1) < 50) {
        const cr = await sched.post('/api/calendar', { day: (cal?.work_days ?? [1, 2, 3, 4, 5]).map(String), per_day: String(Math.min(50, (cal?.jobs_per_day ?? 1) + 2)), lead: String(cal?.lead_days ?? 3) });
        assert(cr.location?.search.includes('m=saved'), 'could not raise daily capacity', decodeURIComponent(cr.location?.href ?? ''));
        r = await sched.post(`/api/jobs/${jobId}/dates`, {});
      }
      cover('calendar_full');
      if (qp(r, 'dp')?.includes('no open install days')) {
        // At the 50-a-day limit: let time pass for jobs this test already finished (their installs move into the past).
        await q("UPDATE jobs SET install_date = install_date - 400 WHERE tenant_id = $1 AND stage = 'closed' AND install_date >= CURRENT_DATE", [co.tenantId]);
        // The weather step has blocked every day by now; those storms are over.
        await q("DELETE FROM install_blocked_days WHERE tenant_id = $1 AND reason <> 'open'", [co.tenantId]);
        r = await sched.post(`/api/jobs/${jobId}/dates`, {}); cover('calendar_time_passed');
      }
    }
    assert(qp(r, 'm') === 'dates', 'dates not offered', decodeURIComponent(r.location?.href ?? ''));
    const offer = await q1('SELECT token, dates::text[] AS dates FROM install_offers WHERE job_id = $1 AND cancelled_at IS NULL ORDER BY created_at DESC LIMIT 1', [jobId]);
    const day = R.pick(offer.dates);
    const homeowner = new Client('homeowner');
    const view = await homeowner.get(`/pick/${offer.token}`); assert(view.status === 200, 'pick page failed');
    r = await homeowner.post('/api/pick', { token: offer.token, day });
    assert(!qp(r, 'e'), 'homeowner pick failed', decodeURIComponent(r.location?.href ?? ''));
    if (R.chance(0.2)) { // second pick from the same link must not change or double-book
      const other = offer.dates.find((d) => d !== day) ?? day;
      await homeowner.post('/api/pick', { token: offer.token, day: other }); cover('double_pick');
    }
    const got = await q1("SELECT to_char(install_date,'YYYY-MM-DD') d FROM jobs WHERE id = $1", [jobId]);
    assert(got.d === day, 'install date is not the picked day', { want: day, got: got.d });
    return day;
  };
  let day = await pick();
  // With the crew and supplier set, the homeowner's pick schedules the job by itself.
  const afterPick = await q1('SELECT stage FROM jobs WHERE id = $1', [jobId]);
  if (afterPick.stage === 'scheduled') cover('auto_scheduled_on_pick');
  else {
    r = await sched.post(`/api/jobs/${jobId}/move`, { from: 'ready', to: 'scheduled' });
    assert(qp(r, 'm') === 'moved', 'Scheduled refused', decodeURIComponent(r.location?.href ?? ''));
  }
  if (R.chance(0.15)) { // weather: block the day, move back, offer new dates
    await sched.post('/api/calendar/block', { day, reason: 'Rain (simulated)' });
    r = await sched.post(`/api/jobs/${jobId}/move`, { from: 'scheduled', to: 'ready' });
    assert(qp(r, 'm') === 'moved', 'weather move back refused', r.location?.href);
    day = await pick();
    assert(!(await q1('SELECT 1 x FROM install_blocked_days WHERE tenant_id = $1 AND division = $3 AND day = $2', [co.tenantId, day, division])), 'rescheduled onto a blocked day', day);
    const re = await q1('SELECT stage FROM jobs WHERE id = $1', [jobId]);
    if (re.stage !== 'scheduled') {
      r = await sched.post(`/api/jobs/${jobId}/move`, { from: 'ready', to: 'scheduled' });
      assert(qp(r, 'm') === 'moved', 'Scheduled refused after weather', r.location?.href);
    }
    cover('weather_reschedule');
  }
  step('scheduled');

  // Company documents: any of the company's own papers written up and signed on screen, then the signed PDF.
  if (R.chance(0.3)) {
    const tpls = await q('SELECT id, kind, company_signs FROM document_templates WHERE tenant_id = $1 AND archived_at IS NULL AND NOT is_contract', [co.tenantId]);
    const tpl = R.pick(tpls);
    r = await office.post(`/api/jobs/${jobId}/documents`, { action: 'prepare', template: tpl.id });
    const docId = r.location?.pathname.split('/').pop();
    assert(r.status === 303 && r.location?.pathname.startsWith(`/jobs/${jobId}/documents/`), 'document not written up', decodeURIComponent(r.location?.href ?? ''));
    const doc = await q1('SELECT body FROM job_documents WHERE id = $1', [docId]);
    if (tpl.kind === 'text') assert(!/\{\{(customer|company|address|job_number)\}\}/.test(doc.body), 'fill-in fields left unfilled', doc.body);
    let sg = await office.post(`/api/jobs/${jobId}/documents/${docId}/sign`, { who: 'homeowner', name: 'Home Owner', signature: file(PNG, 'image/png', 'sig.png'), consent: 'yes', loc: 'shared', lat: '36.1627', lng: '-86.7816', acc: '15', tz: 'America/Chicago' });
    assert(sg.status === 200, 'homeowner could not sign the document', sg.text.slice(0, 200));
    if (tpl.company_signs) {
      sg = await office.post(`/api/jobs/${jobId}/documents/${docId}/sign`, { who: 'company', signature: file(PNG, 'image/png', 'sig.png'), consent: 'yes', loc: 'shared', lat: '36.1627', lng: '-86.7816', acc: '15', tz: 'America/Chicago' });
      assert(sg.status === 200, 'company could not sign the document', sg.text.slice(0, 200));
    }
    const pdf = await office.get(`/api/jobs/${jobId}/documents/${docId}/pdf`);
    assert(pdf.status === 200 && pdf.text.startsWith('%PDF-'), 'signed PDF did not build', pdf.status);
    if (tpl.kind === 'pdf') assert(pdf.text.length > 2000, 'signed PDF lost the uploaded pages', pdf.text.length);
    cover(`document_signed_${tpl.kind}`);
  }

  // Material order change: the office adds pipe boots and one more of the first item; a salesperson can't.
  if (R.chance(0.25)) {
    const po = await q1("SELECT id, po_number, total_cents, lines FROM purchase_orders WHERE job_id = $1 AND status = 'open'", [jobId]);
    if ((await roleOf(salesEmail, co.tenantId)) === 'sales') {
      r = await sales.post(`/api/jobs/${jobId}/purchase-orders`, { action: 'cancel', po: po.id, reason: 'rep trying to cancel' });
      assert(r.status === 403, 'a salesperson changed a material order', r.status); cover('po_sales_refused');
    }
    const form = { action: 'revise', po: po.id, note: 'Homeowner asked for extra boots', role: [], item: [], desc: [], qty: [], uom: [], price: [] };
    po.lines.forEach((l, i) => { form.role.push(l.role); form.item.push(l.itemNumber); form.desc.push(l.description); form.qty.push(String(i === 0 ? l.quantity + 1 : l.quantity)); form.uom.push(l.uom); form.price.push((l.unitCents / 100).toFixed(2)); });
    form.role.push('extra'); form.item.push('PB-SIM'); form.desc.push('Pipe boot 3 in'); form.qty.push('3'); form.uom.push('ea'); form.price.push('12.50');
    r = await office.post(`/api/jobs/${jobId}/purchase-orders`, form);
    assert(qp(r, 'm') === 'po_revised', 'PO revision failed', decodeURIComponent(r.location?.href ?? ''));
    const revs = await q('SELECT revision, status, total_cents FROM purchase_orders WHERE job_id = $1 ORDER BY revision', [jobId]);
    const want = po.total_cents + po.lines[0].unitCents + 3750;
    assert(revs.length === 2 && revs[0].status === 'replaced' && revs[1].status === 'open' && revs[1].total_cents === want, 'PO revision saved wrong', { revs, want });
    const ob = await q1("SELECT subject FROM outbox WHERE job_id = $1 AND kind = 'supplier_po' AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1", [jobId]);
    assert(ob?.subject.startsWith(`REVISED PO ${po.po_number}-R1`), 'revised PO not in the outbox', ob);
    const print = await office.get(`/po/${(await q1("SELECT id FROM purchase_orders WHERE job_id = $1 AND status = 'open'", [jobId])).id}`);
    assert(print.status === 200 && print.text.includes(`${po.po_number}-R1`) && print.text.includes('Pipe boot 3 in'), 'printable PO wrong', print.status);
    cover('po_revised');
  }

  // Change orders mid-job: extra work the homeowner approves; sometimes a manager's credit; a rep's credit is refused.
  let coCost = 0;
  if (R.chance(0.2)) {
    const add = R.int(2, 40) * 2500; const cost = Math.round(add * R.dec(0.3, 0.6, 2));
    r = await sales.post(`/api/jobs/${jobId}/change-orders`, { description: `Replace ${R.int(2, 12)} sheets of decking`, price: (add / 100).toFixed(2), cost: (cost / 100).toFixed(2), approved: todayChicago() });
    assert(qp(r, 'm') === 'co_added', 'change order not added', decodeURIComponent(r.location?.href ?? ''));
    sell.price += add; sell.commission += Math.round((sell.basis === 'profit' ? add - cost : add) * sell.rate); sell.override += Math.round(add * s.overrideRate); coCost += cost;
    if (!rules.creditRoles.includes(await roleOf(salesEmail, co.tenantId))) {
      r = await sales.post(`/api/jobs/${jobId}/change-orders`, { description: 'Credit for skipped gutter guard', price: '-150.00', cost: '', approved: todayChicago() });
      assert(qp(r, 'cop')?.includes("doesn't let your role"), 'someone outside the credit list gave a credit', decodeURIComponent(r.location?.href ?? '')); cover('co_credit_refused_by_rule');
    }
    if (R.chance(0.4)) {
      const mgr = await usersIn(byRoles(rules.creditRoles));
      r = await mgr.post(`/api/jobs/${jobId}/change-orders`, { description: 'Credit for skipped gutter guard', price: '-150.00', cost: '', approved: todayChicago() });
      assert(qp(r, 'm') === 'co_added', 'manager credit failed', decodeURIComponent(r.location?.href ?? ''));
      sell.price -= 15000; sell.commission += Math.round(-15000 * sell.rate); sell.override += Math.round(-15000 * s.overrideRate); cover('co_credit');
    }
    const jp = await q1('SELECT price_cents FROM jobs WHERE id = $1', [jobId]);
    assert(jp.price_cents === sell.price, 'contract price after change orders wrong', { app: jp.price_cents, want: sell.price });
    cover('change_order');
  }
  price = sell.price;

  // 9. Crew on their phones: one-time link, steps checked off; can't open someone else's job.
  const crewBoss = await usersIn(by(['production', 'owner', 'manager']));
  const member = R.pick(crew.members);
  r = await crewBoss.post('/api/crews', { action: 'link', crew: crew.id, user: member });
  const link = r.text.match(/value="(http[^"]+\/c\/([^"]+))"/);
  assert(link, 'no crew sign-in link', { status: r.status, loc: r.location?.href });
  const phone = new Client('crew');
  r = await phone.post('/api/auth/crew-link', { token: link[2] });
  assert(r.status === 303 && r.location.pathname.startsWith('/crew'), 'crew sign-in failed', r.location?.href);
  if (R.chance(0.1)) {
    const reuse = new Client('crew2'); const rr = await reuse.post('/api/auth/crew-link', { token: link[2] });
    assert(!rr.location?.pathname.startsWith('/crew'), 'a used crew link worked twice'); cover('crew_link_reuse');
  }
  const foreign = await q1('SELECT id FROM jobs WHERE tenant_id <> $1 ORDER BY random() LIMIT 1', [co.tenantId]);
  if (foreign) { const fr = await phone.get(`/crew/jobs/${foreign.id}`); assert(fr.status === 404 || fr.status === 303 || !fr.text.includes(foreign.id), 'crew opened another company\'s job'); cover('crew_cross_company'); }
  // The company's own install checklist (its wording, or the starting six).
  const ownList = await q1("SELECT items FROM company_checklists WHERE tenant_id = $1 AND division = $2 AND kind = 'install'", [co.tenantId, division]);
  const installIds = ownList ? ownList.items.map((i) => i.id) : ['tear_off', 'dry_in', 'shingles', 'flashing', 'cleanup', 'final_walk'];
  if (ownList) cover('custom_install_checklist');
  if (R.chance(0.25)) { // two crew phones checking steps at the same moment
    const rs = await Promise.all(installIds.slice(0, 2).map((st) => phone.post('/api/crew/step', { job: jobId, step: st, done: '1' })));
    assert(rs.every((x) => x.status === 303), 'simultaneous crew steps failed', rs.map((x) => x.status));
    cover('concurrent_crew_steps');
  }
  for (const st of installIds) {
    r = await phone.post('/api/crew/step', { job: jobId, step: st, done: '1' });
    assert(r.status === 303, 'crew step failed', { st, status: r.status });
    if (st === installIds[2] && R.chance(0.1)) { await phone.post('/api/crew/step', { job: jobId, step: st, done: '0' }); await phone.post('/api/crew/step', { job: jobId, step: st, done: '1' }); cover('crew_uncheck'); }
  }
  const ticked = await q1("SELECT count(*)::int n FROM job_steps WHERE job_id = $1 AND kind = 'install' AND step = ANY($2)", [jobId, installIds]);
  assert(ticked.n === installIds.length, 'install checklist not fully ticked', { ticked: ticked.n, want: installIds.length });
  // Photos from the roof: a good one, sometimes a fake (not an image) and an oversized one.
  const ph = await phone.post('/api/crew/photo', { job: jobId, step: 'shingles', photo: file(JPG, 'image/jpeg', 'roof.jpg') });
  assert(ph.status === 200, 'crew photo upload failed', { status: ph.status, text: ph.text.slice(0, 100) });
  if (R.chance(0.15)) {
    const bad = await phone.post('/api/crew/photo', { job: jobId, photo: file(Buffer.from('not an image at all'), 'image/jpeg', 'fake.jpg') });
    assert(bad.status === 400, 'a non-image was accepted as a photo', bad.status); cover('bad_photo');
  }
  if (R.chance(0.05)) {
    const big = await phone.post('/api/crew/photo', { job: jobId, photo: file(Buffer.alloc(16 * 1024 * 1024, 1), 'image/jpeg', 'huge.jpg') });
    assert(big.status === 413 || big.status === 400, 'a huge upload was accepted', big.status); cover('huge_photo');
  }
  const photos = await q1('SELECT count(*)::int n, bool_and(tenant_id = $2) same FROM job_photos WHERE job_id = $1', [jobId, co.tenantId]);
  assert(photos.n === 1 && photos.same, 'photo count or company wrong', photos);
  if (R.chance(0.3)) {
    const nr = await phone.post('/api/crew/note', { job: jobId, kind: 'extra_sheets', sheets: String(R.int(1, 6)), body: 'Soft decking by the chimney (simulated)' });
    assert(qp(nr, 'm') === 'issues.sent', 'crew note failed', nr.location?.href); cover('crew_note');
  }
  // Office views the photo; the crew phone can't open the office books.
  const officeView = await (await usersIn(by(['office', 'owner', 'manager']))).get(`/api/photos/${(await q1('SELECT id FROM job_photos WHERE job_id = $1', [jobId])).id}`);
  assert(officeView.status === 200, 'office could not open the crew photo', officeView.status);
  j = await q1("SELECT stage, (SELECT count(*)::int FROM job_steps WHERE job_id = $1 AND kind = 'install') steps FROM jobs WHERE id = $1", [jobId]);
  assert(j.stage === 'in_progress' && j.steps === installIds.length, 'crew steps did not start the job', j);
  step('in_progress');

  // A sales rep who leaves the company mid-job: access off, job still finishes, then turned back on.
  if (R.chance(0.04) && (await q1("SELECT m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1 AND m.tenant_id = $2", [salesEmail, co.tenantId])).role === 'sales') {
    const ownerC = await as(co.users.owner[0].email, co.slug);
    const uid = (await q1('SELECT id FROM users WHERE email = $1', [salesEmail])).id;
    let t = await ownerC.post('/api/onboarding/team-update', { user: uid, status: 'disabled' });
    assert(t.location?.search.includes('m=updated'), 'could not turn off a rep', decodeURIComponent(t.location?.href ?? ''));
    const gone = await sales.get(`/jobs/${jobId}`);
    assert(gone.status !== 200 || gone.text.includes('name="password"'), 'a turned-off rep still had access', gone.status);
    sessions.delete(salesEmail);
    const relog = await new Client().post('/api/auth/login', { email: salesEmail, password: PW, tenant: co.slug });
    assert(relog.location?.pathname !== '/', 'a turned-off rep could sign in');
    t = await ownerC.post('/api/onboarding/team-update', { user: uid, status: 'active' });
    assert(t.location?.search.includes('m=updated'), 'could not turn the rep back on'); cover('rep_disabled');
  }

  // 10. Job costs (labor, materials, dump), sometimes double-tapped.
  let costs = [['materials', Math.round(pos[0].total_cents * (1 + s.materialTaxRate))], ['labor', opt.laborCents], ['dump', s.dumpCents]];
  for (const [category, cents] of costs) {
    const taps2 = R.chance(0.1) ? 2 : 1; if (taps2 === 2) cover('double_tap_cost');
    await Promise.all(Array.from({ length: taps2 }, () => books.post(`/api/jobs/${jobId}/costs`, { category, vendor: 'Sim Vendor', note: category, amount: (cents / 100).toFixed(2), date: todayChicago() })));
  }
  if (R.chance(0.15)) { // two office people add different costs to the same job at the same moment
    const other = await usersIn(by(['office', 'owner', 'manager']));
    await Promise.all([books.post(`/api/jobs/${jobId}/costs`, { category: 'permit', vendor: 'City', note: 'permit', amount: '150.00', date: todayChicago() }),
      other.post(`/api/jobs/${jobId}/costs`, { category: 'permit', vendor: 'City', note: 'inspection', amount: '75.00', date: todayChicago() })]);
    const pm = await q1("SELECT count(*)::int n, sum(amount_cents)::int s FROM job_costs WHERE job_id = $1 AND category = 'permit'", [jobId]);
    assert(pm.n === 2 && pm.s === 22500, 'simultaneous different costs not both saved', pm);
    costs.push(['permit', 22500]); cover('concurrent_office_edits');
  }
  const kc = await q1('SELECT COALESCE(sum(amount_cents),0)::int s, count(*)::int n FROM job_costs WHERE job_id = $1 AND voided_at IS NULL', [jobId]);
  assert(kc.n === costs.length + (costs.some((c) => c[0] === 'permit') ? 1 : 0) && kc.s === costs.reduce((a, c) => a + c[1], 0), 'job costs recorded wrong', kc);

  // 11. Complete, invoice, final payment, close.
  const closer = await usersIn(by(['office', 'owner', 'manager']));
  r = await closer.post(`/api/jobs/${jobId}/move`, { from: 'in_progress', to: 'complete' });
  assert(qp(r, 'm') === 'moved', 'in_progress->complete refused', decodeURIComponent(r.location?.href ?? ''));
  if (track === 'insurance') { // certificate of completion: make, both sign, queue for the carrier (never actually sent)
    r = await closer.post(`/api/jobs/${jobId}/claim`, { action: 'make' });
    assert(r.location?.pathname.endsWith('/certificate'), 'certificate not made', decodeURIComponent(r.location?.href ?? ''));
    for (const who of ['rep', 'homeowner']) {
      const sg = await closer.post(`/api/jobs/${jobId}/certificate/sign`, { who, name: hoName.replace(/<[^>]+>/g, '').trim(), signature: file(PNG, 'image/png', 'sig.png'), consent: 'yes', loc: 'shared', lat: '36.1627', lng: '-86.7816', acc: '15', tz: 'America/Chicago' });
      assert(sg.status === 200, `certificate ${who} signature failed`, { status: sg.status, text: sg.text.slice(0, 120) });
    }
    r = await closer.post(`/api/jobs/${jobId}/claim`, { action: 'send' });
    assert(qp(r, 'm') === 'coc_sent', 'certificate not queued', decodeURIComponent(r.location?.href ?? ''));
    cover('certificate');
  }
  r = await closer.post(`/api/jobs/${jobId}/move`, { from: 'complete', to: 'invoiced' });
  assert(qp(r, 'm') === 'moved', 'complete->invoiced refused', decodeURIComponent(r.location?.href ?? ''));
  const inv = await q('SELECT amount_cents, invoice_number FROM job_invoices WHERE job_id = $1', [jobId]);
  assert(inv.length === 1 && inv[0].amount_cents === price, 'invoice wrong', inv);
  r = await closer.post(`/api/jobs/${jobId}/move`, { from: 'invoiced', to: 'closed' });
  if (track === 'retail' || price > 0) assert(qp(r, 'm') === 'blocked', 'closed with money still owed');
  const paidSoFar = (await q1('SELECT COALESCE(sum(amount_cents),0)::int s FROM job_payments WHERE job_id = $1 AND voided_at IS NULL', [jobId])).s;
  const due = price - paidSoFar;
  let parts = [['final', R.pick(['check', 'ach', 'financing']), due]];
  if (track === 'insurance') {
    // Independent claim math: first check = scope + supplements - depreciation - deductible; homeowner = deductible + upgrades.
    const approvedTotal = claimVals.scope + claimVals.supp;
    const firstCheck = approvedTotal - claimVals.dep - claimVals.ded;
    const upgrades = Math.max(0, price - approvedTotal);
    parts = price >= approvedTotal && paidSoFar === 0 && firstCheck > 0
      ? [['insurance', 'insurance_check', firstCheck], ['deductible', 'check', claimVals.ded], ...(upgrades ? [['final', 'check', upgrades]] : []), ...(claimVals.dep ? [['insurance', 'insurance_check', claimVals.dep]] : [])]
      : [['insurance', 'insurance_check', due]];
    cover('claim_money');
  }
  const overpay = R.chance(0.06) ? 5000 : 0;
  for (const [pi, [kind, method, cents]] of parts.entries()) {
    if (overpay && pi === parts.length - 1) { // the homeowner pays $50 too much: refused until confirmed (or never, by company rule)
      r = await books.post(`/api/jobs/${jobId}/payments`, { kind, method, amount: ((cents + overpay) / 100).toFixed(2), received: todayChicago(), reference: `Final ${runNo}` });
      assert(qp(r, 'pp')?.includes('more than'), 'an overpayment went in without confirming', decodeURIComponent(r.location?.href ?? ''));
      r = await books.post(`/api/jobs/${jobId}/payments`, { kind, method, amount: ((cents + overpay) / 100).toFixed(2), received: todayChicago(), reference: `Final ${runNo}`, overpay: '1' });
      if (rules.overpayment === 'block') {
        assert(qp(r, 'pp')?.includes("doesn't take overpayments"), 'an overpayment went in at a company that blocks them', decodeURIComponent(r.location?.href ?? ''));
        r = await books.post(`/api/jobs/${jobId}/payments`, { kind, method, amount: (cents / 100).toFixed(2), received: todayChicago(), reference: `Final ${runNo}` });
        cover('overpay_blocked_by_rule');
      }
    } else {
      r = await books.post(`/api/jobs/${jobId}/payments`, { kind, method, amount: (cents / 100).toFixed(2), received: todayChicago(), reference: `Final ${runNo}` });
    }
    assert(qp(r, 'm') === 'paid', 'final payment refused', decodeURIComponent(r.location?.href ?? ''));
  }
  if (overpay && rules.overpayment === 'confirm') {
    r = await closer.post(`/api/jobs/${jobId}/move`, { from: 'invoiced', to: 'closed' });
    assert(qp(r, 'm') === 'blocked' && decodeURIComponent(r.location.search).includes('refund'), 'closed with an unrefunded overpayment', decodeURIComponent(r.location?.href ?? ''));
    const refunder = byRoles(rules.refundRoles.filter((x) => ['owner', 'manager', 'office'].includes(x)));
    const mgr = await usersIn(refunder);
    r = await mgr.post(`/api/jobs/${jobId}/payments`, { kind: 'refund', method: 'check', amount: '50.00', received: todayChicago(), reference: 'Returned overpayment' });
    assert(qp(r, 'm') === 'paid', 'refund refused', decodeURIComponent(r.location?.href ?? ''));
    const au = await q1("SELECT count(*)::int n FROM audit_log WHERE entity_id = $1 AND action IN ('payment.refund', 'payment.overpaid')", [jobId]);
    assert(au.n === 2, 'overpayment/refund not in the audit log', au); cover('overpay_refund');
  }
  if (track === 'insurance' && R.chance(0.4)) {
    r = await closer.post(`/api/jobs/${jobId}/move`, { from: 'invoiced', to: 'depreciation_release' });
    assert(qp(r, 'm') === 'moved', 'depreciation step refused'); cover('depreciation');
    r = await closer.post(`/api/jobs/${jobId}/move`, { from: 'depreciation_release', to: 'closed' });
  } else r = await closer.post(`/api/jobs/${jobId}/move`, { from: 'invoiced', to: 'closed' });
  assert(qp(r, 'm') === 'moved', 'close refused after full payment', decodeURIComponent(r.location?.href ?? ''));
  if (track === 'insurance' && claimVals) {
    const page = (await closer.get(`/jobs/${jobId}`)).text.replace(/<!-- -->/g, '');
    for (const want of ['First check: received', 'Depreciation: released', 'Homeowner: paid']) assert(page.includes(want), `claim money not settled on the job page: ${want}`);
  }

  // 12. Final books for the job: independent profit-and-loss check.
  const fin = await q1(`SELECT j.stage, j.price_cents,
      (SELECT COALESCE(sum(amount_cents),0)::int FROM job_payments WHERE job_id = j.id AND voided_at IS NULL) paid,
      (SELECT COALESCE(sum(amount_cents),0)::int FROM job_costs WHERE job_id = j.id AND voided_at IS NULL) costs
      FROM jobs j WHERE j.id = $1`, [jobId]);
  assert(fin.stage === 'closed' && fin.paid === price && fin.price_cents === price, 'closed job does not balance', fin);
  const commission = Math.round(price * s.commissionRate) + Math.round(price * s.overrideRate);
  const profit = price - fin.costs - commission;
  assert(Number.isFinite(profit), 'profit not a number');
  ctx.profit = profit; ctx.price = price;
  // The homeowner's invoice page shows the right balance (zero now).
  const invTok = await q1('SELECT token FROM job_invoices WHERE job_id = $1', [jobId]);
  const ip = await new Client('ho').get(`/invoice/${invTok.token}`);
  assert(ip.status === 200 && ip.text.includes('$0.00'), 'invoice page balance wrong', ip.status);
  // Commission: pay it once (double tap sometimes), overpaying is refused.
  const hasRep = (await q1('SELECT sales_rep_id FROM jobs WHERE id = $1', [jobId])).sales_rep_id !== null;
  const comm = hasRep ? sell.commission : 0;
  if (!hasRep) {
    const nr = await books.post('/api/books', { job: jobId, amount: '10.00', date: todayChicago(), back: '/books' });
    assert(qp(nr, 'e')?.includes('no salesperson'), 'commission paid on a job with no salesperson'); cover('commission_no_rep');
  } else {
  const ctaps = R.chance(0.15) ? 2 : 1; if (ctaps === 2) cover('double_tap_commission');
  if (hasRep) await Promise.all(Array.from({ length: ctaps }, () => books.post('/api/books', { job: jobId, amount: (comm / 100).toFixed(2), date: todayChicago(), back: '/books' })));
  const over = await books.post('/api/books', { job: jobId, amount: '1.00', date: todayChicago(), back: '/books' });
  assert(qp(over, 'e'), 'commission overpay was allowed');
  }
  const cp = await q1('SELECT COALESCE(sum(amount_cents),0)::int s, count(*)::int n FROM commission_payments WHERE job_id = $1 AND voided_at IS NULL', [jobId]);
  assert(cp.s === comm && cp.n === (hasRep ? 1 : 0), 'commission paid wrong', { want: comm, got: cp });
  cover('commission');
  // Books export: the job's row matches money worked out independently.
  const jobNo = (await q1('SELECT job_number FROM jobs WHERE id = $1', [jobId])).job_number;
  const exp = await (await as(co.users.owner[0].email, co.slug)).get(`/api/books/export?from=${todayChicago(-1)}&to=${todayChicago(1)}`);
  const ownerC = await as(co.users.owner[0].email, co.slug); await inDivision(ownerC, division);
  const csv = (await ownerC.get(`/api/books/export?from=${todayChicago(-1)}&to=${todayChicago(1)}`)).text;
  const row = csv.split('\n').find((l) => l.startsWith(`${jobNo},`));
  assert(row, 'job missing from the books export', { jobNo, head: csv.slice(0, 200) });
  const cells = row.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, ''));
  const head = csv.split('\n')[0].split(',');
  const col = (name) => Math.round(Number(cells[head.indexOf(name)]) * 100);
  const expCosts = costs.reduce((a, c) => a + c[1], 0) + opt.deliveryCents + opt.projectManagementCents + coCost + sell.commission + sell.override;
  assert(col('Contract') === price, 'books contract wrong', { app: col('Contract'), want: price });
  assert(col('Costs') === expCosts, 'books costs wrong', { app: col('Costs'), want: expCosts });
  assert(col('Profit') === price - expCosts, 'books profit wrong', { app: col('Profit'), want: price - expCosts });
  assert(col('Collected') === price && col('Balance') === 0, 'books collected/balance wrong', { c: col('Collected'), b: col('Balance') });
  assert(col('Commission paid') === comm, 'books commission paid wrong', col('Commission paid'));
  cover('books_verified');
  // Another company's office person can't see or touch this job.
  const other = companies.find((c) => c.slug !== co.slug);
  const spy = await as(other.users.owner[0].email, other.slug);
  const sp = await spy.get(`/jobs/${jobId}`);
  assert(sp.status === 404 || (sp.status === 200 && !sp.text.includes(lead.street)), 'another company could open this job', sp.status);
  const before = (await q1('SELECT count(*)::int n FROM job_payments WHERE job_id = $1', [jobId])).n;
  await spy.post(`/api/jobs/${jobId}/payments`, { kind: 'other', method: 'cash', amount: '1.00', received: todayChicago(), reference: 'spy' });
  await spy.post(`/api/jobs/${jobId}/move`, { from: 'closed', to: 'lost' });
  const after = await q1('SELECT count(*)::int n, (SELECT stage FROM jobs WHERE id = $1) stage FROM job_payments WHERE job_id = $1', [jobId]);
  assert(after.n === before && after.stage === 'closed', 'another company changed this job', after);
  cover('cross_company_blocked'); cover(`track_${track}`); cover(`division_${division}`); step('closed');
  return ctx;
}

async function loseJob(c, jobId, from, ctx) {
  const r = await c.post(`/api/jobs/${jobId}/move`, { from, to: 'lost' });
  assert(qp(r, 'm') === 'moved', 'could not mark lost', decodeURIComponent(r.location?.href ?? ''));
  const waiting = await q1("SELECT count(*)::int n FROM outbox WHERE job_id = $1 AND status IN ('waiting_approval','ready','needs_setup')", [jobId]);
  assert(waiting.n === 0, 'messages still waiting for a lost job', waiting);
  const r2 = await c.post(`/api/jobs/${jobId}/move`, { from: 'lost', to: 'sold' });
  assert(qp(r2, 'm') !== 'moved', 'a lost job moved again');
  cover('lost'); ctx.steps.push('lost'); return ctx;
}

// ---------- main loop with checkpoint ----------
let runNo = ck.totalRuns;
while (ck.consecutive < TARGET && Date.now() - started < MAX_MS) {
  runNo++;
  const t0 = Date.now();
  try {
    const before5xx = timings.filter((x) => x.status >= 500).length;
    const ctx = await oneRun(runNo);
    const bad = timings.filter((x) => x.status >= 500);
    assert(bad.length === before5xx, 'the server returned an error page', bad.slice(before5xx));
    ck.totalRuns++; ck.consecutive++; ck.bestStreak = Math.max(ck.bestStreak, ck.consecutive);
    log('runs.jsonl', { run: runNo, ok: true, ms: Date.now() - t0, company: ctx.company, division: ctx.division, end: ctx.steps.at(-1) });
  } catch (e) {
    ck.totalRuns++; ck.failures++;
    log('runs.jsonl', { run: runNo, ok: false, ms: Date.now() - t0, error: String(e?.message ?? e), kind: e instanceof AssertionError ? 'assertion' : 'error', stack: e instanceof AssertionError ? undefined : e?.stack?.split('\n').slice(0, 4).join(' | '), streakLost: ck.consecutive });
    console.log(`RUN ${runNo} FAILED after streak ${ck.consecutive}: ${e?.message ?? e}`);
    ck.consecutive = 0;
    writeFileSync(CK, JSON.stringify(ck, null, 1));
    if (args['stop-on-fail'] !== 'no') break;
  }
  if (runNo % 10 === 0) writeFileSync(CK, JSON.stringify(ck, null, 1));
}
writeFileSync(CK, JSON.stringify(ck, null, 1));
const t = timings.filter((x) => x.status < 500); const sorted = t.map((x) => x.ms).sort((a, b) => a - b);
console.log(JSON.stringify({ totalRuns: ck.totalRuns, consecutive: ck.consecutive, failures: ck.failures, requests: timings.length, server5xx: timings.filter((x) => x.status >= 500).length, p50: sorted[Math.floor(sorted.length * 0.5)]?.toFixed(1), p95: sorted[Math.floor(sorted.length * 0.95)]?.toFixed(1), max: sorted.at(-1)?.toFixed(1) }));
await closeDb();
process.exit(0);
