"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Link = { id: string; label: string; opened: string; live: boolean };

/** The homeowner's portal for this job: one private link to their quote, agreement, documents, dates and invoice. */
export function PortalPanel({
  jobId,
  links,
  homeownerEmail,
  canEmail,
  canEdit,
  message,
  problem,
}: {
  jobId: string;
  links: Link[];
  homeownerEmail: string;
  canEmail: boolean;
  canEdit: boolean;
  message: string | null;
  problem: string | null;
}) {
  const router = useRouter();
  const [link, setLink] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: "busy" | "ok" | "error"; text: string } | null>(null);

  async function make() {
    setStatus({ kind: "busy", text: "Making the link…" });
    const body = new FormData();
    body.set("action", "make");
    const r = await fetch(`/api/jobs/${jobId}/portal`, {
      method: "POST",
      body,
      headers: { accept: "application/json" },
    }).catch(() => null);
    const j = (await r?.json().catch(() => ({}))) as { link?: string; error?: string } | undefined;
    if (!r?.ok || !j?.link) {
      setStatus({ kind: "error", text: j?.error ?? "The link couldn't be made." });
      return;
    }
    setLink(j.link);
    setStatus(null);
    router.refresh();
  }

  async function share(l: string) {
    try {
      if (navigator.share) {
        await navigator.share({ title: "Your roofing project", url: l });
        return;
      }
      await navigator.clipboard.writeText(l);
      setStatus({ kind: "ok", text: "Link copied. Paste it into a text to the homeowner." });
    } catch {
      // share sheet closed
    }
  }

  async function turnOff(id: string) {
    if (!window.confirm("Turn this link off? The homeowner won't be able to open it anymore.")) return;
    const body = new FormData();
    body.set("action", "off");
    body.set("link", id);
    await fetch(`/api/jobs/${jobId}/portal`, { method: "POST", body, headers: { accept: "application/json" } });
    router.refresh();
  }

  return (
    <section className="panel" id="portal" data-jump="Homeowner portal">
      <h2 className="section-title">Homeowner portal</h2>
      <p className="muted small">
        One private page for the homeowner: their options, the agreement and documents to sign from their own phone,
        their install date and invoice.
      </p>
      {message && <p className="notice notice-ok">{message}</p>}
      {problem && (
        <p className="notice notice-error" role="alert">
          {problem}
        </p>
      )}
      {canEdit && (
        <div className="portal-actions">
          {canEmail ? (
            <form method="post" action={`/api/jobs/${jobId}/portal`} className="portal-email">
              <input type="hidden" name="action" value="email" />
              <input
                name="to"
                type="email"
                defaultValue={homeownerEmail}
                placeholder="homeowner@email.com"
                required
                maxLength={254}
                aria-label="Homeowner's email"
              />
              <button className="btn btn-primary btn-sm">Email the link</button>
            </form>
          ) : (
            <p className="muted small">Connect Gmail or Outlook in Settings, Email, to email it. Or text it:</p>
          )}
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => void make()}
            disabled={status?.kind === "busy"}
          >
            Get a link to text
          </button>
        </div>
      )}
      {link && (
        <div className="rpb-made">
          <input readOnly value={link} aria-label="Portal link" onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void share(link)}>
            Send
          </button>
        </div>
      )}
      {status && (
        <p className={`notice ${status.kind === "error" ? "notice-error" : "notice-ok"}`} role="status">
          {status.text}
        </p>
      )}
      {links.length > 0 && (
        <ul className="portal-links">
          {links.map((l) => (
            <li key={l.id}>
              <span>
                {l.label} · <span className="muted">{l.opened}</span>
              </span>
              {canEdit && l.live && (
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => void turnOff(l.id)}>
                  Turn off
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
