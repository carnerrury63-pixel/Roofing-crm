// Gives each synthetic company its own money and approval rules through the settings page.
import { readFileSync } from 'node:fs';
import { Client, STATE, assert, login, closeDb, q } from './lib.mjs';
import { PDFDocument, StandardFonts } from '../../node_modules/pdf-lib/cjs/index.js';

// A real three-page PDF, like a company's own work authorization.
async function samplePdf(company) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= 3; n++) doc.addPage([612, 792]).drawText(`${company} work authorization, page ${n}`, { x: 60, y: 720, size: 14, font });
  return doc.save();
}
const asFile = (bytes, name) => new File([bytes], name, { type: 'application/pdf' });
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
  {
    // Every company gets its own documents: an uploaded PDF, a pasted form, and (some) their own contract.
    const c = new Client(); await login(c, co.users.owner[0].email, PW, co.slug);
    const have = await q('SELECT count(*)::int n FROM document_templates WHERE tenant_id = $1', [co.tenantId]);
    if (i % 3 === 2) {
      // This company writes its own checklists.
      let r = await c.post('/api/settings/checklists', { kind: 'install', items: 'Permit posted on site\nTear-off and deck check\nDried in\nShingles installed\nRidge vent and flashing\nMagnet sweep and haul-off\nFinal walk with homeowner' });
      assert(r.location?.search.includes('m=install'), 'install checklist not saved', decodeURIComponent(r.location?.href ?? ''));
      r = await c.post('/api/settings/checklists', { kind: 'inspection', items: 'Front photo\nLayers\nDecking\nVentilation\nDamage photos' });
      assert(r.location?.search.includes('m=inspection'), 'inspection checklist not saved', decodeURIComponent(r.location?.href ?? ''));
    }
    if (have[0].n === 0) {
      let r = await c.post('/api/settings/documents', { action: 'add', title: 'Work authorization', company_signs: 'on', pdf: asFile(await samplePdf(co.slug), 'auth.pdf') });
      assert(r.location?.search.includes('m=added'), 'PDF document not added', decodeURIComponent(r.location?.href ?? ''));
      r = await c.post('/api/settings/documents', { action: 'add', title: 'Permit release', body: 'I, {{customer}}, allow {{company}} to pull the permit for {{address}}. Job {{job_number}}.' });
      assert(r.location?.search.includes('m=added'), 'text document not added', decodeURIComponent(r.location?.href ?? ''));
      if (i % 3 === 1) {
        r = await c.post('/api/settings/documents', { action: 'add', title: 'Our contract', is_contract: 'on', body: 'Contract between {{company}} and {{customer}} for {{shingle}} at {{address}}. Price {{price}}, deposit {{deposit}}, balance {{balance}}.' });
        assert(r.location?.search.includes('m=added'), 'contract not added', decodeURIComponent(r.location?.href ?? ''));
      }
    }
  }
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
