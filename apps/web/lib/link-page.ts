import "server-only";
import { NextResponse } from "next/server";

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/**
 * Shows a one-time link on its own page, so it never sits in an address bar, browser
 * history or server log. Nothing is sent; the person shares it themselves.
 */
export function linkPage(input: { title: string; body: string; url: string; back: { href: string; label: string } }) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(input.title)}</title>
<style>body{margin:0;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1426;color:#e2e8f0;display:grid;place-items:center;min-height:100dvh;padding:24px}
main{max-width:520px;width:100%}h1{font-size:22px;margin:0 0 10px;color:#f8fafc}p{color:#94a3b8;line-height:1.5}
input{width:100%;box-sizing:border-box;height:46px;padding:0 12px;border-radius:10px;border:1px solid #2b3b57;background:#101b2e;color:#f8fafc;font:14px ui-monospace,Menlo,monospace}
a{display:inline-block;margin-top:18px;color:#7dd3fc}</style></head>
<body><main><h1>${escapeHtml(input.title)}</h1>
<p>${escapeHtml(input.body)}</p>
<input readonly value="${escapeHtml(input.url)}" aria-label="Link" onfocus="this.select()">
<p>Texting and email from the app aren't connected yet, so this link isn't sent for you.</p>
<a href="${escapeHtml(input.back.href)}">${escapeHtml(input.back.label)}</a></main></body></html>`;
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
