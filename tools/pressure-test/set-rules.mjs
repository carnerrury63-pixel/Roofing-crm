// Gives each synthetic company its own money and approval rules through the settings page.
import { readFileSync } from 'node:fs';
import { Client, STATE, assert, login, closeDb, q } from './lib.mjs';
const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const PLANS = [
  {}, // defaults
  { override_role: ['manager', 'office'], override_stage: ['ready', 'closed'], rep_discount: 'percent', rep_pct: '5', floor_role: ['manager'], credit_role: ['manager'], refund_role: ['manager', 'office'], overpayment: 'confirm' },
  { override_role: [], override_stage: ['closed'], rep_discount: 'none', floor_role: [], credit_role: [], refund_role: [], overpayment: 'block' },
  { override_role: ['manager', 'production'], override_stage: ['ready', 'claim_filed', 'closed'], rep_discount: 'floor', floor_role: ['manager'], credit_role: ['manager', 'office'], refund_role: ['manager'], overpayment: 'block', require_agreement: 'on' },
];
// Commission plans, one per company in turn (blank = the Pricing commission %).
const PAY = [
  null,
  { basis: 'contract', company_rate: '8', self_rate: '12', pay_on: 'sold' },
  { basis: 'profit', company_rate: '20', self_rate: '30', pay_on: 'deposit' },
  { basis: 'contract', company_rate: '', self_rate: '15', pay_on: 'sold', special: '11' },
];
for (const [i, co] of companies.entries()) {
  const pay = PAY[(i + 1) % PAY.length];
  if (pay !== null) {
    const c = new Client(); await login(c, co.users.owner[0].email, PW, co.slug);
    const { special, ...rest } = pay;
    const ids = special ? (await q('SELECT id FROM users WHERE lower(email) = ANY($1)', [co.users.sales.map((u) => u.email.toLowerCase())])).map((x) => x.id) : [];
    const body = special ? { ...rest, rep: ids, rep_rate: ids.map(() => special) } : rest;
    const r = await c.post('/api/settings/commissions', body);
    assert(r.location?.search.includes('m=saved'), 'commission plan not saved', r.location?.href);
  }
  const plan = PLANS[i % PLANS.length];
  if (Object.keys(plan).length === 0) continue;
  const c = new Client(); await login(c, co.users.owner[0].email, PW, co.slug);
  const r = await c.post('/api/settings/approvals', plan);
  assert(r.location?.search.includes('m=saved'), 'rules not saved', r.location?.href);
  console.log(co.slug, 'rules', i % PLANS.length);
}
await closeDb();
