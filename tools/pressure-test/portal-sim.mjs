// End-to-end check of the homeowner portal on the private test copy: the office makes a private link, the homeowner
// opens it signed out, sees their options, signs the agreement and a document with the "sign electronically" box,
// downloads the PDFs; turned-off, made-up and other-company links open nothing; the office sees "opened" counts.
// Run: node portal-sim.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { STATE, BASE, Client, q, q1, closeDb, login, todayChicago } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1');
const other = companies.find((c) => c.slug === 'sim-small-1');
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 900 }, (_, i) => i % 251)]);
const sig = () => new File([PNG], 'sig.png', { type: 'image/png' });
const ev = { consent: 'yes', loc: 'shared', lat: '36.1626638', lng: '-86.7816016', acc: '12', tz: 'America/Chicago' };
const pdfText = (bytes) => { writeFileSync('/tmp/portal.pdf', bytes); return execFileSync('pdftotext', ['-layout', '/tmp/portal.pdf', '-']).toString(); };

/** A homeowner: no sign-in, same site. */
async function ho(method, path, form) {
  const init = { method, redirect: 'manual', headers: { origin: BASE, 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1' } };
  if (form) { const f = new FormData(); for (const [k, v] of Object.entries(form)) f.set(k, v); init.body = f; }
  const res = await fetch(BASE + path, init);
  const buf = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, bytes: buf, text: new TextDecoder().decode(buf), type: res.headers.get('content-type') ?? '' };
}

try {
  const o = new Client('owner');
  await login(o, co.users.owner[0].email, PW);
  await o.post('/api/division', { division: 'roofing', next: '/' });

  // A fresh job up to a saved choice, the normal way.
  const n = Date.now() % 100000;
  let r = await o.post('/api/jobs', { origin: 'company', name: `Portal Tester ${n}`, phone: '6155550142', email: `portal${n}@homeowner.example.test`, street: `${n} Portal Ln`, city: 'Nashville', state: 'TN', zip: '37201', track: 'retail', source: 'web', locale: 'en', rep: '' });
  const jobId = r.location.pathname.split('/')[2];
  await o.post(`/api/jobs/${jobId}/measurement`, { squares: '28', pitch: '6', eave: '140', rake: '90', ridge: '40', hip: '0', valley: '20', penetrations: '3', layers: '1', decking: '0', source: 'EagleView' });
  const meas = await q1('SELECT id FROM roof_measurements WHERE job_id = $1 ORDER BY entered_at DESC LIMIT 1', [jobId]);
  await o.post(`/api/jobs/${jobId}/measurement/check`, { measurement: meas.id });
  await o.post(`/api/jobs/${jobId}/quote`, {});
  const quote = await q1('SELECT options, price_list_id FROM quotes WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [jobId]);
  check('test job quoted', quote && quote.options.length > 0, quote);

  // Office makes a link (before any agreement).
  r = await o.post(`/api/jobs/${jobId}/portal`, { action: 'make' }, { headers: { accept: 'application/json' } });
  const link = JSON.parse(r.text).link;
  check('office makes a portal link', r.status === 200 && /\/h\/[A-Za-z0-9_-]{30,}$/.test(link ?? ''), r.text);
  const token = link.split('/h/')[1];
  const stored = await q1('SELECT * FROM portal_links WHERE job_id = $1', [jobId]);
  check('only a fingerprint of the link is stored', stored && !JSON.stringify(stored).includes(token));

  let page = await ho('GET', `/h/${token}`);
  check('homeowner opens the portal signed out', page.status === 200 && page.text.includes('Portal') && page.text.includes(`${n} Portal Ln`), page.status);
  check('portal shows the roof options with prices', quote.options.every((x) => page.text.includes(x.name ?? x.key)) && /\$\d/.test(page.text));
  check('portal hides costs and profit', !/gross profit|commission|labor cost/i.test(page.text));
  check('portal is kept out of search engines', /noindex/.test(page.text));

  // Pick an option with a color, write up the agreement.
  const opt = quote.options[0];
  const fieldLine = opt.materialLines.find((l) => l.role === 'field');
  r = await o.post(`/api/jobs/${jobId}/selection`, { option: opt.key, signed: todayChicago(), [`color_${opt.key}_field`]: fieldLine.itemNumber });
  r = await o.post(`/api/jobs/${jobId}/agreement`, { action: 'prepare' });
  const ag = await q1('SELECT id, price_cents FROM job_agreements WHERE job_id = $1 AND voided_at IS NULL', [jobId]);
  check('agreement written up', ag, r.location?.href);

  page = await ho('GET', `/h/${token}`);
  check('portal now shows the agreement to sign', page.text.includes('Sign the agreement'));
  check('portal says what is waiting on the homeowner', /Waiting on you/i.test(page.text), page.text.slice(0, 400));

  // Sign without the box: refused.
  r = await ho('POST', `/api/h/${token}/agreement/sign`, { agreement: ag.id, name: 'Portal Tester', signature: sig() });
  check('signing without the "sign electronically" box is refused', r.status === 400 && /sign electronically/i.test(r.text), r.text);
  // From another site: refused.
  const cross = await fetch(`${BASE}/api/h/${token}/agreement/sign`, { method: 'POST', headers: { origin: 'https://evil.example' }, body: new FormData() });
  check('signing from another website is refused', cross.status === 403, cross.status);
  // Made-up link: refused, never "signed".
  r = await ho('POST', `/api/h/${'x'.repeat(43)}/agreement/sign`, { agreement: ag.id, name: 'Portal Tester', signature: sig(), ...ev });
  check('a made-up link signs nothing', r.status === 404, r);
  // Wrong agreement id: refused.
  r = await ho('POST', `/api/h/${token}/agreement/sign`, { agreement: '00000000-0000-4000-8000-000000000000', name: 'Portal Tester', signature: sig(), ...ev });
  check('another agreement id is refused', r.status === 400, r.text);
  check('still unsigned', !(await q1('SELECT homeowner_signed_at FROM job_agreements WHERE id = $1', [ag.id])).homeowner_signed_at);

  // Real signature.
  r = await ho('POST', `/api/h/${token}/agreement/sign`, { agreement: ag.id, name: 'Portal Tester', signature: sig(), ...ev });
  check('homeowner signs the agreement from the portal', r.status === 200, r.text);
  const rec = await q1("SELECT * FROM signature_records WHERE subject = 'agreement' AND subject_id = $1", [ag.id]);
  check('signature record saved: remote, location, device', rec && rec.signed_remotely === true && Number(rec.latitude) === 36.162664 && /iPhone/.test(rec.user_agent ?? ''), rec);
  r = await ho('POST', `/api/h/${token}/agreement/sign`, { agreement: ag.id, name: 'Portal Tester', signature: sig(), ...ev });
  check('signing twice is refused', r.status === 400, r.text);

  const agPdf = await ho('GET', `/api/h/${token}/agreement/pdf`);
  check('signed agreement PDF downloads from the portal', agPdf.status === 200 && agPdf.type.includes('pdf'), agPdf.status);
  const agText = pdfText(agPdf.bytes);
  check('agreement PDF shows the date and coordinates under the signature', /Signed electronically/.test(agText) && agText.includes('36.16266, -86.78160'), agText.slice(-800));

  page = await ho('GET', `/h/${token}`);
  check('portal shows the agreement as signed and hides the options', /signed/i.test(page.text) && !page.text.includes('Sign the agreement'));

  // A document to sign.
  const tmpl = await q1("SELECT id FROM document_templates WHERE tenant_id = $1 AND archived_at IS NULL AND kind = 'text' LIMIT 1", [co.tenantId]);
  await o.post(`/api/jobs/${jobId}/documents`, { action: 'prepare', template: tmpl.id });
  const doc = await q1('SELECT id FROM job_documents WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [jobId]);
  page = await ho('GET', `/h/${token}`);
  check('portal shows the document to sign', page.text.includes(`/api/h/${token}/documents/${doc.id}/sign`) || page.text.includes(doc.id), '');
  r = await ho('POST', `/api/h/${token}/documents/${doc.id}/sign`, { name: 'Portal Tester', signature: sig() });
  check('document: no box, no signature', r.status === 400, r.text);
  r = await ho('POST', `/api/h/${token}/documents/${doc.id}/sign`, { name: 'Portal Tester', signature: sig(), ...ev });
  check('homeowner signs the document from the portal', r.status === 200, r.text);
  check('document signature record saved', await q1("SELECT 1 FROM signature_records WHERE subject = 'document' AND subject_id = $1 AND signer_role = 'homeowner'", [doc.id]));
  const dPdf = await ho('GET', `/api/h/${token}/documents/${doc.id}/pdf`);
  check('signed document PDF downloads', dPdf.status === 200 && dPdf.type.includes('pdf'), dPdf.status);

  // Another company's document through this link: nothing.
  const foreign = await q1('SELECT id FROM job_documents WHERE tenant_id = $1 LIMIT 1', [other.tenantId]);
  if (foreign) {
    const f1 = await ho('GET', `/api/h/${token}/documents/${foreign.id}/pdf`);
    const f2 = await ho('POST', `/api/h/${token}/documents/${foreign.id}/sign`, { name: 'x', signature: sig(), ...ev });
    check("another company's document can't be opened or signed through this link", f1.status === 404 && f2.status !== 200, [f1.status, f2.status]);
  }
  // Another job's document in the same company: nothing.
  const sibling = await q1('SELECT id FROM job_documents WHERE tenant_id = $1 AND job_id <> $2 LIMIT 1', [co.tenantId, jobId]);
  if (sibling) {
    const s1 = await ho('GET', `/api/h/${token}/documents/${sibling.id}/pdf`);
    check("another job's document can't be opened through this link", s1.status === 404, s1.status);
  }

  // Office sees the count; email goes to the Outbox (fake mail server only).
  const opened = await q1('SELECT opened_count FROM portal_links WHERE job_id = $1', [jobId]);
  check('office sees how many times it was opened', opened.opened_count >= 4, opened);
  const jobPage = await o.get(`/jobs/${jobId}`);
  check('job page shows the Homeowner portal box', jobPage.text.includes('Homeowner portal') && /opened \d+ time/.test(jobPage.text));
  const mbox = await q1('SELECT 1 FROM mail_connections WHERE tenant_id = $1 AND disconnected_at IS NULL', [co.tenantId]).catch(() => null);
  r = await o.post(`/api/jobs/${jobId}/portal`, { action: 'email', to: `portal${n}@homeowner.example.test` });
  const queued = await q1("SELECT kind, to_address, body FROM outbox WHERE job_id = $1 AND kind = 'homeowner_portal' ORDER BY created_at DESC LIMIT 1", [jobId]).catch((e) => ({ err: e.message }));
  if (mbox) check('email of the link lands in the Outbox with the link', queued?.kind === 'homeowner_portal' && /\/h\//.test(queued.body ?? ''), queued);
  else check('without a connected mailbox, email is refused clearly', r.status === 303 && /pe=/.test(r.location?.search ?? ''), r.location?.href);

  // Turn it off: dead.
  const lid = (await q1('SELECT id FROM portal_links WHERE job_id = $1 ORDER BY created_at LIMIT 1', [jobId])).id;
  r = await o.post(`/api/jobs/${jobId}/portal`, { action: 'off', link: lid }, { headers: { accept: 'application/json' } });
  check('office turns the link off', r.status === 200, r.text);
  page = await ho('GET', `/h/${token}`);
  check('a turned-off link opens nothing', page.status === 404 || !page.text.includes(`${n} Portal Ln`), page.status);
  const dead = await ho('GET', `/api/h/${token}/agreement/pdf`);
  check('a turned-off link downloads nothing', dead.status === 404, dead.status);

  // A crew member can't make links.
  const crewUser = co.users.production?.[0];
  if (crewUser) {
    const c = new Client('crew'); await login(c, crewUser.email, PW);
    const cr = await c.post(`/api/jobs/${jobId}/portal`, { action: 'make' }, { headers: { accept: 'application/json' } });
    check('production can\'t make portal links', cr.status === 403 || cr.status === 404, cr.status);
  }
  // Another company's owner can't make one for this job.
  const oo = new Client('other'); await login(oo, other.users.owner[0].email, PW);
  await oo.post('/api/division', { division: 'roofing', next: '/' });
  const xr = await oo.post(`/api/jobs/${jobId}/portal`, { action: 'make' }, { headers: { accept: 'application/json' } });
  check("another company can't make a link for this job", xr.status !== 200, xr.status);
} catch (e) {
  check('run finished', false, e.stack);
} finally {
  await closeDb();
}
const bad = results.filter((x) => !x.ok);
for (const x of results) console.log(`${x.ok ? 'PASS' : 'FAIL'} ${x.name}${x.ok ? '' : ` ${JSON.stringify(x.extra)?.slice(0, 400)}`}`);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
