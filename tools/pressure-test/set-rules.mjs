// Gives each synthetic company its own money and approval rules through the settings page.
import { readFileSync } from 'node:fs';
import { Client, STATE, assert, login, closeDb } from './lib.mjs';
const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const PLANS = [
  {}, // defaults
  { override_role: ['manager', 'office'], override_stage: ['ready', 'closed'], rep_discount: 'percent', rep_pct: '5', floor_role: ['manager'], credit_role: ['manager'], refund_role: ['manager', 'office'], overpayment: 'confirm' },
  { override_role: [], override_stage: ['closed'], rep_discount: 'none', floor_role: [], credit_role: [], refund_role: [], overpayment: 'block' },
  { override_role: ['manager', 'production'], override_stage: ['ready', 'claim_filed', 'closed'], rep_discount: 'floor', floor_role: ['manager'], credit_role: ['manager', 'office'], refund_role: ['manager'], overpayment: 'block' },
];
for (const [i, co] of companies.entries()) {
  const plan = PLANS[i % PLANS.length];
  if (Object.keys(plan).length === 0) continue;
  const c = new Client(); await login(c, co.users.owner[0].email, PW, co.slug);
  const r = await c.post('/api/settings/approvals', plan);
  assert(r.location?.search.includes('m=saved'), 'rules not saved', r.location?.href);
  console.log(co.slug, 'rules', i % PLANS.length);
}
await closeDb();
