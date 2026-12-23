"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Kind = "pen" | "arrow" | "line" | "circle" | "box" | "text";
type Pt = [number, number];
type Shape = { kind: Kind; color: string; width: number; points: Pt[]; text?: string; size?: number };
type Tool = Kind | "move";

const COLORS = ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#ffffff", "#111111"] as const;
const COLOR_NAMES: Record<string, string> = {
  "#ff3b30": "Red",
  "#ffcc00": "Yellow",
  "#34c759": "Green",
  "#0a84ff": "Blue",
  "#ffffff": "White",
  "#111111": "Black",
};
const SIZES = [
  { label: "Thin", width: 0.004, text: 0.035 },
  { label: "Medium", width: 0.008, text: 0.05 },
  { label: "Thick", width: 0.014, text: 0.075 },
] as const;
const TOOLS: { tool: Tool; label: string; icon: string }[] = [
  { tool: "move", label: "Move", icon: "M12 2l3 3h-2v6h6V9l3 3-3 3v-2h-6v6h2l-3 3-3-3h2v-6H5v2l-3-3 3-3v2h6V5H9z" },
  { tool: "circle", label: "Circle", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" },
  { tool: "arrow", label: "Arrow", icon: "M4 20L18 6M18 6h-8M18 6v8" },
  { tool: "box", label: "Box", icon: "M4 5h16v14H4z" },
  { tool: "line", label: "Line", icon: "M4 20L20 4" },
  { tool: "pen", label: "Draw", icon: "M3 17c3-1 4-6 7-6s3 5 6 5 4-4 5-6" },
  { tool: "text", label: "Text", icon: "M5 5h14M12 5v14" },
];

const MAX_SIDE = 1600;

/** A shape's point, or the corner if it's missing. */
const pt = (s: Shape, i: number): Pt => s.points[i] ?? s.points[0] ?? [0, 0];
const sizeOf = (i: number) => SIZES[i] ?? SIZES[1];
const MAX_BYTES = 1_500_000;

// ---------- Geometry (all in photo fractions; x by width, y by height) ----------

function bounds(s: Shape, aspect: number, measure?: (s: Shape) => number): [number, number, number, number] {
  if (s.kind === "text") {
    const [x, y] = s.points[0] ?? [0, 0];
    const h = (s.size ?? 0.05) * aspect;
    const w = measure ? measure(s) : (s.text?.length ?? 1) * (s.size ?? 0.05) * 0.6;
    return [x, y - h, x + w, y + h * 0.25];
  }
  const xs = s.points.map((p) => p[0]);
  const ys = s.points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function distToSeg(p: Pt, a: Pt, b: Pt, aspect: number): number {
  // Work in a square space so the distance is the same across and down.
  const [px, py, ax, ay, bx, by] = [p[0], p[1] * aspect, a[0], a[1] * aspect, b[0], b[1] * aspect];
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Handles you can drag to change a shape's size or ends. */
function handles(s: Shape): Pt[] {
  if (s.kind === "arrow" || s.kind === "line") return [pt(s, 0), pt(s, 1)];
  if (s.kind === "circle" || s.kind === "box") {
    const [a, b] = [pt(s, 0), pt(s, 1)];
    return [a, [b[0], a[1]], b, [a[0], b[1]]];
  }
  return [];
}

export function PhotoMarkup({
  jobId,
  photoId,
  onClose,
  onSaved,
}: {
  jobId: string;
  photoId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [ready, setReady] = useState(false);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [undo, setUndo] = useState<Shape[][]>([]);
  const [redo, setRedo] = useState<Shape[][]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [tool, setTool] = useState<Tool>("circle");
  const [color, setColor] = useState<string>(COLORS[0]);
  const [size, setSize] = useState(1);
  const [status, setStatus] = useState<{ kind: "busy" | "error"; text: string } | null>(null);
  const [hadMarkup, setHadMarkup] = useState(false);
  const [view, setView] = useState({ w: 0, h: 0 });
  const drag = useRef<
    | { mode: "draw"; index: number }
    | { mode: "move"; index: number; from: Pt; start: Shape }
    | { mode: "handle"; index: number; handle: number; start: Shape }
    | null
  >(null);

  const aspect = view.w > 0 ? view.w / view.h : 1;

  // Load the original photo and any shapes already drawn on it.
  useEffect(() => {
    let live = true;
    const img = new Image();
    img.onload = async () => {
      if (!live) return;
      imgRef.current = img;
      try {
        const r = await fetch(`/api/jobs/${jobId}/photos/${photoId}/markup`, {
          headers: { accept: "application/json" },
        });
        const j = (await r.json()) as { markup?: { shapes?: Shape[] } | null };
        if (live && j.markup?.shapes?.length) {
          setShapes(j.markup.shapes);
          setHadMarkup(true);
        }
      } catch {
        // starts blank
      }
      if (live) setReady(true);
    };
    img.onerror = () => live && setStatus({ kind: "error", text: "The photo couldn't be loaded." });
    img.src = `/api/photos/${photoId}?original=1`;
    return () => {
      live = false;
    };
  }, [jobId, photoId]);

  // Fit the photo to the screen.
  useEffect(() => {
    function fit() {
      const img = imgRef.current;
      const box = wrapRef.current;
      if (!img || !box) return;
      const cs = getComputedStyle(box);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const scale = Math.min(
        (box.clientWidth - padX) / img.naturalWidth,
        (box.clientHeight - padY) / img.naturalHeight,
      );
      setView({ w: Math.floor(img.naturalWidth * scale), h: Math.floor(img.naturalHeight * scale) });
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [ready]);

  const measureOn = useCallback(
    (ctx: CanvasRenderingContext2D, W: number) => (s: Shape) => {
      ctx.font = `700 ${(s.size ?? 0.05) * W}px Inter, system-ui, sans-serif`;
      return ctx.measureText(s.text ?? "").width / W;
    },
    [],
  );

  /** Draws the shapes onto a canvas of any size. */
  const paint = useCallback(
    (ctx: CanvasRenderingContext2D, W: number, Hh: number, list: Shape[], sel: number | null) => {
      const img = imgRef.current;
      ctx.clearRect(0, 0, W, Hh);
      if (img) ctx.drawImage(img, 0, 0, W, Hh);
      const X = (p: Pt): [number, number] => [p[0] * W, p[1] * Hh];
      for (const s of list) {
        const lw = Math.max(1.5, s.width * W);
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = lw;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        // A soft shadow keeps marks readable on busy roofs.
        ctx.shadowColor = s.color === "#111111" ? "rgba(255,255,255,.55)" : "rgba(0,0,0,.45)";
        ctx.shadowBlur = lw * 0.9;
        ctx.beginPath();
        if (s.kind === "pen") {
          s.points.forEach((p, i) => (i ? ctx.lineTo(...X(p)) : ctx.moveTo(...X(p))));
          ctx.stroke();
        } else if (s.kind === "line" || s.kind === "arrow") {
          const [a, b] = [X(pt(s, 0)), X(pt(s, 1))];
          ctx.moveTo(...a);
          ctx.lineTo(...b);
          ctx.stroke();
          if (s.kind === "arrow") {
            const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
            const head = Math.max(12, lw * 4.2);
            ctx.beginPath();
            ctx.moveTo(...b);
            ctx.lineTo(b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45));
            ctx.lineTo(b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45));
            ctx.closePath();
            ctx.fill();
          }
        } else if (s.kind === "circle" || s.kind === "box") {
          const [a, b] = [X(pt(s, 0)), X(pt(s, 1))];
          const [x, y, w, h] = [
            Math.min(a[0], b[0]),
            Math.min(a[1], b[1]),
            Math.abs(b[0] - a[0]),
            Math.abs(b[1] - a[1]),
          ];
          if (s.kind === "circle") ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
          else ctx.rect(x, y, w, h);
          ctx.stroke();
        } else if (s.kind === "text" && s.text) {
          const px = (s.size ?? 0.05) * W;
          ctx.font = `700 ${px}px Inter, system-ui, sans-serif`;
          ctx.shadowBlur = 0;
          ctx.lineWidth = Math.max(2, px * 0.14);
          ctx.strokeStyle = s.color === "#111111" ? "#ffffff" : "#000000";
          ctx.strokeText(s.text, ...X(pt(s, 0)));
          ctx.fillText(s.text, ...X(pt(s, 0)));
        }
        ctx.shadowBlur = 0;
      }
      if (sel !== null && list[sel]) {
        const s = list[sel];
        const [x1, y1, x2, y2] = bounds(s, W / Hh, measureOn(ctx, W));
        ctx.setLineDash([6, 5]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#ffffff";
        ctx.strokeRect(x1 * W - 8, y1 * Hh - 8, (x2 - x1) * W + 16, (y2 - y1) * Hh + 16);
        ctx.setLineDash([]);
        for (const h of handles(s)) {
          const [hx, hy] = X(h);
          ctx.beginPath();
          ctx.arc(hx, hy, 11, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = "#0a84ff";
          ctx.stroke();
        }
      }
    },
    [measureOn],
  );

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !ready || view.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = view.w * dpr;
    c.height = view.h * dpr;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint(ctx, view.w, view.h, shapes, selected);
  }, [shapes, selected, view, ready, paint]);

  const commit = (next: Shape[]) => {
    setUndo((u) => [...u.slice(-49), shapes]);
    setRedo([]);
    setShapes(next);
  };

  const at = (e: React.PointerEvent): Pt => {
    const r = canvasRef.current?.getBoundingClientRect();
    if (!r) return [0, 0];
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };

  /** Which shape a finger landed on, topmost first. */
  function hit(p: Pt): number | null {
    const ctx = canvasRef.current?.getContext("2d");
    const tol = 22 / view.w;
    for (let i = shapes.length - 1; i >= 0; i--) {
      const s = shapes[i];
      if (!s) continue;
      if (s.kind === "pen") {
        for (let k = 1; k < s.points.length; k++)
          if (distToSeg(p, s.points[k - 1] ?? [0, 0], s.points[k] ?? [0, 0], 1 / aspect) < tol) return i;
      } else if (s.kind === "line" || s.kind === "arrow") {
        if (distToSeg(p, pt(s, 0), pt(s, 1), 1 / aspect) < tol) return i;
      } else {
        const [x1, y1, x2, y2] = bounds(s, aspect, ctx ? measureOn(ctx, view.w) : undefined);
        const ty = tol * aspect;
        if (p[0] > x1 - tol && p[0] < x2 + tol && p[1] > y1 - ty && p[1] < y2 + ty) return i;
      }
    }
    return null;
  }

  function onDown(e: React.PointerEvent) {
    if (!ready) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = at(e);
    // Grab a handle of the picked shape to resize it.
    if (selected !== null && shapes[selected]) {
      const hs = handles(shapes[selected]);
      const near = hs.findIndex((h) => Math.hypot((h[0] - p[0]) * view.w, (h[1] - p[1]) * view.h) < 26);
      if (near >= 0) {
        setUndo((u) => [...u.slice(-49), shapes]);
        setRedo([]);
        drag.current = {
          mode: "handle",
          index: selected,
          handle: near,
          start: shapes[selected] ?? { kind: "line", color, width: 0.008, points: [p, p] },
        };
        return;
      }
    }
    const found = hit(p);
    if (found !== null && (tool === "move" || found === selected)) {
      setSelected(found);
      setUndo((u) => [...u.slice(-49), shapes]);
      setRedo([]);
      drag.current = {
        mode: "move",
        index: found,
        from: p,
        start: shapes[found] ?? shapes[0] ?? { kind: "line", color, width: 0.008, points: [p, p] },
      };
      return;
    }
    if (tool === "move") {
      setSelected(found);
      return;
    }
    const w = sizeOf(size).width;
    if (tool === "text") {
      const text = window.prompt("Text to add", "")?.trim();
      if (!text) return;
      commit([
        ...shapes,
        { kind: "text", color, width: w, points: [p], text: text.slice(0, 120), size: sizeOf(size).text },
      ]);
      setSelected(shapes.length);
      return;
    }
    const shape: Shape = { kind: tool, color, width: w, points: tool === "pen" ? [p] : [p, p] };
    commit([...shapes, shape]);
    setSelected(null);
    drag.current = { mode: "draw", index: shapes.length };
  }

  function onMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    setShapes((list) => {
      const next = list.slice();
      const s = next[d.index];
      if (!s) return list;
      if (d.mode === "draw") {
        if (s.kind === "pen") {
          const last = s.points[s.points.length - 1] ?? p;
          if (Math.hypot((last[0] - p[0]) * view.w, (last[1] - p[1]) * view.h) < 2 || s.points.length >= 2000)
            return list;
          next[d.index] = { ...s, points: [...s.points, p] };
        } else next[d.index] = { ...s, points: [pt(s, 0), p] };
      } else if (d.mode === "move") {
        const [dx, dy] = [p[0] - d.from[0], p[1] - d.from[1]];
        next[d.index] = { ...d.start, points: d.start.points.map(([x, y]) => [x + dx, y + dy] as Pt) };
      } else {
        const st = d.start;
        if (st.kind === "arrow" || st.kind === "line") {
          const pts = st.points.slice() as Pt[];
          pts[d.handle] = p;
          next[d.index] = { ...st, points: pts };
        } else {
          // Dragging a corner keeps the opposite corner still.
          const corners = handles(st);
          const opposite = corners[(d.handle + 2) % 4] ?? p;
          next[d.index] = { ...st, points: [opposite, p] };
        }
      }
      return next;
    });
  }

  function onUp() {
    const d = drag.current;
    drag.current = null;
    if (d?.mode === "draw") {
      const s = shapes[d.index];
      // A tap with no drag isn't a shape.
      if (s && s.kind !== "pen") {
        const [a, b] = [pt(s, 0), pt(s, 1)];
        if (Math.hypot((a[0] - b[0]) * view.w, (a[1] - b[1]) * view.h) < 8) {
          setShapes((list) => list.filter((_, i) => i !== d.index));
          setUndo((u) => u.slice(0, -1));
          return;
        }
      }
      setSelected(d.index);
    }
  }

  // Color and size change the picked shape too.
  function pickColor(c: string) {
    setColor(c);
    if (selected !== null && shapes[selected]) commit(shapes.map((s, i) => (i === selected ? { ...s, color: c } : s)));
  }
  function pickSize(n: number) {
    setSize(n);
    if (selected !== null && shapes[selected]) {
      const z = sizeOf(n);
      commit(
        shapes.map((s, i) =>
          i === selected ? { ...s, width: z.width, ...(s.kind === "text" ? { size: z.text } : {}) } : s,
        ),
      );
    }
  }
  function editText() {
    if (selected === null) return;
    const s = shapes[selected];
    if (s?.kind !== "text") return;
    const text = window.prompt("Change the text", s.text ?? "")?.trim();
    if (text) commit(shapes.map((x, i) => (i === selected ? { ...x, text: text.slice(0, 120) } : x)));
  }
  function remove() {
    if (selected === null) return;
    commit(shapes.filter((_, i) => i !== selected));
    setSelected(null);
  }
  function doUndo() {
    const prev = undo[undo.length - 1];
    if (!prev) return;
    setRedo((r) => [...r, shapes]);
    setUndo((u) => u.slice(0, -1));
    setShapes(prev);
    setSelected(null);
  }
  function doRedo() {
    const next = redo[redo.length - 1];
    if (!next) return;
    setUndo((u) => [...u, shapes]);
    setRedo((r) => r.slice(0, -1));
    setShapes(next);
    setSelected(null);
  }

  async function save() {
    const img = imgRef.current;
    if (!img) return;
    setSelected(null);
    setStatus({ kind: "busy", text: "Saving…" });
    const body = new FormData();
    if (shapes.length === 0) {
      body.set("action", "clear");
    } else {
      const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const [W, H] = [Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale)];
      const out = document.createElement("canvas");
      out.width = W;
      out.height = H;
      const ctx = out.getContext("2d");
      if (!ctx) return;
      paint(ctx, W, H, shapes, null);
      let full: Blob | null = null;
      for (const q of [0.86, 0.78, 0.68, 0.58]) {
        full = await new Promise<Blob | null>((ok) => out.toBlob(ok, "image/jpeg", q));
        if (full && full.size <= MAX_BYTES) break;
      }
      const t = document.createElement("canvas");
      const ts = Math.min(1, 400 / Math.max(W, H));
      t.width = Math.round(W * ts);
      t.height = Math.round(H * ts);
      t.getContext("2d")?.drawImage(out, 0, 0, t.width, t.height);
      const thumb = await new Promise<Blob | null>((ok) => t.toBlob(ok, "image/jpeg", 0.72));
      if (!full || full.size > MAX_BYTES) {
        setStatus({ kind: "error", text: "That picture is too big to save." });
        return;
      }
      body.set("image", full, "marked.jpg");
      if (thumb) body.set("thumb", thumb, "thumb.jpg");
      body.set("markup", JSON.stringify({ version: 1, shapes }));
    }
    try {
      const r = await fetch(`/api/jobs/${jobId}/photos/${photoId}/markup`, {
        method: "POST",
        body,
        headers: { accept: "application/json" },
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        setStatus({ kind: "error", text: j.error ?? "That didn't save. Try again." });
        return;
      }
      onSaved();
    } catch {
      setStatus({ kind: "error", text: "No signal. Try again when you have one." });
    }
  }

  async function backToOriginal() {
    if (!window.confirm("Remove all the markup and go back to the original photo?")) return;
    const body = new FormData();
    body.set("action", "clear");
    const r = await fetch(`/api/jobs/${jobId}/photos/${photoId}/markup`, {
      method: "POST",
      body,
      headers: { accept: "application/json" },
    });
    if (r.ok) onSaved();
    else setStatus({ kind: "error", text: "That didn't work. Try again." });
  }

  // Keyboard on a computer: Delete removes, Ctrl+Z undoes, Escape closes.
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.key === "Delete" || e.key === "Backspace") && selected !== null) {
        e.preventDefault();
        remove();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      } else if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const sel = selected !== null ? shapes[selected] : undefined;

  return (
    <div className="mk" role="dialog" aria-modal="true" aria-label="Mark up photo">
      <div className="mk-top">
        <button type="button" className="mk-plain" onClick={onClose}>
          Cancel
        </button>
        <div className="mk-history">
          <button type="button" className="mk-icon" onClick={doUndo} disabled={undo.length === 0} aria-label="Undo">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
            </svg>
          </button>
          <button type="button" className="mk-icon" onClick={doRedo} disabled={redo.length === 0} aria-label="Redo">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          className="mk-save"
          onClick={() => void save()}
          disabled={!ready || status?.kind === "busy"}
        >
          Save
        </button>
      </div>

      <div className="mk-stage" ref={wrapRef}>
        {!ready && <p className="mk-loading">{status?.text ?? "Loading the photo…"}</p>}
        <canvas
          ref={canvasRef}
          style={{ width: view.w, height: view.h, display: ready ? "block" : "none" }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={editText}
        />
      </div>

      {status && ready && (
        <p className={`mk-status ${status.kind === "error" ? "mk-status-error" : ""}`} role="status">
          {status.text}
        </p>
      )}

      <div className="mk-bottom">
        {sel ? (
          <div className="mk-selbar">
            <span>
              {sel.kind === "circle" || sel.kind === "box" || sel.kind === "arrow" || sel.kind === "line"
                ? "Drag the dots to resize. Drag the shape to move it."
                : "Drag to move it."}
            </span>
            {sel.kind === "text" && (
              <button type="button" className="mk-chip" onClick={editText}>
                Edit text
              </button>
            )}
            <button type="button" className="mk-chip mk-danger" onClick={remove}>
              Delete
            </button>
            <button type="button" className="mk-chip" onClick={() => setSelected(null)}>
              Done
            </button>
          </div>
        ) : (
          <div className="mk-hint">
            {tool === "move"
              ? "Tap a shape to pick it."
              : tool === "text"
                ? "Tap where the words go."
                : `Drag on the photo to draw ${tool === "pen" ? "" : `a${tool === "arrow" ? "n" : ""} `}${TOOLS.find((t) => t.tool === tool)?.label.toLowerCase()}.`}
          </div>
        )}
        <div className="mk-row mk-colors" role="group" aria-label="Color">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`mk-swatch${color === c ? " is-on" : ""}`}
              style={{ background: c }}
              aria-label={COLOR_NAMES[c]}
              aria-pressed={color === c}
              onClick={() => pickColor(c)}
            />
          ))}
          <span className="mk-sep" />
          {SIZES.map((z, i) => (
            <button
              key={z.label}
              type="button"
              className={`mk-size${size === i ? " is-on" : ""}`}
              aria-label={z.label}
              aria-pressed={size === i}
              onClick={() => pickSize(i)}
            >
              <span style={{ height: 3 + i * 4, width: 3 + i * 4 }} />
            </button>
          ))}
        </div>
        <div className="mk-row mk-tools" role="group" aria-label="Tool">
          {TOOLS.map((t) => (
            <button
              key={t.tool}
              type="button"
              className={`mk-tool${tool === t.tool ? " is-on" : ""}`}
              aria-pressed={tool === t.tool}
              onClick={() => {
                setTool(t.tool);
                if (t.tool !== "move") setSelected(null);
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={t.icon} />
              </svg>
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        {hadMarkup && (
          <button type="button" className="mk-plain mk-original" onClick={() => void backToOriginal()}>
            Go back to the original photo
          </button>
        )}
      </div>
    </div>
  );
}
