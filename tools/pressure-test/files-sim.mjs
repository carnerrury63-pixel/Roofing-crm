// End-to-end check of files on jobs on the private test copy: every common kind of document, the scan-to-PDF,
// how files are sent back (open vs download, safe headers), renaming, removing and putting back, the Files page,
// and who can't get in (another company, a salesperson on someone else's job, crews, read-only accounts).
// Run: node files-sim.mjs   (removes what it added afterwards)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { STATE, BASE, Client, q, q1, closeDb, login } from './lib.mjs';

const { PDFDocument } = createRequire(new URL('../../apps/web/package.json', import.meta.url))('pdf-lib');
const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1');
const other = companies.find((c) => c.slug === 'sim-small-1');
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: Boolean(ok), ...(ok ? {} : { extra }) }); };
const enc = (s) => new TextEncoder().encode(s);
const pdf = (tag) => enc(`%PDF-1.4\n% ${tag} ${Date.now()}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
// A tiny real JPEG (1x1).
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...enc('word/document.xml fake but zip-shaped')]);

async function upload(c, jobId, fields) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach((x) => fd.append(k, x[0], x[1]));
    else if (v instanceof Blob) fd.append(k, v);
    else if (v && typeof v === 'object' && v.blob) fd.append(k, v.blob, v.name);
    else fd.append(k, v);
  }
  const res = await fetch(`${BASE}/api/jobs/${jobId}/files`, {
    method: 'POST', body: fd, headers: { cookie: c.cookieHeader(), origin: BASE, accept: 'application/json' },
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
async function open(c, id, extra = '') {
  const res = await fetch(`${BASE}/api/files/${id}${extra}`, { headers: { cookie: c.cookieHeader() }, redirect: 'manual' });
  return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) };
}
const file = (bytes, name, type = '') => ({ blob: new Blob([bytes], { type }), name });

const added = [];
try {
  const ownerEmail = co.users.owner[0].email;
  const salesUsers = co.users.sales ?? [];
  const office = co.users.office?.[0]?.email;
  const crew = co.users.crew?.[0]?.email;
  const salesRow = await q1('SELECT id FROM users WHERE lower(email) = lower($1)', [salesUsers[0].email]);
  const mine = await q1('SELECT id FROM jobs WHERE tenant_id = $1 AND division = $2 AND sales_rep_id = $3 LIMIT 1', [co.tenantId, 'roofing', salesRow.id]);
  const notMine = await q1('SELECT id FROM jobs WHERE tenant_id = $1 AND division = $2 AND sales_rep_id IS DISTINCT FROM $3 LIMIT 1', [co.tenantId, 'roofing', salesRow.id]);
  const theirs = await q1('SELECT id FROM jobs WHERE tenant_id = $1 AND division = $2 LIMIT 1', [other.tenantId, 'roofing']);

  const o = new Client('owner');
  await login(o, ownerEmail, PW);
  await o.post('/api/division', { division: 'roofing', next: '/' });

  // Kinds of documents.
  let r = await upload(o, notMine.id, { category: 'insurance_scope', file: file(pdf('scope'), 'Allstate scope.pdf', 'application/pdf') });
  check('insurance scope PDF saved', r.status === 200 && r.body.id, r);
  const scopeId = r.body.id; added.push(scopeId);
  r = await upload(o, notMine.id, { category: 'contract', file: file(jpeg, 'Paper contract.jpg', 'image/jpeg') });
  check('photo of a paper contract saved', r.status === 200, r); added.push(r.body.id);
  r = await upload(o, notMine.id, { category: 'change_order', file: file(docx, 'Change order.docx') });
  check('Word file saved', r.status === 200, r); const docxId = r.body.id; added.push(docxId);
  r = await upload(o, notMine.id, { category: 'letter', file: file(enc('Adjuster email: approved roof, 32 sq.'), 'adjuster.txt', 'text/plain') });
  check('text file saved', r.status === 200, r); added.push(r.body.id);
  r = await upload(o, notMine.id, { category: 'estimate', file: file(enc('item,qty\nshingles,32\n'), 'materials.csv', 'text/csv') });
  check('CSV saved', r.status === 200, r); added.push(r.body.id);
  r = await upload(o, notMine.id, { category: 'insurance_scope', file: file(new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...enc('xactimate estimate')]), 'Xactimate.esx') });
  check('Xactimate file saved', r.status === 200, r); added.push(r.body.id);

  // Turned away.
  r = await upload(o, notMine.id, { category: 'other', file: file(enc('MZ...'), 'invoice.exe') });
  check('programs refused', r.status === 400 && /Programs/.test(r.body.error), r);
  r = await upload(o, notMine.id, { category: 'other', file: file(enc('<script>alert(1)</script>'), 'scope.html', 'text/html') });
  check('web pages refused', r.status === 400, r);
  r = await upload(o, notMine.id, { category: 'other', file: file(enc('<svg onload=alert(1)>'), 'logo.svg') });
  check('SVG refused', r.status === 400, r);
  r = await upload(o, notMine.id, { category: 'other', file: file(enc('not a pdf'), 'fake.pdf') });
  check('a fake PDF refused', r.status === 400 && /isn't the kind/.test(r.body.error), r);
  r = await upload(o, notMine.id, { category: 'other', file: file(new Uint8Array(4 * 1024 * 1024 + 10), 'huge.pdf') });
  check('over 4 MB refused', r.status === 413 || r.status === 400, r);
  r = await upload(o, notMine.id, { category: 'insurance_scope', file: file(pdf('scope').slice(0, 0), 'empty.pdf') });
  check('empty file refused', r.status === 400, r);

  // Scan paper: three photographed pages into one PDF.
  r = await upload(o, notMine.id, { category: 'contract', name: 'Signed contract', page: [[new Blob([jpeg]), 'p1.jpg'], [new Blob([jpeg]), 'p2.jpg'], [new Blob([jpeg]), 'p3.jpg']] });
  check('three scanned pages saved as one PDF', r.status === 200, r); const scanId = r.body.id; added.push(scanId);
  const scan = await open(o, scanId);
  const pages = (await PDFDocument.load(scan.bytes)).getPageCount();
  check('the scan is a real 3-page PDF', scan.headers.get('content-type') === 'application/pdf' && pages === 3, { pages, type: scan.headers.get('content-type') });
  check('the scan is named', /Signed contract\.pdf/.test(scan.headers.get('content-disposition') ?? ''), scan.headers.get('content-disposition'));
  r = await upload(o, notMine.id, { category: 'contract', page: [[new Blob([enc('nope')]), 'p1.jpg']] });
  check('a scan page that is not a photo is refused', r.status === 400, r);

  // How files come back.
  let f = await open(o, scopeId);
  check('PDF opens in the browser', f.status === 200 && /^inline/.test(f.headers.get('content-disposition') ?? ''), f.headers.get('content-disposition'));
  check('files are never guessed at by the browser', f.headers.get('x-content-type-options') === 'nosniff');
  check('files are not cached on shared computers', /no-store/.test(f.headers.get('cache-control') ?? ''));
  f = await open(o, scopeId, '?download=1');
  check('download button downloads', /^attachment/.test(f.headers.get('content-disposition') ?? ''));
  f = await open(o, docxId);
  check('Word files always download', /^attachment/.test(f.headers.get('content-disposition') ?? '') && /wordprocessingml/.test(f.headers.get('content-type') ?? ''), f.headers.get('content-type'));
  check('non-PDF files are locked down', /sandbox/.test(f.headers.get('content-security-policy') ?? ''));
  const txt = added[3];
  f = await open(o, txt);
  check('text shows as plain text only', f.headers.get('content-type') === 'text/plain; charset=utf-8');

  // Job page and Files page.
  let page = await o.get(`/jobs/${notMine.id}`);
  check('job page shows the Files section', page.status === 200 && /id="files"/.test(page.text) && /Allstate scope\.pdf/.test(page.text));
  page = await o.get('/files?q=Allstate');
  check('Files page finds the scope', page.status === 200 && /Allstate scope\.pdf/.test(page.text));
  page = await o.get('/files?type=contract');
  check('Files page filters by type', /Signed contract\.pdf/.test(page.text) && !/Allstate scope\.pdf/.test(page.text));

  // Rename, remove, put back.
  r = await o.post(`/api/files/${scopeId}`, { action: 'update', name: 'Allstate scope round 1', category: 'insurance_scope', note: 'First look' });
  check('rename keeps .pdf', r.status === 303 && (await q1('SELECT name FROM job_files WHERE id = $1', [scopeId])).name === 'Allstate scope round 1.pdf');
  r = await o.post(`/api/files/${scopeId}`, { action: 'remove', why: '' });
  check('removing needs a reason', r.location?.searchParams.get('fe'));
  r = await o.post(`/api/files/${scopeId}`, { action: 'remove', why: 'Duplicate' });
  check('owner removes a file', r.location?.searchParams.get('fm') === 'remove', r.location?.href);
  page = await o.get('/files?q=Allstate');
  check('removed file leaves the Files page', !/Allstate scope round 1/.test(page.text));
  r = await o.post(`/api/files/${scopeId}`, { action: 'restore' });
  check('owner puts it back', r.location?.searchParams.get('fm') === 'restore', r.location?.href);

  // Who can't get in.
  const otherOwner = new Client('other');
  await login(otherOwner, other.users.owner[0].email, PW);
  await otherOwner.post('/api/division', { division: 'roofing', next: '/' });
  check('another company can\'t open the file', (await open(otherOwner, scopeId)).status === 404);
  check('another company can\'t change it', (await otherOwner.post(`/api/files/${scopeId}`, { action: 'remove', why: 'x' })).status === 404);
  check('another company can\'t add to this job', (await upload(otherOwner, notMine.id, { category: 'other', file: file(pdf('x'), 'x.pdf') })).status === 400);
  check('another company\'s Files page doesn\'t list it', !/Allstate scope round 1\.pdf/.test((await otherOwner.get('/files?q=Allstate')).text));
  r = await upload(o, theirs.id, { category: 'other', file: file(pdf('y'), 'y.pdf') });
  check('this company can\'t add to another company\'s job', r.status === 400, r);

  const s = new Client('sales');
  await login(s, salesUsers[0].email, PW);
  await s.post('/api/division', { division: 'roofing', next: '/' });
  check('salesperson can\'t open a file on someone else\'s job', (await open(s, scopeId)).status === 404);
  check('salesperson can\'t add to someone else\'s job', (await upload(s, notMine.id, { category: 'other', file: file(pdf('s'), 's.pdf') })).status === 400);
  r = await upload(s, mine.id, { category: 'contract', file: file(pdf('sales'), 'My contract.pdf') });
  check('salesperson adds to their own job', r.status === 200, r); const salesFile = r.body.id; added.push(salesFile);
  check('salesperson opens their own file', (await open(s, salesFile)).status === 200);
  check('salesperson\'s Files page shows only their jobs', !/Allstate scope round 1\.pdf/.test((await s.get('/files?q=Allstate')).text) && /My contract/.test((await s.get('/files')).text));
  r = await s.post(`/api/files/${salesFile}`, { action: 'remove', why: 'Wrong file' });
  check('salesperson removes their own upload', r.location?.searchParams.get('fm') === 'remove', r.location?.href);
  r = await s.post(`/api/files/${salesFile}`, { action: 'restore' });
  check('salesperson can\'t put files back', r.location?.searchParams.get('fe'), r.location?.href);
  check('salesperson can\'t open a removed file', (await open(s, salesFile)).status === 404);

  if (office) {
    const of = new Client('office');
    await login(of, office, PW);
    await of.post('/api/division', { division: 'roofing', next: '/' });
    check('office opens any job\'s file', (await open(of, scopeId)).status === 200);
  }
  if (crew) {
    const cr = new Client('crew');
    const res = await cr.post('/api/auth/login', { email: crew, password: PW });
    void res;
    check('crew can\'t open office files', (await open(cr, scopeId)).status !== 200);
    check('crew can\'t upload office files', (await upload(cr, notMine.id, { category: 'other', file: file(pdf('c'), 'c.pdf') })).status >= 400);
  }
  const anon = new Client('anon');
  check('signed-out people can\'t open files', (await open(anon, scopeId)).status !== 200);
  const fd = new FormData(); fd.append('category', 'other'); fd.append('file', new Blob([pdf('z')]), 'z.pdf');
  const cross = await fetch(`${BASE}/api/jobs/${notMine.id}/files`, { method: 'POST', body: fd, headers: { cookie: o.cookieHeader(), origin: 'https://evil.example' } });
  check('uploads from another website are refused', cross.status === 403);

  const hist = await q('SELECT action FROM audit_log WHERE tenant_id = $1 AND entity_id = $2 AND action LIKE $3', [co.tenantId, notMine.id, 'job.file_%']);
  check('every change is in the job history', ['job.file_added', 'job.file_changed', 'job.file_removed', 'job.file_restored'].every((a) => hist.some((h) => h.action === a)));
} finally {
  if (added.length) {
    await q('DELETE FROM job_files WHERE id = ANY($1::uuid[])', [added.filter(Boolean)]);
  }
  await closeDb();
}
const failed = results.filter((x) => !x.ok);
for (const x of failed) console.log('FAIL', x.name, JSON.stringify(x.extra ?? ''));
console.log(JSON.stringify({ checks: results.length, failed: failed.length }));
process.exit(failed.length ? 1 : 0);
