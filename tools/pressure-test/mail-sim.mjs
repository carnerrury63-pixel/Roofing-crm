// End-to-end check of email from the company's own Gmail or Outlook, against a stand-in for Google and Microsoft
// on 127.0.0.1:3199 (the test copy is pointed there). Nothing real is ever sent.
// Covers: connecting (and refusing forged or stolen sign-ins), the key stored locked, a test email, emailing the
// quote and the agreement with PDFs, header tricks, old messages not sending by themselves, Send now, approving
// sends at once, bounces, a revoked permission, disconnecting, Outlook, and who can't do any of it.
// Run: node mail-sim.mjs
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { STATE, BASE, Client, q, q1, closeDb, login } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1');
const other = companies.find((c) => c.slug === 'sim-small-1');
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };

// ---------- The stand-in ----------
const sent = [];
let refuseRefresh = false;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (email) => `${b64({ alg: 'none' })}.${b64({ email, email_verified: true, name: 'Sim Office' })}.x`;
const body = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => ok(d)); });
const fake = createServer(async (req, res) => {
  const raw = await body(req);
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)); };
  const form = new URLSearchParams(raw);
  if (req.url === '/google/token' || req.url === '/microsoft/token') {
    const ms = req.url.startsWith('/microsoft');
    if (form.get('client_secret') !== (ms ? 'sim-ms-secret' : 'sim-google-secret')) return json(401, { error: 'invalid_client' });
    if (form.get('grant_type') === 'authorization_code') {
      if (form.get('code') !== 'good') return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: ms ? 'ma1' : 'ga1', refresh_token: ms ? 'mr1' : 'gr1', scope: ms ? 'Mail.Send' : 'openid email https://www.googleapis.com/auth/gmail.send', ...(ms ? {} : { id_token: idToken('office@simroof.test') }) });
    }
    if (refuseRefresh) return json(400, { error: 'invalid_grant' });
    return json(200, { access_token: ms ? 'ma2' : 'ga2' });
  }
  if (req.url === '/microsoft/me') return json(200, { mail: 'Desk@SimRoof.test', displayName: 'Sim Desk' });
  if (req.url === '/google/send') {
    if (req.headers.authorization !== 'Bearer ga2') return json(401, { error: 'bad token' });
    const mime = Buffer.from(JSON.parse(raw).raw, 'base64url').toString('utf8');
    if (/^To: .*bounce@/m.test(mime)) return json(400, { error: 'invalid to' });
    sent.push({ via: 'google', mime });
    return json(200, { id: `g-${sent.length}` });
  }
  if (req.url === '/microsoft/send') {
    if (req.headers.authorization !== 'Bearer ma2') return json(401, {});
    sent.push({ via: 'microsoft', msg: JSON.parse(raw).message });
    return json(202);
  }
  json(404, {});
});
await new Promise((ok) => fake.listen(3199, '127.0.0.1', ok));

const madeIds = [];
let jobId;
try {
  const o = new Client('owner');
  await login(o, co.users.owner[0].email, PW);
  await o.post('/api/division', { division: 'roofing', next: '/' });
  // Start clean.
  await q('UPDATE mail_connections SET disconnected_at = now(), token_locked = NULL WHERE tenant_id = $1 AND disconnected_at IS NULL', [co.tenantId]);

  let page = await o.get('/settings/email');
  check('owner sees Connect Gmail and Outlook', page.status === 200 && /api\/mail\/connect\/google/.test(page.text) && /api\/mail\/connect\/microsoft/.test(page.text));

  // Connect Gmail.
  let r = await o.get('/api/mail/connect/google');
  const go = r.location;
  check('Connect goes to Google with send-only permission', go?.origin === 'http://127.0.0.1:3199' && /gmail\.send/.test(go.searchParams.get('scope')) && !/mail\.google\.com|readonly|modify/.test(go.searchParams.get('scope')), go?.href);
  const state = go.searchParams.get('state');
  check('Google is asked for ongoing permission', go.searchParams.get('access_type') === 'offline');
  r = await o.get(`/api/mail/callback/google?code=good&state=forged${state.slice(6)}`);
  check('a forged sign-in answer is refused', r.location?.searchParams.get('e') === 'state', r.location?.href);
  r = await o.get('/api/mail/connect/google');
  const state2 = r.location.searchParams.get('state');
  const thief = new Client('other');
  await login(thief, other.users.owner[0].email, PW);
  await thief.post('/api/division', { division: 'roofing', next: '/' });
  r = await thief.get(`/api/mail/callback/google?code=good&state=${state2}`);
  check('a stolen sign-in answer is refused in another browser', r.location?.searchParams.get('e') === 'state', r.location?.href);
  check('the other company got no mailbox', !(await q1('SELECT 1 FROM mail_connections WHERE tenant_id = $1 AND disconnected_at IS NULL', [other.tenantId])));
  r = await o.get(`/api/mail/callback/google?code=good&state=${state2}`);
  check('Gmail connects', r.location?.searchParams.get('m') === 'connected', r.location?.href);
  const box = await q1('SELECT email, provider, token_locked FROM mail_connections WHERE tenant_id = $1 AND disconnected_at IS NULL', [co.tenantId]);
  check('mailbox saved', box?.email === 'office@simroof.test' && box.provider === 'google', box);
  check('the key is stored locked, not readable', box && !box.token_locked.includes('gr1') && box.token_locked.startsWith('v1.'));
  r = await o.get(`/api/mail/callback/google?code=good&state=${state2}`);
  check('the same answer can\'t be used twice', r.location?.searchParams.get('e') === 'state');

  // Test email.
  r = await o.post('/api/mail', { action: 'test' });
  check('test email sent', r.location?.searchParams.get('m') === 'test', r.location?.href);
  check('test went to the mailbox itself, from it', /^To: .*<office@simroof\.test>\r$/m.test(sent.at(-1)?.mime ?? '') && /^From: .*<office@simroof\.test>\r$/m.test(sent.at(-1)?.mime ?? ''), sent.at(-1)?.mime.slice(0, 300));

  // A job with a quote and an agreement.
  const j = await q1(`SELECT j.id, j.customer_id FROM jobs j WHERE j.tenant_id = $1 AND j.division = 'roofing'
      AND EXISTS (SELECT 1 FROM quotes qq WHERE qq.job_id = j.id) AND EXISTS (SELECT 1 FROM job_agreements a WHERE a.job_id = j.id AND a.voided_at IS NULL) LIMIT 1`, [co.tenantId]);
  jobId = j.id;
  await q('UPDATE customers SET email = $2 WHERE id = $1', [j.customer_id, 'homeowner@simroof.test']);
  page = await o.get(`/jobs/${jobId}`);
  check('job page offers Email the quote and agreement', /Email the quote/.test(page.text) && /Email the agreement/.test(page.text));

  const n0 = sent.length;
  r = await o.post(`/api/jobs/${jobId}/email`, { what: 'quote', to: '', subject: 'Your roof quote', body: 'Hi, your quote is attached.' });
  check('quote emailed', /Quote emailed/.test(r.location?.searchParams.get('mm') ?? ''), r.location?.href);
  const qm = sent.at(-1)?.mime ?? '';
  check('quote went to the homeowner', sent.length === n0 + 1 && qm.includes('To: <homeowner@simroof.test>') || /To: .*<homeowner@simroof\.test>/.test(qm));
  check('quote PDF attached', /Content-Type: application\/pdf; name="Roof quote - /.test(qm));
  const pdfB64 = qm.split('Content-Transfer-Encoding: base64\r\n\r\n')[2]?.split('\r\n--')[0].replace(/\r\n/g, '');
  check('attached quote is a real PDF', Buffer.from(pdfB64 ?? '', 'base64').subarray(0, 5).toString() === '%PDF-');
  const qRow = await q1("SELECT id, status, from_address, provider_message_id FROM outbox WHERE job_id = $1 AND kind = 'homeowner_quote' ORDER BY created_at DESC LIMIT 1", [jobId]);
  madeIds.push(qRow.id);
  check('Outbox shows it sent, from the mailbox', qRow.status === 'sent' && qRow.from_address === 'office@simroof.test' && /^g-/.test(qRow.provider_message_id), qRow);

  r = await o.post(`/api/jobs/${jobId}/email`, { what: 'contract', to: 'homeowner@simroof.test', subject: 'Your agreement', body: 'Attached.' });
  check('agreement emailed', /Agreement emailed/.test(r.location?.searchParams.get('mm') ?? ''), r.location?.href);
  check('agreement PDF attached', /name="Agreement - /.test(sent.at(-1)?.mime ?? ''));

  r = await o.post(`/api/jobs/${jobId}/email`, { what: 'quote', to: 'homeowner@simroof.test', subject: 'Hi\r\nBcc: evil@attacker.test', body: 'x' });
  const inj = sent.at(-1)?.mime ?? '';
  check('subject tricks can\'t add hidden recipients', !/^Bcc:/mi.test(inj) && /^Subject: Hi Bcc: evil@attacker\.test\r$/m.test(inj), inj.slice(0, 300));
  r = await o.post(`/api/jobs/${jobId}/email`, { what: 'quote', to: 'homeowner@simroof.test\r\nBcc: evil@attacker.test', subject: 'x', body: 'x' });
  check('address tricks are refused', /doesn.t look right/.test(r.location?.searchParams.get('me') ?? ''), r.location?.href);

  // Bounce.
  r = await o.post(`/api/jobs/${jobId}/email`, { what: 'quote', to: 'bounce@simroof.test', subject: 'x', body: 'x' });
  check('a turned-down email says so', /not sent yet/i.test(r.location?.searchParams.get('me') ?? ''), r.location?.href);
  const bounced = await q1("SELECT id, status FROM outbox WHERE job_id = $1 AND to_address = 'bounce@simroof.test' ORDER BY created_at DESC LIMIT 1", [jobId]);
  madeIds.push(bounced.id);
  check('a turned-down email stops instead of retrying', bounced.status === 'failed', bounced);

  // Old messages don't send by themselves; Send now sends them.
  const old = await q1(`INSERT INTO outbox (tenant_id, division, job_id, kind, channel, to_name, to_address, subject, body, status, approved_at, created_at)
      VALUES ($1, 'roofing', $2, 'homeowner_install_dates', 'email', 'Home', 'homeowner@simroof.test', 'Old one', 'Old', 'ready', now() - interval '3 days', now() - interval '3 days') RETURNING id`, [co.tenantId, jobId]);
  madeIds.push(old.id);
  const n1 = sent.length;
  let cron = await fetch(`${BASE}/api/cron/outbox`, { headers: { authorization: 'Bearer sim-cron-secret' } });
  check('the regular run works', cron.status === 200);
  check('a message from before connecting doesn\'t send by itself', sent.length === n1 && (await q1('SELECT status FROM outbox WHERE id = $1', [old.id])).status === 'ready');
  r = await o.post('/api/outbox', { id: old.id, decision: 'send', back: '/outbox' });
  check('Send now sends it', r.location?.searchParams.get('m') === 'sent' && sent.length === n1 + 1, r.location?.href);
  page = await o.get('/outbox?show=sent');
  check('Outbox shows who it went out from', /from office@simroof\.test/.test(page.text));

  // Approving sends at once.
  const waiting = await q1(`INSERT INTO outbox (tenant_id, division, job_id, kind, channel, to_name, to_address, subject, body, status)
      VALUES ($1, 'roofing', $2, 'homeowner_invoice', 'email', 'Home', 'homeowner@simroof.test', 'Invoice', 'Inv', 'waiting_approval') RETURNING id`, [co.tenantId, jobId]);
  madeIds.push(waiting.id);
  const n2 = sent.length;
  await o.post('/api/outbox', { id: waiting.id, decision: 'approve', back: '/outbox' });
  check('approving sends right away', sent.length === n2 + 1 && (await q1('SELECT status FROM outbox WHERE id = $1', [waiting.id])).status === 'sent');
  cron = await fetch(`${BASE}/api/cron/outbox`, { headers: { authorization: 'Bearer sim-cron-secret' } });
  check('nothing sends twice on the next run', sent.length === n2 + 1);
  check('the regular run needs its secret', (await fetch(`${BASE}/api/cron/outbox`)).status === 401);

  // Permission taken away.
  refuseRefresh = true;
  r = await o.post('/api/mail', { action: 'test' });
  check('a taken-away permission is explained', /taken away|expired/i.test(r.location?.searchParams.get('problem') ?? ''), r.location?.href);
  page = await o.get('/settings/email');
  check('settings shows the problem', /taken away or expired/.test(page.text));
  refuseRefresh = false;

  // Who can't.
  const s = new Client('sales');
  await login(s, co.users.sales[0].email, PW);
  await s.post('/api/division', { division: 'roofing', next: '/' });
  check('salesperson can\'t connect a mailbox', (await s.get('/api/mail/connect/google')).status === 403);
  check('salesperson can\'t disconnect or test', (await s.post('/api/mail', { action: 'disconnect' })).status === 403);
  check('salesperson can\'t open Email settings', (await s.get('/settings/email')).status !== 200 || !/Disconnect/.test((await s.get('/settings/email')).text));
  check('another company can\'t email this job', (await thief.post(`/api/jobs/${jobId}/email`, { what: 'quote', subject: 'x', body: 'x' })).status === 404);
  check('another company\'s Email page shows no mailbox', !/office@simroof/.test((await thief.get('/settings/email')).text));
  const cross = await fetch(`${BASE}/api/mail`, { method: 'POST', body: new URLSearchParams({ action: 'disconnect' }), headers: { cookie: o.cookieHeader(), origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' } });
  check('disconnecting from another website is refused', cross.status === 403);

  // Disconnect.
  await o.post('/api/mail', { action: 'disconnect' });
  check('disconnect forgets the key', !(await q1('SELECT 1 FROM mail_connections WHERE tenant_id = $1 AND token_locked IS NOT NULL', [co.tenantId])));
  r = await o.post(`/api/jobs/${jobId}/email`, { what: 'quote', to: 'homeowner@simroof.test', subject: 'x', body: 'x' });
  check('nothing sends after disconnecting', /Connect Gmail or Outlook/.test(r.location?.searchParams.get('me') ?? ''), r.location?.href);
  const parked = await q1("SELECT id FROM outbox WHERE job_id = $1 AND kind = 'homeowner_quote' ORDER BY created_at DESC LIMIT 1", [jobId]);
  madeIds.push(parked.id);

  // Outlook.
  r = await o.get('/api/mail/connect/microsoft');
  const ms = r.location;
  check('Connect goes to Microsoft with send-only permission', /Mail\.Send/.test(ms.searchParams.get('scope')) && !/Mail\.Read/.test(ms.searchParams.get('scope')));
  r = await o.get(`/api/mail/callback/microsoft?code=good&state=${ms.searchParams.get('state')}`);
  check('Outlook connects', r.location?.searchParams.get('m') === 'connected', r.location?.href);
  const n3 = sent.length;
  r = await o.post(`/api/jobs/${jobId}/email`, { what: 'contract', to: 'homeowner@simroof.test', subject: 'Agreement', body: 'Attached.' });
  const m = sent.at(-1);
  check('Outlook sends with the PDF', sent.length === n3 + 1 && m.via === 'microsoft' && m.msg.toRecipients[0].emailAddress.address === 'homeowner@simroof.test' && m.msg.attachments[0].contentType === 'application/pdf', m?.msg);
  const msRow = await q1("SELECT id, from_address FROM outbox WHERE job_id = $1 AND kind = 'homeowner_contract' ORDER BY created_at DESC LIMIT 1", [jobId]);
  madeIds.push(msRow.id);
  check('Outlook mailbox address is used', msRow.from_address === 'desk@simroof.test', msRow);
  r = await o.get('/api/mail/callback/microsoft?error=access_denied&state=x');
  check('saying No at Microsoft connects nothing', r.location?.searchParams.get('e') === 'declined');

  const hist = await q("SELECT action FROM audit_log WHERE tenant_id = $1 AND action LIKE 'mail.%'", [co.tenantId]);
  check('connecting and disconnecting are in the history', hist.some((h) => h.action === 'mail.connected') && hist.some((h) => h.action === 'mail.disconnected'));
} finally {
  await q('UPDATE mail_connections SET disconnected_at = now(), token_locked = NULL WHERE tenant_id = $1 AND disconnected_at IS NULL', [co.tenantId]);
  if (jobId) await q("DELETE FROM outbox WHERE job_id = $1 AND (kind IN ('homeowner_quote', 'homeowner_contract') OR id = ANY($2::uuid[]))", [jobId, madeIds]);
  await q("DELETE FROM outbox WHERE tenant_id = $1 AND kind = 'mail_test'", [co.tenantId]);
  await closeDb();
  fake.close();
}
const failed = results.filter((x) => !x.ok);
for (const x of failed) console.log('FAIL', x.name, JSON.stringify(x.extra ?? ''));
console.log(JSON.stringify({ checks: results.length, failed: failed.length, emailsToStandIn: sent.length }));
process.exit(failed.length ? 1 : 0);
