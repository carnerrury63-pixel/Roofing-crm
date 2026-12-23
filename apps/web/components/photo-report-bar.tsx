"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PhotoMarkup } from "@/components/photo-markup";

type Photo = { id: string; tag: string; tagName: string; thumb: string };
type Link = { id: string; title: string; label: string; live: boolean; opened: string };

/** One photo's "Mark up" button; opens the drawing tools full screen. */
export function MarkupButton({ jobId, photoId, marked }: { jobId: string; photoId: string; marked: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="fc-markup" onClick={() => setOpen(true)}>
        {marked ? "Edit markup" : "Mark up"}
      </button>
      {open && (
        <PhotoMarkup
          jobId={jobId}
          photoId={photoId}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

/**
 * The job's photo report: open the PDF, or make a link to send. All photos, some types, or hand-picked ones.
 * Links expire and can be turned off.
 */
export function PhotoReportBar({
  jobId,
  photos,
  links,
  canShare,
}: {
  jobId: string;
  photos: Photo[];
  links: Link[];
  canShare: boolean;
}) {
  const router = useRouter();
  const tags = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>();
    for (const p of photos) m.set(p.tag, { name: p.tagName, n: (m.get(p.tag)?.n ?? 0) + 1 });
    return [...m.entries()];
  }, [photos]);
  const [mode, setMode] = useState<"all" | "pick">("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState("Photo report");
  const [days, setDays] = useState("30");
  const [made, setMade] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: "busy" | "ok" | "error"; text: string } | null>(null);

  const ids = mode === "all" ? [] : photos.filter((p) => picked.has(p.id)).map((p) => p.id);
  const none = mode === "pick" && ids.length === 0;
  const pdfHref = `/api/jobs/${jobId}/photo-report${ids.length ? `?ids=${ids.join(",")}` : ""}`;
  const parts = Math.ceil((ids.length || photos.length) / 60);

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleTag = (tag: string) => {
    const inTag = photos.filter((p) => p.tag === tag).map((p) => p.id);
    const allIn = inTag.every((id) => picked.has(id));
    setPicked((s) => {
      const n = new Set(s);
      for (const id of inTag) {
        if (allIn) n.delete(id);
        else n.add(id);
      }
      return n;
    });
  };

  async function makeLink() {
    setStatus({ kind: "busy", text: "Making the link…" });
    const body = new FormData();
    body.set("action", "make");
    body.set("ids", ids.join(","));
    body.set("title", title);
    body.set("days", days);
    try {
      const r = await fetch(`/api/jobs/${jobId}/photo-report`, {
        method: "POST",
        body,
        headers: { accept: "application/json" },
      });
      const j = (await r.json().catch(() => ({}))) as { link?: string; error?: string };
      if (!r.ok || !j.link) {
        setStatus({ kind: "error", text: j.error ?? "The link couldn't be made." });
        return;
      }
      setMade(j.link);
      setStatus(null);
      router.refresh();
    } catch {
      setStatus({ kind: "error", text: "No signal. Try again." });
    }
  }

  async function share(link: string) {
    try {
      if (navigator.share) {
        await navigator.share({ title, url: link });
        return;
      }
      await navigator.clipboard.writeText(link);
      setStatus({ kind: "ok", text: "Link copied. Paste it into a text or email." });
    } catch {
      // share sheet closed
    }
  }

  async function turnOff(id: string) {
    if (!window.confirm("Turn this link off? Anyone who has it won't be able to open the report.")) return;
    const body = new FormData();
    body.set("action", "off");
    body.set("link", id);
    await fetch(`/api/jobs/${jobId}/photo-report`, { method: "POST", body, headers: { accept: "application/json" } });
    router.refresh();
  }

  return (
    <div className="rpb">
      <div className="rpb-head">
        <strong>Photo report</strong>
        <span className="muted small">A PDF of this job&apos;s photos, with your logo.</span>
      </div>
      <div className="rpb-choose" role="radiogroup" aria-label="Which photos">
        <label className={mode === "all" ? "is-on" : ""}>
          <input type="radio" name="rpb-mode" checked={mode === "all"} onChange={() => setMode("all")} />
          All {photos.length} photos
        </label>
        <label className={mode === "pick" ? "is-on" : ""}>
          <input type="radio" name="rpb-mode" checked={mode === "pick"} onChange={() => setMode("pick")} />
          Pick photos
        </label>
      </div>
      {mode === "pick" && (
        <div className="rpb-pick">
          <div className="rpb-tags">
            {tags.map(([t, v]) => (
              <button
                key={t}
                type="button"
                className={`chip-toggle${photos.filter((p) => p.tag === t).every((p) => picked.has(p.id)) ? " is-on" : ""}`}
                onClick={() => toggleTag(t)}
              >
                {v.name} {v.n}
              </button>
            ))}
          </div>
          <ul className="rpb-grid">
            {photos.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={picked.has(p.id) ? "is-on" : ""}
                  aria-pressed={picked.has(p.id)}
                  aria-label={`${p.tagName} photo`}
                  onClick={() => toggle(p.id)}
                >
                  <img src={p.thumb} alt="" loading="lazy" />
                  <span className="rpb-check" aria-hidden="true">
                    ✓
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">{ids.length} picked</p>
        </div>
      )}
      <div className="rpb-actions">
        {Array.from({ length: Math.max(1, parts) }, (_, i) => (
          <a
            key={i}
            className={`btn btn-primary${none ? " is-disabled" : ""}`}
            href={none ? undefined : `${pdfHref}${parts > 1 ? `${ids.length ? "&" : "?"}part=${i + 1}` : ""}`}
            target="_blank"
            rel="noopener"
            aria-disabled={none}
          >
            {parts > 1 ? `Open PDF ${i + 1}` : "Open PDF"}
          </a>
        ))}
      </div>
      {canShare && (
        <details className="rpb-share">
          <summary className="btn btn-quiet">Share a link</summary>
          <div className="rpb-form">
            <label>
              Title
              <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label>
              Link works for
              <select value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
              </select>
            </label>
            <p className="muted small">
              Anyone with the link can see these photos without signing in — good for homeowners and adjusters.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              disabled={none || status?.kind === "busy"}
              onClick={() => void makeLink()}
            >
              Make link
            </button>
            {made && (
              <div className="rpb-made">
                <input readOnly value={made} aria-label="Report link" onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn btn-primary" onClick={() => void share(made)}>
                  Send
                </button>
              </div>
            )}
          </div>
        </details>
      )}
      {status && (
        <p className={`notice ${status.kind === "error" ? "notice-error" : "notice-ok"}`} role="status">
          {status.text}
        </p>
      )}
      {links.length > 0 && (
        <details className="rpb-links">
          <summary>Links sent ({links.length})</summary>
          <ul>
            {links.map((l) => (
              <li key={l.id}>
                <div>
                  <strong>{l.title}</strong>
                  <span className="muted small">
                    {l.label} · {l.opened}
                  </span>
                </div>
                {l.live && (
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => void turnOff(l.id)}>
                    Turn off
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
