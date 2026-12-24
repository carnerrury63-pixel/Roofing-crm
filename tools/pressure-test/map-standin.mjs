// Stands in for the government map services, so PrimeCanvas can be tested with no internet: a made-up
// neighborhood in Mount Juliet, TN. Run on 127.0.0.1:3198; start the app with CANVASS_MAP_STANDIN=http://127.0.0.1:3198
import http from 'node:http';
import sharp from 'sharp';

const R = 6378137, RAD = Math.PI / 180;
const merc = (lon, lat) => [R * lon * RAD, R * Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2))];
export const CENTER = { lon: -86.5186, lat: 36.2001 };
const [cx, cy] = merc(CENTER.lon, CENTER.lat);
export const HOMES = [];
['OAK RIDGE DR', 'WILLOW BEND LN', 'CEDAR GROVE CT', 'MEADOW VIEW RD', 'STONE CREEK DR'].forEach((street, r) => {
  for (let i = 0; i < 24; i++) HOMES.push({ n: 100 + i * 4 + (r % 2) * 2, street, x: cx - 450 + i * 38, y: cy - 200 + r * 100 + (i % 2 ? 22 : -22), unit: '' });
});
HOMES.push({ n: 300, street: 'DUPLEX WAY', x: cx, y: cy + 330, unit: 'A' }, { n: 300, street: 'DUPLEX WAY', x: cx + 14, y: cy + 330, unit: 'B' });
const tiles = new Map();
async function picture(url) {
  if (tiles.has(url)) return tiles.get(url);
  const [z, ty, tx] = url.split('/').slice(-3).map(Number), S = (2 * Math.PI * R) / 2 ** z, H = Math.PI * R;
  const w = -H + tx * S, e = w + S, n = H - ty * S, s = n - S;
  const px = (x) => ((x - w) / (e - w)) * 512, py = (y) => ((n - y) / (n - s)) * 512, k = 512 / (e - w);
  const roads = [0, 1, 2, 3, 4].map((r) => `<rect x="0" width="512" y="${py(cy - 200 + r * 100) - 5 * k}" height="${10 * k}" fill="#8a8d90"/>`).join('');
  const roofs = k > 0.2 ? HOMES.map((h, i) => `<rect x="${px(h.x) - 8 * k}" y="${py(h.y) - 6 * k}" width="${16 * k}" height="${12 * k}" fill="${['#6b5b4b', '#4b4f57', '#7a4a3a', '#5b6b5b'][i % 4]}"/>`).join('') : '';
  const jpg = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#5d7a4a"/>${roads}${roofs}</svg>`)).jpeg().toBuffer();
  tiles.set(url, jpg);
  return jpg;
}
export const state = { listDown: false, sharpDown: false, allDown: false, slow: false };
export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x').searchParams.get('u') ?? '';
  const q = url ? new URL(url) : null;
  const json = (v) => res.setHeader('Content-Type', 'application/json').end(JSON.stringify(v));
  // About how long the real services take: ready-made squares are quick, cut-to-order photos and address lists aren't.
  if (state.slow) await new Promise((r) => setTimeout(r, url.includes('tnmap.tn.gov') ? 150 : url.includes('Address_Points') ? 500 : 120));
  if (state.allDown || (state.sharpDown && url.includes('tnmap.tn.gov'))) { res.statusCode = 500; return res.end(); }
  if (url.includes('USGSImageryOnly')) return res.setHeader('Content-Type', 'image/jpeg').end(await sharp({ create: { width: 256, height: 256, channels: 3, background: '#4f6f8f' } }).jpeg().toBuffer());
  if (url.includes('tnmap.tn.gov')) return res.setHeader('Content-Type', 'image/jpeg').end(await picture(url));
  if (url.includes('USGSTopo')) return res.setHeader('Content-Type', 'image/jpeg').end(await sharp({ create: { width: 256, height: 256, channels: 3, background: '#e8e4d8' } }).jpeg().toBuffer());
  if (url.includes('Address_Points')) {
    if (state.listDown) { res.statusCode = 500; return res.end(); }
    const [w, s, e, n] = q.searchParams.get('geometry').split(',').map(Number);
    return json({ features: HOMES.filter((h) => h.x >= w && h.x <= e && h.y >= s && h.y <= n).map((h) => ({ attributes: { Add_Number: h.n, AddNo_Full: String(h.n), StNam_Full: h.street, Unit: h.unit, Post_City: 'MOUNT JULIET', State: 'TN', Zip_Code: '37122' }, geometry: { x: h.x, y: h.y } })) });
  }
  if (url.includes('geocoder')) return json({ result: { addressMatches: /oak ridge/i.test(q.searchParams.get('address')) ? [{ matchedAddress: '100 OAK RIDGE DR', coordinates: { x: CENTER.lon, y: CENTER.lat } }] : [] } });
  res.statusCode = 404; res.end();
});
if (process.argv[1] === new URL(import.meta.url).pathname) server.listen(3198, '127.0.0.1');
