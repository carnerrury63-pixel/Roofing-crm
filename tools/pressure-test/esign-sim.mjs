// End-to-end check of electronic signatures on the private test copy: signing needs the "sign electronically"
// box, each signature saves its record (time, location if shared, device, fingerprints), and the signed PDF prints
// the date and coordinates small under the signature plus a signature record page.
// Run: node esign-sim.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { STATE, BASE, Client, q, q1, closeDb, login } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1');
const other = companies.find((c) => c.slug === 'sim-small-1');
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 900 }, (_, i) => i % 251)]);
const sig = () => new File([PNG], 'sig.png', { type: 'image/png' });
const pdfText = (bytes) => {
  writeFileSync('/tmp/esign.pdf', bytes);
  return execFileSync('pdftotext', ['-layout', '/tmp/esign.pdf', '-']).toString();
};
async function getBytes(c, path) {
  const res = await fetch(BASE + path, { headers: { cookie: c.cookieHeader() } });
  return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
}

let docId;
try {
  const o = new Client('owner');
  await login(o, co.users.owner[0].email, PW);
  await o.post('/api/division', { division: 'roofing', next: '/' });
  const job = await q1("SELECT id FROM jobs WHERE tenant_id = $1 AND division = 'roofing' AND stage NOT IN ('lost') ORDER BY created_at DESC LIMIT 1", [co.tenantId]);
  const tmpl = await q1("SELECT id FROM document_templates WHERE tenant_id = $1 AND archived_at IS NULL AND kind = 'text' LIMIT 1", [co.tenantId]);
  let templateId = tmpl?.id;
  if (!templateId) {
    const r = await o.post('/api/settings/documents', { action: 'create', title: 'E-sign test', body: 'I {{customer}} agree.', company_signs: 'on' });
    templateId = (await q1("SELECT id FROM document_templates WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1", [co.tenantId])).id;
    void r;
  }
  await o.post(`/api/jobs/${job.id}/documents`, { action: 'prepare', template: templateId });
  docId = (await q1('SELECT id FROM job_documents WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [job.id])).id;

  // Without the box, nothing is signed.
  let r = await o.post(`/api/jobs/${job.id}/documents/${docId}/sign`, { who: 'homeowner', name: 'Home Owner', signature: sig() });
  check('signing without agreeing to sign electronically is refused', r.status === 400 && /sign electronically/.test(r.text), r.text);
  check('nothing was signed', !(await q1('SELECT homeowner_signed_at FROM job_documents WHERE id = $1', [docId])).homeowner_signed_at);

  // Homeowner signs with location shared.
  r = await o.post(`/api/jobs/${job.id}/documents/${docId}/sign`, {
    who: 'homeowner', name: 'Home Owner', signature: sig(), consent: 'yes', loc: 'shared', lat: '36.1626638', lng: '-86.7816016', acc: '14.6', tz: 'America/Chicago',
  }, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1', 'x-forwarded-for': '203.0.113.9' } });
  check('homeowner signs', r.status === 200, r.text);
  const rec = await q1("SELECT * FROM signature_records WHERE subject = 'document' AND subject_id = $1 AND signer_role = 'homeowner'", [docId]);
  check('record saved with location', rec && Number(rec.latitude) === 36.162664 && Number(rec.longitude) === -86.781602 && rec.accuracy_m === 15, rec);
  check('record keeps the consent words and fingerprints', rec && /legal equivalent of my handwritten signature/.test(rec.consent_text) && /^[0-9a-f]{64}$/.test(rec.content_sha256) && /^[0-9a-f]{64}$/.test(rec.signature_sha256));
  check('record keeps the device and time zone', rec && /iPhone/.test(rec.user_agent ?? '') && rec.time_zone === 'America/Chicago');

  // Company signs without sharing location.
  r = await o.post(`/api/jobs/${job.id}/documents/${docId}/sign`, { who: 'company', signature: sig(), consent: 'yes', loc: 'denied', tz: 'America/Chicago' });
  const docRow = await q1('SELECT company_signs FROM job_documents WHERE id = $1', [docId]);
  if (docRow.company_signs) {
    check('company signs', r.status === 200, r.text);
    const crec = await q1("SELECT location, latitude FROM signature_records WHERE subject_id = $1 AND signer_role = 'company'", [docId]);
    check('no location kept when not shared', crec?.location === 'denied' && crec.latitude === null, crec);
  }

  // The signed PDF.
  const pdf = await getBytes(o, `/api/jobs/${job.id}/documents/${docId}/pdf`);
  const text = pdfText(pdf.bytes);
  check('PDF prints "Signed electronically" with the date under the signature', /Signed electronically [A-Z][a-z]{2} \d{1,2}, 2026/.test(text), text.slice(-1500));
  check('PDF prints the coordinates under the signature', text.includes('36.16266, -86.78160 (within 15 m)'));
  check('PDF prints the device and address', /iPhone, Safari . IP 203\.0\.113\.9/.test(text));
  if (docRow.company_signs) check('PDF says when location wasn\'t shared', text.includes('Location not shared'));
  check('PDF ends with a signature record page', /Signature record - /.test(text) && text.includes(rec.content_sha256) && /Agreed to sign electronically: Yes/.test(text));

  // On screen.
  const page = await o.get(`/jobs/${job.id}/documents/${docId}`);
  check('signed page shows the small lines under the signature', /Signed electronically/.test(page.text) && /36\.16266, -86\.78160/.test(page.text));

  // The signing screen shows the box.
  await o.post(`/api/jobs/${job.id}/documents`, { action: 'prepare', template: templateId });
  const fresh = (await q1('SELECT id FROM job_documents WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [job.id])).id;
  const signPage = await o.get(`/jobs/${job.id}/documents/${fresh}`);
  check('signing screen shows the agree-to-sign-electronically box', /legal equivalent of my handwritten signature/.test(signPage.text) && /share its location/.test(signPage.text));
  await q("UPDATE job_documents SET voided_at = now(), void_reason = 'test' WHERE id = $1", [fresh]).catch(() => {});

  // Walls.
  const oo = new Client('other');
  await login(oo, other.users.owner[0].email, PW);
  await oo.post('/api/division', { division: 'roofing', next: '/' });
  check('another company can\'t open the signed PDF', (await getBytes(oo, `/api/jobs/${job.id}/documents/${docId}/pdf`)).status === 404);
  check('another company sees no signature records', (await q('SELECT 1 FROM signature_records WHERE tenant_id = $1 AND subject_id = $2', [other.tenantId, docId])).length === 0);

  // Agreement and certificate, if this company has one waiting.
  const ag = await q1(`SELECT a.id, a.job_id FROM job_agreements a JOIN jobs j ON j.id = a.job_id
      WHERE a.tenant_id = $1 AND j.division = 'roofing' AND a.homeowner_signed_at IS NULL AND a.voided_at IS NULL LIMIT 1`, [co.tenantId]);
  if (ag) {
    r = await o.post(`/api/jobs/${ag.job_id}/agreement/sign`, { agreement: ag.id, name: 'Home Owner', signature: sig() });
    check('agreement: refused without the box', r.status === 400 && /sign electronically/.test(r.text));
  }
} finally {
  await closeDb();
}
const failed = results.filter((x) => !x.ok);
for (const x of failed) console.log('FAIL', x.name, JSON.stringify(x.extra ?? '').slice(0, 600));
console.log(JSON.stringify({ checks: results.length, failed: failed.length }));
process.exit(failed.length ? 1 : 0);
