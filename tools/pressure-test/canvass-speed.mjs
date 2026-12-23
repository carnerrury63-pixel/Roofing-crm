// How long the PrimeCanvas map takes on a phone with ordinary signal and a slower processor. Same setup as canvass-sim.mjs.
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { STATE, BASE, Client, login, closeDb } from './lib.mjs';
import { server, state, CENTER } from './map-standin.mjs';
await new Promise((r) => server.listen(3198, '127.0.0.1', r));
state.slow = true;
const { password: PW, companies } = JSON.parse(readFileSync(`${STATE}/companies.json`, 'utf8'));
const co = companies.find((c) => c.slug === 'sim-growing-1');
const admin = new Client(); await login(admin, 'sim-admin@example.test', PW);
await admin.post('/api/admin/features', { tenant: co.tenantId, feature: 'prime_canvas', on: '1' });
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage(); await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
// DIRECT=1: the government squares answer the phone directly, with permission for other sites to read them.
const DIRECT = process.env.DIRECT === '1';
await page.setRequestInterception(true);
await page.setCacheEnabled(true); // interception turns the phone's own memory off otherwise
const plain = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#4f6f8f' } }).jpeg().toBuffer();
let asks = 0, straight = 0;
page.on('request', (r) => {
  const u = r.url();
  if (/\/api\/canvass\/(map|homes)/.test(u)) asks++;
  if (/^https:\/\/(basemap\.nationalmap|tnmap\.tn)\.gov/.test(u)) { if (!DIRECT) return r.abort(); straight++; return setTimeout(() => r.respond({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*', 'cache-control': 'max-age=86400' }, body: plain }).catch(() => {}), 120); }
  r.continue();
});
await page.goto(BASE + '/login'); await page.type('input[name=email]', co.users.sales[0].email); await page.type('input[name=password]', PW);
await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);
await page.evaluate((k, v) => localStorage.setItem(k, v), `canvass:view:${co.tenantId}`, JSON.stringify({ ...CENTER, zoom: 18 }));
const cdp = await page.createCDPSession();
await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 70, downloadThroughput: 1_500_000, uploadThroughput: 500_000 });
await page.emulateCPUThrottling(4);
async function open(label) {
  asks = 0; straight = 0; const t0 = Date.now(); const at = {};
  await page.goto(BASE + '/canvass', { waitUntil: 'domcontentloaded' });
  while (Date.now() - t0 < 25000 && !(at.ground && at.sharp && at.numbers)) {
    const b = await page.screenshot(); const now = (Date.now() - t0) / 1000;
    const { data, info } = await sharp(b).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const px = (x, y) => { const i = (Math.floor(info.height * y) * info.width + Math.floor(info.width * x)) * 3; return [data[i], data[i + 1], data[i + 2]]; };
    const p = px(0.3, 0.62), blue = p[2] > 120 && p[0] < 100, green = p[1] > 105 && p[2] < 95;
    if (process.env.SHOW && !at.canvas && data.length) { at.canvas = 1; }
    if (blue || green) at.ground ??= now; if (green) at.sharp ??= now;
    let white = 0; for (let y = Math.floor(info.height * 0.3); y < info.height * 0.7; y++) for (let x = 0; x < info.width * 0.8; x++) { const i = (y * info.width + x) * 3; if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) white++; }
    if (white > 120) at.numbers ??= now;
  }
  console.log(label, 'ground', at.ground?.toFixed(1), 's | house numbers', at.numbers?.toFixed(1), 's | sharp photos', at.sharp?.toFixed(1), 's | asked our server', asks, '| straight', straight);
}
await open('first open '); await open('second open');
await browser.close(); server.close(); await closeDb(); process.exit();
