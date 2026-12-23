// End-to-end billing check on the private test copy: agreement signing, Stripe messages (signed here with the
// test copy's made-up webhook secret), late payment notice, the daily job making the account read-only, every
// change refused while read-only (billing still works), and full access back after paying.
// Run: node billing-sim.mjs   (puts the company back to its beta subscription afterwards)
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { STATE, BASE, Client, q, q1, closeDb, login } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-small-2');
const owner = co.users.owner[0].email;
const sales = co.users.sales?.[0]?.email;
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };

const before = await q1('SELECT * FROM tenant_subscriptions WHERE tenant_id = $1', [co.tenantId]);
// Start unsigned each run, so the agreement step is tested every time.
await q('DELETE FROM terms_acceptances WHERE tenant_id = $1', [co.tenantId]);
const sign = (payload, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', 'whsec_sim_only').update(`${t}.${payload}`).digest('hex')}`;
async function hook(id, type, object, { badSig = false } = {}) {
  const payload = JSON.stringify({ id, type, data: { object } });
  const res = await fetch(`${BASE}/api/billing/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': badSig ? sign(payload).replace(/v1=./, 'v1=0') : sign(payload) },
    body: payload,
  });
  return { status: res.status, body: await res.text() };
}
const cron = (secret) => fetch(`${BASE}/api/cron/billing`, { headers: secret ? { authorization: `Bearer ${secret}` } : {} });

try {
  const c = new Client('owner');
  await login(c, owner, PW);
  await c.post('/api/division', { division: 'roofing', next: '/' });

  let r = await c.get('/settings/billing');
  check('owner opens Billing', r.status === 200 && /Subscription agreement/.test(r.text), r.status);
  check('test mode is shown honestly', /test mode/.test(r.text));
  const version = Number(r.text.match(/name="version" value="(\d+)"/)?.[1]);
  r = await c.post('/api/billing', { action: 'checkout', plan: 'professional' });
  check('checkout waits for the agreement', /agreement/.test(r.location?.searchParams.get('e') ?? ''), r.location?.href);
  r = await c.post('/api/billing', { action: 'accept_terms', version, signer_name: 'Sim Owner', signer_title: 'Owner', agree: 'yes' });
  check('owner signs the agreement', r.location?.search.includes('m=signed'), r.location?.href);
  r = await c.post('/api/billing', { action: 'checkout', plan: 'professional' });
  check('a plan without a Stripe price is refused plainly', /available online/.test(r.location?.searchParams.get('e') ?? ''), r.location?.href);

  if (sales) {
    const s = new Client('sales');
    await login(s, sales, PW);
    r = await s.get('/settings/billing');
    check('sales can\'t open Billing', r.status !== 200, r.status);
    r = await s.post('/api/billing', { action: 'portal' });
    check('sales can\'t use billing actions', r.status === 403, r.status);
  }

  // Stripe messages.
  check('unsigned or forged messages are refused', (await hook('evt_sim_bad', 'invoice.paid', { customer: 'x' }, { badSig: true })).status === 400);
  const customer = `cus_sim_${co.tenantId.slice(0, 8)}`;
  let h = await hook(`evt_sim_c_${Date.now()}`, 'customer.subscription.created', {
    id: 'sub_sim', customer, status: 'active', metadata: { tenant_id: co.tenantId },
    current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400, items: { data: [{ id: 'si', price: { id: 'price_unknown' } }] },
  });
  let sub = await q1('SELECT status, stripe_customer_id FROM tenant_subscriptions WHERE tenant_id = $1', [co.tenantId]);
  check('a signed subscription message makes the account active', h.status === 200 && sub.status === 'active' && sub.stripe_customer_id === customer, { h, sub });
  h = await hook(`evt_sim_f_${Date.now()}`, 'invoice.payment_failed', { customer });
  r = await c.get('/home');
  check('a failed payment shows a notice and everything still works', /payment didn/.test(r.text) && r.status === 200);

  // The grace period runs out; the daily job makes the account read-only.
  await q("UPDATE tenant_subscriptions SET past_due_since = CURRENT_DATE - 30 WHERE tenant_id = $1", [co.tenantId]);
  check('the daily job refuses without its secret', (await cron(null)).status === 401);
  const cr = await cron('sim-cron-secret');
  sub = await q1('SELECT status FROM tenant_subscriptions WHERE tenant_id = $1', [co.tenantId]);
  check('after the grace period the account becomes read-only', cr.status === 200 && sub.status === 'restricted', { status: cr.status, sub });

  r = await c.get('/home');
  check('read-only notice on every page', r.status === 200 && /read-only/.test(r.text));
  r = await c.post('/api/jobs', { first_name: 'Locked', last_name: 'Out', address: '1 Main St' });
  check('changes go to Billing while read-only', r.location?.pathname === '/settings/billing' && r.location.search.includes('locked'), r.location?.href);
  r = await c.req('POST', '/api/settings/statuses', { form: { action: 'add', label: 'x' }, headers: { accept: 'application/json' } });
  check('scripts get a clear refusal while read-only', r.status === 402, r.status);
  r = await c.get('/settings/billing');
  check('Billing still opens while read-only', r.status === 200 && /read-only/.test(r.text));
  r = await c.post('/api/billing', { action: 'portal' });
  check('the owner can still reach payment while read-only', r.status === 303 && r.location?.pathname === '/settings/billing', r.location?.href);
  if (sales) {
    const s = new Client('sales2');
    await login(s, sales, PW);
    await s.post('/api/division', { division: 'roofing', next: '/' });
    r = await s.post('/api/jobs', { first_name: 'Locked', last_name: 'Out', address: '1 Main St' });
    check('salespeople can\'t change things either', r.location?.pathname === '/settings/billing', r.location?.href);
  }

  // Paying gives everything back.
  await hook(`evt_sim_p_${Date.now()}`, 'invoice.paid', { customer });
  sub = await q1('SELECT status FROM tenant_subscriptions WHERE tenant_id = $1', [co.tenantId]);
  r = await c.get('/home');
  check('paying gives full access back', sub.status === 'active' && !/read-only/.test(r.text), sub);
} finally {
  await q('DELETE FROM terms_acceptances WHERE tenant_id = $1', [co.tenantId]);
  await q(`UPDATE tenant_subscriptions SET status = $2, past_due_since = $3, stripe_customer_id = $4, stripe_subscription_id = $5,
           stripe_price_id = NULL, cancel_at_period_end = false, current_period_end = $6, last_paid_at = NULL, last_payment_failed_at = NULL
           WHERE tenant_id = $1`,
    [co.tenantId, before.status, before.past_due_since, before.stripe_customer_id, before.stripe_subscription_id, before.current_period_end]);
  await closeDb();
}
const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ checks: results.length, failed: failed.length, failures: failed }, null, 2));
process.exit(failed.length ? 1 : 0);
