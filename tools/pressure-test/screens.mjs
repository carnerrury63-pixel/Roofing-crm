// Opens the main screens at phone, tablet and desktop sizes in a real browser: no script errors, nothing wider than the screen.
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { STATE, BASE, q1, closeDb, log } from './lib.mjs';

const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-multi-1');
const job = await q1("SELECT id FROM jobs WHERE tenant_id = $1 AND stage = 'closed' ORDER BY created_at DESC LIMIT 1", [co.tenantId]);
const open = await q1("SELECT id FROM jobs WHERE tenant_id = $1 AND stage = 'presented' ORDER BY created_at DESC LIMIT 1", [co.tenantId]);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const sizes = [['phone', 390, 844, true], ['tablet', 820, 1180, true], ['desktop', 1440, 900, false]];
const pages = ['/home', '/', `/jobs/${job.id}`, ...(open ? [`/jobs/${open.id}`, `/jobs/${open.id}/present`] : []), '/jobs/new', '/calendar', '/crews', '/books', '/photos', '/search?q=Sim', '/settings/pricing', '/outbox', '/more', '/onboarding/team', '/settings/carriers', '/settings/company', '/settings/commissions', '/dashboard', '/outbox?show=setup', '/outbox?show=sent', '/settings/agreement', '/settings/documents', '/settings/checklists', '/settings/appearance', '/install', '/commissions', '/appointments', '/appointments?view=month', '/appointments?view=day', '/appointments/new'];
const results = [];
for (const [name, w, h, mobile] of sizes) {
  const ctx = await browser.createBrowserContext(); const page = await ctx.newPage();
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: process.env.SCHEME || 'light' }]);
  await page.setViewport({ width: w, height: h, isMobile: mobile, hasTouch: mobile });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/login');
  await page.type('input[name=email]', co.users.owner[0].email); await page.type('input[name=password]', PW);
  await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);
  for (const p of pages) {
    errors.length = 0;
    const res = await page.goto(BASE + p, { waitUntil: 'networkidle0' });
    const wide = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
    const ok = res.status() === 200 && errors.length === 0 && wide <= 1;
    results.push({ size: name, page: p.replace(/[0-9a-f-]{36}/, ':id'), status: res.status(), overflowPx: wide, errors: [...errors].slice(0, 2), ok });
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${p.replace(/[0-9a-f-]{36}/, 'id').replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '') || 'pipeline'}.png`, fullPage: false });
    if (!ok) await page.screenshot({ path: `${STATE}/screen-${name}-${p.replace(/[^a-z]/g, '_').slice(0, 30)}.png`, fullPage: false });
  }
  await ctx.close();
}
await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(JSON.stringify({ checked: results.length, problems: bad }, null, 1));
log('screens.jsonl', { checked: results.length, problems: bad });
await closeDb();
