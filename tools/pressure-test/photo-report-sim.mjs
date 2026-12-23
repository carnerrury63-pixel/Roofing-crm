// End-to-end check of FieldCam markup and photo reports on the private test copy: real photos, a marked-up copy
// (original kept), the PDF, share links opened with no sign-in, picked photos only, turning a link off, and who
// can't get in. Run: node photo-report-sim.mjs   (removes what it added afterwards)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { STATE, BASE, Client, q, q1, closeDb, login } from './lib.mjs';

const req = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const sharp = req('sharp');
const { PDFDocument } = req('pdf-lib');
const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1');
const other = companies.find((c) => c.slug === 'sim-small-1');
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };

const photoOf = (r, g, b) => sharp({ create: { width: 1200, height: 900, channels: 3, background: { r, g, b } } }).jpeg({ quality: 80 }).toBuffer();
async function post(c, path, fields, json = true) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v && typeof v === 'object' && v.blob) fd.append(k, v.blob, v.name);
    else fd.append(k, v);
  }
  const res = await fetch(BASE + path, { method: 'POST', body: fd, redirect: 'manual', headers: { cookie: c.cookieHeader(), origin: BASE, ...(json ? { accept: 'application/json' } : {}) } });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
async function get(c, path) {
  const res = await fetch(BASE + path, { headers: c ? { cookie: c.cookieHeader() } : {}, redirect: 'manual' });
  return { status: res.status, type: res.headers.get('content-type'), headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) };
}

let jobId;
const before = new Set();
try {
  const salesEmail = co.users.sales[0].email;
  const salesRow = await q1('SELECT id FROM users WHERE lower(email) = lower($1)', [salesEmail]);
  const job = await q1("SELECT id FROM jobs WHERE tenant_id = $1 AND division = 'roofing' AND sales_rep_id IS DISTINCT FROM $2 ORDER BY created_at DESC LIMIT 1", [co.tenantId, salesRow.id]);
  jobId = job.id;
  for (const r of await q('SELECT id FROM job_photos WHERE job_id = $1', [jobId])) before.add(r.id);

  const o = new Client('owner');
  await login(o, co.users.owner[0].email, PW);
  await o.post('/api/division', { division: 'roofing', next: '/' });

  // Three real photos.
  const colors = [[200, 40, 40], [40, 160, 60], [40, 80, 200]];
  const tags = ['front', 'damage', 'after'];
  for (const [i, c] of colors.entries()) {
    const r = await post(o, `/api/jobs/${jobId}/photos`, { tag: tags[i], photo: { blob: new Blob([await photoOf(...c)]), name: 'p.jpg' } });
    check(`photo ${i + 1} uploaded`, r.status === 200, r);
  }
  const mine = (await q('SELECT id, tag FROM job_photos WHERE job_id = $1 ORDER BY created_at', [jobId])).filter((p) => !before.has(p.id));
  const damage = mine.find((p) => p.tag === 'damage').id;
  const front = mine.find((p) => p.tag === 'front').id;

  // Markup: save a marked copy, keep the original.
  const marked = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 255, g: 255, b: 0 } } }).jpeg().toBuffer();
  const thumb = await sharp(marked).resize(400).jpeg().toBuffer();
  const markup = JSON.stringify({ version: 1, shapes: [{ kind: 'circle', color: '#ff3b30', width: 0.008, points: [[0.2, 0.2], [0.5, 0.6]] }, { kind: 'arrow', color: '#ffcc00', width: 0.014, points: [[0.9, 0.9], [0.5, 0.5]] }, { kind: 'text', color: '#ffffff', width: 0.008, points: [[0.1, 0.1]], text: 'Hail hit', size: 0.05 }] });
  let r = await post(o, `/api/jobs/${jobId}/photos/${damage}/markup`, { markup, image: { blob: new Blob([marked]), name: 'm.jpg' }, thumb: { blob: new Blob([thumb]), name: 't.jpg' } });
  check('markup saved', r.status === 200, r);
  const shown = await sharp(Buffer.from((await get(o, `/api/photos/${damage}`)).bytes)).stats();
  check('photo now shows the markup', shown.channels[2].mean < 60 && shown.channels[0].mean > 200, shown.channels.map((x) => x.mean));
  const orig = await sharp(Buffer.from((await get(o, `/api/photos/${damage}?original=1`)).bytes)).stats();
  check('original is kept', orig.channels[1].mean > 120 && orig.channels[0].mean < 80, orig.channels.map((x) => x.mean));
  const saved = await get(o, `/api/jobs/${jobId}/photos/${damage}/markup`);
  check('shapes come back to keep editing', JSON.parse(new TextDecoder().decode(saved.bytes)).markup.shapes.length === 3);
  r = await post(o, `/api/jobs/${jobId}/photos/${damage}/markup`, { markup: JSON.stringify({ shapes: [{ kind: 'bomb' }] }), image: { blob: new Blob([marked]), name: 'm.jpg' } });
  check('bad drawing refused', r.status === 400, r);
  r = await post(o, `/api/jobs/${jobId}/photos/${damage}/markup`, { markup, image: { blob: new Blob(['<svg onload=alert(1)>']), name: 'm.svg' } });
  check('non-picture refused', r.status === 400, r);

  // PDF report.
  let pdf = await get(o, `/api/jobs/${jobId}/photo-report`);
  check('report is a PDF', pdf.status === 200 && pdf.type === 'application/pdf', { status: pdf.status, type: pdf.type });
  const all = await q('SELECT count(*)::int AS n FROM job_photos WHERE job_id = $1', [jobId]);
  const doc = await PDFDocument.load(pdf.bytes);
  check('cover plus two photos a page', doc.getPageCount() === 1 + Math.ceil(Math.min(60, all[0].n) / 2), { pages: doc.getPageCount(), photos: all[0].n });
  check('report fits one download', pdf.bytes.length < 4_400_000, pdf.bytes.length);
  pdf = await get(o, `/api/jobs/${jobId}/photo-report?ids=${front},${damage}`);
  check('picked photos only', (await PDFDocument.load(pdf.bytes)).getPageCount() === 2);

  // Share link: opens with no sign-in.
  r = await post(o, `/api/jobs/${jobId}/photo-report`, { action: 'make', ids: `${front},${damage}`, title: 'Hail claim photos', days: '7' });
  check('link made', r.status === 200 && /\/r\/[A-Za-z0-9_-]{30,}$/.test(r.body.link ?? ''), r);
  const path = new URL(r.body.link).pathname;
  const anon = null;
  let page = await get(anon, path);
  const html = new TextDecoder().decode(page.bytes);
  check('shared page opens without signing in', page.status === 200 && /Hail claim photos/.test(html) && /Open PDF/.test(html));
  check('shared page shows only picked photos', html.includes(front) && html.includes(damage) && !mine.filter((p) => p.id !== front && p.id !== damage).some((p) => html.includes(p.id)));
  check('shared page is kept out of search engines', /noindex/.test(html));
  pdf = await get(anon, `${path}/pdf`);
  check('shared PDF opens', pdf.status === 200 && pdf.type === 'application/pdf');
  check('shared photo opens', (await get(anon, `${path}/photo/${damage}?size=thumb`)).status === 200);
  const other3 = mine.find((p) => p.id !== front && p.id !== damage).id;
  check('photo not in the link is refused', (await get(anon, `${path}/photo/${other3}`)).status === 404);
  check('a made-up link fails', (await get(anon, '/r/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).status === 200 && /doesn.t work/.test(new TextDecoder().decode((await get(anon, '/r/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).bytes)));
  check('a made-up link gets no PDF', (await get(anon, '/r/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/pdf')).status === 404);
  const row = await q1('SELECT id, opened_count FROM photo_report_links WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [jobId]);
  check('openings are counted', row.opened_count >= 1, row);
  const jobPage = await o.get(`/jobs/${jobId}`);
  check('job page lists the link', /Links sent/.test(jobPage.text) && /opened 1 time/.test(jobPage.text));

  // Turn it off.
  r = await post(o, `/api/jobs/${jobId}/photo-report`, { action: 'off', link: row.id });
  check('link turned off', r.status === 200, r);
  check('turned-off link stops working', /doesn.t work/.test(new TextDecoder().decode((await get(anon, path)).bytes)));
  check('turned-off link gets no PDF', (await get(anon, `${path}/pdf`)).status === 404);
  check('turned-off link gets no photos', (await get(anon, `${path}/photo/${damage}`)).status === 404);

  // Who can't get in.
  const oo = new Client('other');
  await login(oo, other.users.owner[0].email, PW);
  await oo.post('/api/division', { division: 'roofing', next: '/' });
  check('other company gets no report', (await get(oo, `/api/jobs/${jobId}/photo-report`)).status === 404);
  check('other company can\'t make a link', (await post(oo, `/api/jobs/${jobId}/photo-report`, { action: 'make', ids: '', title: 'x', days: '7' })).status === 400);
  check('other company can\'t mark up', (await post(oo, `/api/jobs/${jobId}/photos/${damage}/markup`, { markup, image: { blob: new Blob([marked]), name: 'm.jpg' } })).status === 400);
  check('other company can\'t read the shapes', (await get(oo, `/api/jobs/${jobId}/photos/${damage}/markup`)).status === 404);
  const s = new Client('sales');
  await login(s, salesEmail, PW);
  await s.post('/api/division', { division: 'roofing', next: '/' });
  check('salesperson gets no report for someone else\'s job', (await get(s, `/api/jobs/${jobId}/photo-report`)).status === 404);
  check('salesperson can\'t mark up someone else\'s job', (await post(s, `/api/jobs/${jobId}/photos/${damage}/markup`, { markup, image: { blob: new Blob([marked]), name: 'm.jpg' } })).status === 400);
  check('signed-out people get no report', (await get(null, `/api/jobs/${jobId}/photo-report`)).status === 404);
  const fd = new FormData(); fd.append('action', 'make');
  const cross = await fetch(`${BASE}/api/jobs/${jobId}/photo-report`, { method: 'POST', body: fd, headers: { cookie: o.cookieHeader(), origin: 'https://evil.example' } });
  check('link making from another website refused', cross.status === 403);

  // Back to the original.
  r = await post(o, `/api/jobs/${jobId}/photos/${damage}/markup`, { action: 'clear' });
  check('back to original', r.status === 200, r);
  const back = await sharp(Buffer.from((await get(o, `/api/photos/${damage}`)).bytes)).stats();
  check('photo shows the original again', back.channels[1].mean > 120);
  const hist = await q("SELECT action FROM audit_log WHERE entity_id = $1 AND action LIKE 'photo%'", [jobId]);
  check('markup and links are in the job history', ['photo.marked_up', 'photo.markup_cleared', 'photo_report.link_made', 'photo_report.link_off'].every((a) => hist.some((h) => h.action === a)), hist.map((h) => h.action));
} finally {
  if (jobId) {
    await q('DELETE FROM photo_report_links WHERE job_id = $1', [jobId]);
    const now = await q('SELECT id FROM job_photos WHERE job_id = $1', [jobId]);
    const added = now.map((r) => r.id).filter((id) => !before.has(id));
    if (added.length) await q('DELETE FROM job_photos WHERE id = ANY($1::uuid[])', [added]);
  }
  await closeDb();
}
const failed = results.filter((x) => !x.ok);
for (const x of failed) console.log('FAIL', x.name, JSON.stringify(x.extra ?? ''));
console.log(JSON.stringify({ checks: results.length, failed: failed.length }));
process.exit(failed.length ? 1 : 0);
