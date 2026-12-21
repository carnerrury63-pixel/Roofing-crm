"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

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
    setStatus({ kind: "busy", text: "Saving…" });
    const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/png"));
    if (!blob) {
      setStatus({ kind: "error", text: "That signature didn't come through. Try again." });
      return;
    }
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    if (askName) body.set("name", name);
    body.set("signature", blob, "signature.png");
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
