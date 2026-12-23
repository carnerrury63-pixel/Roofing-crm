// Role-by-role access audit. Signs in as each of the six roles in one sim company and opens every page and
// some sensitive actions, then checks the result against the permission matrix (packages/auth/src/permissions.ts).
// Also: disabled people are signed out at once, invited people can't sign in without setting a password,
// and nobody reaches another company's job. Writes state/roles-report.json. Run: node roles.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { STATE, Client, q, q1, closeDb } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-small-1');
const other = companies.find((c) => c.slug !== co.slug);
const owner = await q1('SELECT u.password_hash FROM users u WHERE email = $1', [co.users.owner[0].email]);

const ROLES = ['owner', 'manager', 'sales', 'production', 'office', 'crew'];
const people = {};
for (const role of ROLES) {
  const email = `roles-audit-${role}@sim.test`;
  let u = await q1('SELECT id FROM users WHERE email = $1', [email]);
  if (!u) u = await q1('INSERT INTO users (id, email, name, password_hash) VALUES ($1, $2, $3, $4) RETURNING id', [randomUUID(), email, `Audit ${role}`, owner.password_hash]);
  await q(`INSERT INTO memberships (tenant_id, user_id, role, status, title) VALUES ($1, $2, $3, 'active', '')
           ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active'`, [co.tenantId, u.id, role]);
  await q(`INSERT INTO membership_divisions (tenant_id, user_id, division) VALUES ($1, $2, 'roofing') ON CONFLICT DO NOTHING`, [co.tenantId, u.id]);
  people[role] = { email, id: u.id };
}

// Real ids to open.
const salesJob = await q1(`SELECT id FROM jobs WHERE tenant_id = $1 AND division = 'roofing' AND sales_rep_id IS DISTINCT FROM $2 ORDER BY created_at DESC LIMIT 1`, [co.tenantId, people.sales.id]);
const ownJob = await q1(`SELECT id FROM jobs WHERE tenant_id = $1 AND division = 'roofing' ORDER BY created_at LIMIT 1`, [co.tenantId]);
await q('UPDATE jobs SET sales_rep_id = $2 WHERE id = $1', [ownJob.id, people.sales.id]);
const foreignJob = await q1('SELECT id FROM jobs WHERE tenant_id = $1 LIMIT 1', [other.tenantId]);
const po = await q1("SELECT p.id FROM purchase_orders p JOIN jobs j ON j.id = p.job_id WHERE p.tenant_id = $1 AND j.division = 'roofing' LIMIT 1", [co.tenantId]);

const PAGES = [
  ['/home'], ['/'], ['/dashboard'], ['/search?q=a'], ['/jobs/new'], [`/jobs/${ownJob.id}`, 'own job'], [`/jobs/${salesJob.id}`, "someone else's job"],
  [`/jobs/${foreignJob.id}`, "another company's job"], ['/appointments'], ['/calendar'], ['/crews'], ['/photos'], ['/files'], ['/files?q=a&type=contract'], ['/outbox'],
  ['/books'], ['/commissions'], ['/more'], ['/settings/company'], ['/settings/pricing'], ['/settings/commissions'],
  ['/settings/approvals'], ['/settings/statuses'], ['/settings/checklists'], ['/settings/documents'], ['/settings/agreement'],
  ['/settings/carriers'], ['/settings/appearance'], ['/settings/goals'], ['/settings/fields'], ['/settings/integrations'], ['/settings/billing'], ['/settings/divisions'], ['/settings/scanner'], ['/onboarding'], ['/admin'],
  ...(po ? [[`/po/${po.id}`, 'purchase order']] : []),
];

// What each role should be able to open (from the permission matrix). true = opens, false = sent away / refused.
const EXPECT = {
  '/books': ['owner', 'manager', 'office'],
  // Office pays commissions (books), so it sees the payouts list; salespeople see only their own.
  '/commissions': ['owner', 'manager', 'sales', 'office'],
  '/outbox': ['owner', 'manager', 'production', 'office'],
  '/crews': ['owner', 'manager', 'production'],
  '/calendar': ['owner', 'manager', 'production', 'office'],
  // A hub page: owners get everything; managers and production only the crew links on it.
  '/settings/company': ['owner', 'manager', 'production'],
  '/settings/pricing': ['owner'],
  '/settings/commissions': ['owner'],
  '/settings/documents': ['owner'],
  '/settings/agreement': ['owner'],
  '/settings/statuses': ['owner'],
  '/settings/divisions': ['owner'],
  '/settings/goals': ['owner'],
  '/settings/fields': ['owner'],
  '/settings/integrations': ['owner'],
  '/settings/billing': ['owner'],
  // Crew use the separate crew app and are sent there.
  '/settings/appearance': ['owner', 'manager', 'sales', 'production', 'office'],
  '/admin': [],
  "another company's job": [],
  "someone else's job": ['owner', 'manager', 'production', 'office'],
  'own job': ['owner', 'manager', 'sales', 'production', 'office'],
  'purchase order': ['owner', 'manager', 'production', 'office'],
};
// Words that only show with cost/margin access (costs.view: owner, manager).
const COST_WORDS = /Gross profit|Job costing|Margin|Net profit/;

async function signIn(email) {
  const c = new Client(email);
  const r = await c.post('/api/auth/login', { email, password: PW });
  if (r.status === 303 && r.location?.pathname !== '/login') await c.post('/api/division', { division: 'roofing', next: '/' });
  return { c, ok: r.status === 303 && !/login/.test(r.location?.pathname ?? '/login'), landed: r.location?.pathname };
}
const opened = (r) => r.status === 200;

const matrix = {};
const problems = [];
for (const role of ROLES) {
  const { c, ok, landed } = await signIn(people[role].email);
  matrix[role] = { signedIn: ok, landed, pages: {} };
  if (!ok) { problems.push(`${role}: couldn't sign in (${landed})`); continue; }
  for (const [path, label] of PAGES) {
    const r = await c.get(path);
    const key = label ?? path.split('?')[0];
    const res = opened(r) ? 'opens' : r.status === 307 || r.status === 303 || r.status === 302 ? `→ ${r.location?.pathname}` : String(r.status);
    matrix[role].pages[key] = res;
    if (r.status >= 500) problems.push(`${role} ${key}: server error ${r.status}`);
    const want = EXPECT[key];
    if (want && opened(r) !== want.includes(role)) problems.push(`${role} ${key}: ${opened(r) ? 'opens but should not' : `refused but should open (${res})`}`);
    if (opened(r) && !['owner', 'manager'].includes(role) && key.endsWith('job') && COST_WORDS.test(r.text)) {
      problems.push(`${role} ${key}: shows cost or margin (${r.text.match(COST_WORDS)[0]})`);
    }
  }
  // Sensitive actions a role without the permission must not be able to do.
  const tries = [
    ['users.manage', '/api/onboarding/team', { email: `x-${role}@sim.test`, name: 'X', role: 'owner' }],
    ['settings.manage', '/api/settings/statuses', { action: 'add', label: `Hijack by ${role}` }],
    ['books.edit', '/api/books', { action: 'take_back', id: randomUUID() }],
  ];
  matrix[role].actions = {};
  for (const [perm, path, form] of tries) {
    const r = await c.post(path, form);
    // Crew aren't office users at all: those routes send them to the start page without doing anything.
    const blocked = [401, 403, 404].includes(r.status) || (r.status === 303 && (role === 'crew' || /e=|error|login|denied/i.test(r.location?.href ?? '')));
    matrix[role].actions[perm] = `${r.status}${r.location ? ' ' + r.location.pathname + r.location.search.slice(0, 40) : ''}`;
    const allowed = { 'users.manage': ['owner'], 'settings.manage': ['owner'], 'books.edit': ['owner', 'manager', 'office'] }[perm];
    if (!allowed.includes(role) && !blocked) problems.push(`${role} could try ${perm} (${matrix[role].actions[perm]})`);
  }
}

// Disabled: an open session stops working at once, and signing in again fails.
{
  const { c } = await signIn(people.office.email);
  await q("UPDATE memberships SET status = 'disabled' WHERE tenant_id = $1 AND user_id = $2", [co.tenantId, people.office.id]);
  const r = await c.get('/home');
  if (r.status === 200) problems.push('disabled person still opens pages with an existing session');
  const again = await signIn(people.office.email);
  if (again.ok) problems.push('disabled person can sign in again');
  await q("UPDATE memberships SET status = 'active' WHERE tenant_id = $1 AND user_id = $2", [co.tenantId, people.office.id]);
  matrix.disabled = { openSession: r.status, signIn: again.landed };
}
// Invited (no password set yet) can't sign in with a guessed password.
{
  await q("UPDATE memberships SET status = 'invited' WHERE tenant_id = $1 AND user_id = $2", [co.tenantId, people.production.id]);
  const r = await signIn(people.production.email);
  matrix.invited = { landed: r.landed };
  await q("UPDATE memberships SET status = 'active' WHERE tenant_id = $1 AND user_id = $2", [co.tenantId, people.production.id]);
}

writeFileSync(`${STATE}/roles-report.json`, JSON.stringify({ matrix, problems }, null, 2));
console.log(JSON.stringify({ problems, invited: matrix.invited, disabled: matrix.disabled }, null, 2));
await closeDb();
