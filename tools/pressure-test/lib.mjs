import { readFileSync, appendFileSync } from 'node:fs';
import pg from 'pg';

export const STATE = new URL('./state', import.meta.url).pathname;
export const ENV = JSON.parse(readFileSync(`${STATE}/env.json`, 'utf8'));
export const BASE = ENV.base;

let pool;
/** Superuser connection for checking results only (sees every company). The app never uses it. */
export function sdb() {
  pool ??= new pg.Pool({ connectionString: ENV.superUrl, max: 8 });
  return pool;
}
export async function q(sql, params = []) { return (await sdb().query(sql, params)).rows; }
export async function q1(sql, params = []) { return (await q(sql, params))[0] ?? null; }
export async function closeDb() { if (pool) await pool.end(); pool = undefined; }

export class AssertionError extends Error {}
export function assert(cond, msg, extra) {
  if (!cond) { const e = new AssertionError(msg + (extra === undefined ? '' : ' :: ' + JSON.stringify(extra))); throw e; }
}

/** A browser-like client: keeps cookies, sends forms the way the app's pages do, never follows redirects on its own. */
export class Client {
  constructor(label = '') { this.cookies = new Map(); this.label = label; this.requests = 0; }
  cookieHeader() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }
  take(res) {
    for (const sc of res.headers.getSetCookie?.() ?? []) {
      const [pair, ...attrs] = sc.split(';');
      const i = pair.indexOf('='); const k = pair.slice(0, i).trim(); const v = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /max-age=0/i.test(a) || /expires=thu, 01 jan 1970/i.test(a));
      if (expired || v === '') this.cookies.delete(k); else this.cookies.set(k, v);
    }
  }
  async req(method, path, { form, headers = {}, origin = BASE, body } = {}) {
    this.requests++;
    const h = { cookie: this.cookieHeader(), ...headers };
    if (origin) h.origin = origin;
    let payload = body;
    if (form) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(form)) {
        if (Array.isArray(v)) v.forEach((x) => fd.append(k, x)); else if (v !== undefined && v !== null) fd.append(k, v);
      }
      payload = fd;
    }
    const t0 = performance.now();
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual', ...(this.abortAfter ? { signal: AbortSignal.timeout(this.abortAfter) } : {}) });
    const ms = performance.now() - t0;
    this.take(res);
    const text = await res.text();
    const location = res.headers.get('location');
    const loc = location ? new URL(location, BASE) : null;
    timings.push({ path: method + ' ' + path.replace(/[0-9a-f-]{36}/g, ':id'), ms, status: res.status });
    return { status: res.status, text, location: loc, ms };
  }
  get(path, o) { return this.req('GET', path, o); }
  post(path, form, o = {}) { return this.req('POST', path, { ...o, form }); }
}
export const timings = [];

export function param(r, k) { return r.location?.searchParams.get(k) ?? null; }

export async function login(c, email, password, tenant) {
  const r = await c.post('/api/auth/login', { email, password, ...(tenant ? { tenant } : {}) });
  assert(r.status === 303 && r.location?.pathname === '/home', `login failed for ${email}`, { status: r.status, loc: r.location?.href });
  return r;
}

export async function setPassword(link, password) {
  const token = new URL(link).pathname.split('/').pop();
  const c = new Client();
  const r = await c.post('/api/auth/setup', { token, password, confirm: password });
  assert(r.status === 303 && !r.location.search.includes('e='), 'password setup failed', { loc: r.location?.href });
}

export function todayChicago(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(d);
}

export function rng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return {
    next, int: (a, b) => a + Math.floor(next() * (b - a + 1)), pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p, dec: (a, b, places = 1) => Math.round((a + next() * (b - a)) * 10 ** places) / 10 ** places,
  };
}

export function log(file, obj) { appendFileSync(`${STATE}/${file}`, JSON.stringify({ at: new Date().toISOString(), ...obj }) + '\n'); }
