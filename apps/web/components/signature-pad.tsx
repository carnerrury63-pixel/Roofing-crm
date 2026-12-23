"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/** The words the signer agrees to before signing electronically (kept word for word with each signature). */
const CONSENT =
  "I agree to sign this document electronically. My electronic signature is the legal equivalent of my handwritten " +
  "signature and has the same effect. I can ask for a paper copy at no charge, and I can choose not to sign " +
  "electronically by asking to sign on paper instead.";

/** Where the device is, if the signer allows it. Never holds up signing for more than a few seconds. */
function whereAmI(): Promise<{ loc: "shared" | "denied" | "unavailable"; lat?: number; lng?: number; acc?: number }> {
  return new Promise((done) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return done({ loc: "unavailable" });
    const timer = setTimeout(() => done({ loc: "unavailable" }), 9000);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(timer);
        done({ loc: "shared", lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy });
      },
      (err) => {
        clearTimeout(timer);
        done({ loc: err.code === err.PERMISSION_DENIED ? "denied" : "unavailable" });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  });
}

/**
 * Sign with a finger or mouse. Sends the drawing as a PNG to `action`, with any extra fields.
 * When `askName` is set, the signer also types their name.
 */
export function SignaturePad({
  action,
  fields,
  label,
  askName,
  button,
}: {
  action: string;
  fields: Record<string, string>;
  label: string;
  askName?: boolean;
  button: string;
}) {
  const router = useRouter();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [drawn, setDrawn] = useState(false);
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [status, setStatus] = useState<{ kind: "busy" | "error"; text: string } | null>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const rect = c.getBoundingClientRect();
    c.width = Math.round(rect.width * ratio);
    c.height = Math.round(rect.height * ratio);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f172a";
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function clear() {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (c && ctx) ctx.clearRect(0, 0, c.width, c.height);
    setDrawn(false);
  }

  async function submit() {
    const c = canvas.current;
    if (!c || !drawn) {
      setStatus({ kind: "error", text: "Sign in the box first." });
      return;
    }
    if (askName && name.trim().length < 2) {
      setStatus({ kind: "error", text: "Type your full name under your signature." });
      return;
    }
    if (!agreed) {
      setStatus({ kind: "error", text: "Check the box agreeing to sign electronically first." });
      return;
    }
    setStatus({ kind: "busy", text: "Saving…" });
    const where = await whereAmI();
    const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/png"));
    if (!blob) {
      setStatus({ kind: "error", text: "That signature didn't come through. Try again." });
      return;
    }
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    if (askName) body.set("name", name);
    body.set("signature", blob, "signature.png");
    body.set("consent", "yes");
    body.set("loc", where.loc);
    if (where.lat !== undefined && where.lng !== undefined) {
      body.set("lat", String(where.lat));
      body.set("lng", String(where.lng));
      if (where.acc !== undefined) body.set("acc", String(where.acc));
    }
    try {
      body.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone);
    } catch {
      // no time zone then
    }
    try {
      const res = await fetch(action, { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setStatus({ kind: "error", text: data.error ?? "That didn't save. Try again." });
        return;
      }
      setStatus(null);
      router.refresh();
    } catch {
      setStatus({ kind: "error", text: "No connection. Try again." });
    }
  }

  return (
    <div className="sig">
      <p className="sig-label">{label}</p>
      <canvas
        ref={canvas}
        className="sig-pad"
        aria-label={label}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          const ctx = e.currentTarget.getContext("2d");
          const p = point(e);
          ctx?.beginPath();
          ctx?.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext("2d");
          const p = point(e);
          ctx?.lineTo(p.x, p.y);
          ctx?.stroke();
          setDrawn(true);
        }}
        onPointerUp={() => {
          drawing.current = false;
        }}
      />
      {askName && (
        <input
          className="sig-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Type your full name"
          maxLength={80}
          autoComplete="name"
        />
      )}
      <label className="sig-consent">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>{CONSENT}</span>
      </label>
      <p className="muted small sig-where">
        When you sign, this device may ask to share its location. It&apos;s saved with the signature, along with the
        date and time.
      </p>
      <div className="sig-actions">
        <button type="button" className="btn btn-quiet btn-sm" onClick={clear}>
          Clear
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void submit()}
          disabled={status?.kind === "busy"}
        >
          {button}
        </button>
      </div>
      {status && (
        <p className={`notice ${status.kind === "error" ? "notice-error" : "notice-ok"}`} role="status">
          {status.text}
        </p>
      )}
    </div>
  );
}
