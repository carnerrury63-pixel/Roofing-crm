// End-to-end check of signing in to the CRM with your work email, against a stand-in for Google and Microsoft on
// 127.0.0.1:3199 (the test copy is pointed there). Nothing real is sent.
// Covers: accepting an invite with Google (and refusing the wrong account), signing in again by the account's id,
// forged and stolen answers, an unlinked account, emailing a homeowner from the rep's own address, the lockout
// when the email account is shut off, getting back in once it's on again, the owner stopping email sign-in,
// Microsoft, and another company not being able to touch any of it.
// Run: node email-signin-sim.mjs
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { STATE, BASE, Client, q, q1, closeDb, login } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1');
const other = companies.find((c) => c.slug === 'sim-small-1');
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };
const n = Date.now() % 100000;
const RITA = `rita${n}@simroof.test`;
const MO = `mo${n}@simroof.test`;

// ---------- The stand-in ----------
const people = {
  rita: { sub: `g-rita-${n}`, email: RITA },
  wrong: { sub: `g-other-${n}`, email: `someone${n}@gmail.test` },
  stranger: { sub: `g-stranger-${n}`, email: `stranger${n}@simroof.test` },
  mo: { tid: 'tenant-sim', oid: `oid-mo-${n}`, email: MO },
};
const revoked = new Set();
const sent = [];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const body = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => ok(d)); });
let lastAuthorize = null;
const fake = createServer(async (req, res) => {
  const raw = await body(req);
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)); };
  const form = new URLSearchParams(raw);
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/google/token' || url.pathname === '/microsoft/token') {
    const ms = url.pathname.startsWith('/microsoft');
    if (form.get('client_secret') !== (ms ? 'sim-ms-secret' : 'sim-google-secret')) return json(401, { error: 'invalid_client' });
    if (form.get('grant_type') === 'authorization_code') {
      const [who, prompt] = (form.get('code') ?? '').split('~');
      const p = people[who];
      if (!p) return json(400, { error: 'invalid_grant' });
      if (revoked.has(who)) return json(400, { error: 'invalid_grant' });
      // Like Google: a long-lived key only on a fresh "Allow".
      const refresh = ms || prompt === 'consent' ? `rt-${who}` : undefined;
      if (ms) return json(200, { access_token: `at-${who}`, refresh_token: refresh, scope: 'openid email profile User.Read Mail.Send', id_token: `${b64({ alg: 'none' })}.${b64({ tid: p.tid, oid: p.oid })}.x` });
      return json(200, { access_token: `at-${who}`, ...(refresh ? { refresh_token: refresh } : {}), scope: 'openid email profile https://www.googleapis.com/auth/gmail.send', id_token: `${b64({ alg: 'none' })}.${b64({ sub: p.sub, email: p.email, email_verified: true, name: who })}.x` });
    }
    const who = (form.get('refresh_token') ?? '').replace(/^rt-/, '');
    if (!people[who] || revoked.has(who)) return json(400, { error: 'invalid_grant' });
    return json(200, { access_token: `at-${who}` });
  }
  if (url.pathname === '/microsoft/me') {
    const who = (req.headers.authorization ?? '').replace('Bearer at-', '');
    const p = people[who];
    return p ? json(200, { id: p.oid, mail: p.email, displayName: who }) : json(401, {});
  }
  if (url.pathname === '/google/send') {
    const who = (req.headers.authorization ?? '').replace('Bearer at-', '');
    if (!people[who] || revoked.has(who)) return json(401, {});
    sent.push({ via: 'google', who, mime: Buffer.from(JSON.parse(raw).raw, 'base64url').toString('utf8') });
    return json(200, { id: `g-${sent.length}` });
  }
  if (url.pathname === '/microsoft/send') {
    const who = (req.headers.authorization ?? '').replace('Bearer at-', '');
    sent.push({ via: 'microsoft', who, msg: JSON.parse(raw).message });
    return json(202);
  }
  json(404, {});
});
await new Promise((ok) => fake.listen(3199, '127.0.0.1', ok));

/** Taps a Sign in with Google/Microsoft link and comes back from the stand-in as `who`. */
async function viaProvider(c, startPath, who, { forgeState = false, giveTo = null } = {}) {
  const r = await c.get(startPath);
  const go = r.location;
  if (!go || go.origin !== 'http://127.0.0.1:3199') return { start: r };
  lastAuthorize = go;
  const provider = go.pathname.startsWith('/microsoft') ? 'microsoft' : 'google';
  const state = forgeState ? `x${go.searchParams.get('state').slice(1)}` : go.searchParams.get('state');
  const code = `${who}~${go.searchParams.get('prompt')}`;
  const back = await (giveTo ?? c).get(`/api/mail/callback/${provider}?code=${encodeURIComponent(code)}&state=${state}`);
  return { start: r, go, back };
}
async function invite(owner, name, email) {
  const r = await owner.post('/api/onboarding/team', { name, email, phone: '', title: '', role: 'sales', division: 'roofing' });
  const m = r.text.match(/https?:\/\/[^"'<\s]+\/setup\/[A-Za-z0-9_-]+/);
  return m ? new URL(m[0]).pathname.split('/').pop() : null;
}

try {
  const o = new Client('owner');
  await login(o, co.users.owner[0].email, PW);
  await o.post('/api/division', { division: 'roofing', next: '/' });
  // The company mailbox is off, so anything sent proves it went from the rep's own address.
  await q('UPDATE mail_connections SET disconnected_at = now(), token_locked = NULL WHERE tenant_id = $1 AND disconnected_at IS NULL', [co.tenantId]);

  let page = await new Client().get('/login');
  check('login screen offers Sign in with Google and Microsoft', /api\/auth\/email\/google\?mode=signin/.test(page.text) && /api\/auth\/email\/microsoft\?mode=signin/.test(page.text));

  // Invite Rita.
  const token = await invite(o, 'Rita Rep', RITA);
  check('owner invites a rep and gets a link', token, '');
  const rita = new Client('rita');
  page = await rita.get(`/setup/${token}`);
  check('invite page leads with "Sign in with your work email"', /Sign in with your work email/.test(page.text) && page.text.includes(`mode=invite&amp;t=${token}`));

  let r = await viaProvider(rita, `/api/auth/email/google?mode=invite&t=${token}`, 'wrong');
  check('Google is asked for send-only permission and a fresh Allow', /gmail\.send/.test(lastAuthorize.searchParams.get('scope')) && !/readonly|modify|mail\.google\.com/.test(lastAuthorize.searchParams.get('scope')) && lastAuthorize.searchParams.get('prompt') === 'consent' && lastAuthorize.searchParams.get('login_hint') === RITA);
  check('the wrong Google account is refused, naming the right one', r.back.location?.pathname === `/setup/${token}` && r.back.location.searchParams.get('e') === 'wrong_account', r.back.location?.href);
  check('nothing linked for the wrong account', !(await q1('SELECT 1 FROM user_identities WHERE email = $1', [people.wrong.email])));

  r = await viaProvider(rita, `/api/auth/email/google?mode=invite&t=${token}`, 'rita', { forgeState: true });
  check('a forged answer is refused', !rita.cookies.has('session') && r.back.location?.pathname !== '/home' && !(await q1('SELECT 1 FROM user_identities WHERE email = $1', [RITA])), r.back.location?.href);

  const thief = new Client('thief');
  r = await viaProvider(rita, `/api/auth/email/google?mode=invite&t=${token}`, 'rita', { giveTo: thief });
  check('an answer stolen into another browser does nothing', !thief.cookies.has('session') && r.back.location?.pathname !== '/home', r.back.location?.href);

  r = await viaProvider(rita, `/api/auth/email/google?mode=invite&t=${token}`, 'rita');
  check('Rita accepts her invite with Google and is signed in', r.back.location?.pathname === '/home' && rita.cookies.has('session'), r.back.location?.href);
  const ritaUser = await q1('SELECT id FROM users WHERE email = $1', [RITA]);
  const ident = await q1('SELECT * FROM user_identities WHERE user_id = $1 AND unlinked_at IS NULL', [ritaUser.id]);
  check('link saved by the account id, sending allowed, key locked', ident?.subject === people.rita.sub && ident.can_send && ident.token_locked?.startsWith('v1.') && !ident.token_locked.includes('rt-rita'), ident);
  check('her invite is accepted', (await q1('SELECT status FROM memberships WHERE user_id = $1 AND tenant_id = $2', [ritaUser.id, co.tenantId])).status === 'active');
  check('the invite link is used up', (await new Client().get(`/setup/${token}`)).status === 200 && !(await q1('SELECT 1 FROM password_setup_tokens WHERE user_id = $1 AND used_at IS NULL', [ritaUser.id])));
  page = await rita.get('/home');
  check('Rita works in the CRM', page.status === 200);

  // Sign out, sign back in (Google gives no new long-lived key this time).
  await rita.post('/api/auth/logout', {});
  const rita2 = new Client('rita2');
  r = await viaProvider(rita2, '/api/auth/email/google?mode=signin', 'rita');
  check('signing in again asks only to pick the account', lastAuthorize.searchParams.get('prompt') === 'select_account');
  check('Rita signs in with Google', r.back.location?.pathname === '/home' && rita2.cookies.has('session'), r.back.location?.href);
  check('her saved key is kept', (await q1('SELECT token_locked FROM user_identities WHERE id = $1', [ident.id])).token_locked === ident.token_locked);

  const s = new Client('stranger');
  r = await viaProvider(s, '/api/auth/email/google?mode=signin', 'stranger');
  check('an email account nobody invited gets no way in', r.back.location?.pathname === '/login' && r.back.location.searchParams.get('e') === 'not_linked' && !s.cookies.has('session'), r.back.location?.href);

  // Rita emails a homeowner a quote: it goes from her own address.
  const lead = await rita2.post('/api/jobs', { origin: 'company', name: `Hal Homeowner ${n}`, phone: '6155550177', email: `hal${n}@homeowner.example.test`, street: `${n} Oak St`, city: 'Nashville', state: 'TN', zip: '37201', track: 'retail', source: 'web', locale: 'en', rep: '' });
  const jobId = lead.location?.pathname.split('/')[2];
  await o.post(`/api/jobs/${jobId}/measurement`, { squares: '24', pitch: '6', eave: '120', rake: '80', ridge: '30', hip: '0', valley: '10', penetrations: '2', layers: '1', decking: '0', source: 'EagleView' });
  const meas = await q1('SELECT id FROM roof_measurements WHERE job_id = $1 ORDER BY entered_at DESC LIMIT 1', [jobId]);
  await o.post(`/api/jobs/${jobId}/measurement/check`, { measurement: meas.id });
  await o.post(`/api/jobs/${jobId}/quote`, {});
  page = await rita2.get(`/jobs/${jobId}`);
  check('Rita can email the homeowner with no company mailbox connected', page.status === 200 && !/Connect Gmail or Outlook in Settings/.test(page.text.split('Email the quote')[1]?.slice(0, 400) ?? ''));
  const before = sent.length;
  r = await rita2.post(`/api/jobs/${jobId}/email`, { what: 'quote', to: `hal${n}@homeowner.example.test`, subject: 'Your roof quote', body: 'Here is your quote.' });
  const mail = sent[before];
  check('the quote goes out from Rita\'s own Gmail', mail?.via === 'google' && mail.who === 'rita' && new RegExp(`^From: .*<${RITA}>`, 'm').test(mail.mime), { r: r.location?.href, mail: mail?.mime?.slice(0, 200) });
  check('the Outbox records her address', (await q1("SELECT from_address FROM outbox WHERE job_id = $1 AND kind = 'homeowner_quote' ORDER BY created_at DESC LIMIT 1", [jobId]))?.from_address === RITA);

  // The company shuts off Rita's email account.
  revoked.add('rita');
  await q("UPDATE user_identities SET last_checked_at = now() - interval '1 hour' WHERE id = $1", [ident.id]);
  page = await rita2.get('/home');
  check('her next click signs her out of the CRM', page.status === 307 || page.status === 303 || /\/login/.test(page.location?.pathname ?? ''), { status: page.status, loc: page.location?.href });
  const after = await q1('SELECT blocked_at, can_send FROM user_identities WHERE id = $1', [ident.id]);
  check('the link is marked locked out and stops sending', after.blocked_at && !after.can_send, after);
  check('every session of hers is ended', !(await q1('SELECT 1 FROM sessions WHERE user_id = $1 AND revoked_at IS NULL', [ritaUser.id])));
  page = await o.get('/onboarding/team');
  check('the owner sees she\'s locked out', /Locked out: their Google account/.test(page.text));
  const rita3 = new Client('rita3');
  r = await viaProvider(rita3, '/api/auth/email/google?mode=signin', 'rita');
  check('while the account is off, she can\'t sign back in', !rita3.cookies.has('session'), r.back?.location?.href);
  const pw = await new Client().post('/api/auth/login', { email: RITA, password: 'anything-long-enough-1' });
  check('and no password gets her in', !/\/home/.test(pw.location?.pathname ?? ''), pw.location?.href);

  // The regular run catches people who are signed in but idle.
  revoked.delete('rita');
  const rita4 = new Client('rita4');
  r = await viaProvider(rita4, '/api/auth/email/google?mode=signin', 'rita');
  // First answer has no long-lived key, so it asks once more for Allow, then signs in.
  const hop = r.back.location;
  check('once the account is back on, signing in asks for Allow again', hop?.pathname === '/api/auth/email/google' && hop.searchParams.get('again') === '1', hop?.href);
  r = await viaProvider(rita4, `${hop.pathname}${hop.search}`, 'rita');
  check('and she\'s back in, sending again', r.back.location?.pathname === '/home' && rita4.cookies.has('session') && (await q1('SELECT can_send, blocked_at FROM user_identities WHERE id = $1', [ident.id])).can_send, r.back.location?.href);

  revoked.add('rita');
  await q("UPDATE user_identities SET last_checked_at = now() - interval '1 hour' WHERE id = $1", [ident.id]);
  const env = JSON.parse(readFileSync(`${STATE}/env.json`, 'utf8'));
  const cronSecret = env.cronSecret ?? process.env.CRON_SECRET;
  if (cronSecret) {
    const cr = await fetch(`${BASE}/api/cron/outbox`, { headers: { authorization: `Bearer ${cronSecret}` } });
    const cj = await cr.json();
    check('the regular run locks out an idle signed-in rep', cj.accounts?.locked >= 1 && !(await q1('SELECT 1 FROM sessions WHERE user_id = $1 AND revoked_at IS NULL', [ritaUser.id])), cj);
  }
  revoked.delete('rita');

  // Owner stops Rita's email sign-in.
  const xo = new Client('other-owner');
  await login(xo, other.users.owner[0].email, PW);
  await xo.post('/api/division', { division: 'roofing', next: '/' });
  r = await xo.post('/api/onboarding/team-update', { user: ritaUser.id, who: 'Rita', unlink: '1' });
  check('another company can\'t stop her email sign-in', (await q1('SELECT 1 FROM user_identities WHERE id = $1 AND unlinked_at IS NULL', [ident.id])) !== null, r.location?.href);
  r = await o.post('/api/onboarding/team-update', { user: ritaUser.id, who: 'Rita', unlink: '1' });
  check('owner stops her email sign-in and gets a fresh link to send her', /\/setup\/[A-Za-z0-9_-]+/.test(r.text) && (await q1('SELECT 1 FROM user_identities WHERE id = $1 AND unlinked_at IS NULL', [ident.id])) === null, r.status);

  // Microsoft.
  const mtoken = await invite(o, 'Mo Rep', MO);
  const mo = new Client('mo');
  r = await viaProvider(mo, `/api/auth/email/microsoft?mode=invite&t=${mtoken}`, 'mo');
  check('a rep accepts with Microsoft', r.back.location?.pathname === '/home' && mo.cookies.has('session'), r.back.location?.href);
  check('Microsoft link is by directory and person id', (await q1("SELECT subject FROM user_identities WHERE email = $1 AND unlinked_at IS NULL", [MO]))?.subject === `tenant-sim:${people.mo.oid}`);
  check('Microsoft is asked for Mail.Send only', /Mail\.Send/.test(lastAuthorize.searchParams.get('scope')) && !/Mail\.Read/.test(lastAuthorize.searchParams.get('scope')));
  page = await mo.get('/account');
  check('Your sign-in page shows Microsoft linked and sending', page.status === 200 && /Microsoft/.test(page.text) && /signs in and sends/.test(page.text));
} catch (e) {
  check('run finished', false, e.stack);
} finally {
  fake.close();
  await closeDb();
}
const bad = results.filter((x) => !x.ok);
for (const x of results) console.log(`${x.ok ? 'PASS' : 'FAIL'} ${x.name}${x.ok ? '' : ` ${JSON.stringify(x.extra)?.slice(0, 500)}`}`);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
