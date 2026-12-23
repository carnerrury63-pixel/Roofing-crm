"use client";

import { useLayoutEffect, useRef, useState } from "react";

const ZOOMS = [1, 2, 3.5];

/** An aerial photo the salesperson taps to say which house to measure. North is up. */
export function RoofPinPicker({
  src,
  radius,
  action,
  start,
}: {
  src: string;
  /** Half the photo's width, meters. */
  radius: number;
  action: string;
  start: { x: number; y: number } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pin, setPin] = useState(start);
  const [sending, setSending] = useState(false);
  const size = ZOOMS[zoom] ?? 1;
  const left = (x: number) => ((x + radius) / (2 * radius)) * 100;
  const top = (y: number) => ((radius - y) / (2 * radius)) * 100;

  // Zooming keeps the pin (or the address, before there's a pin) in the middle.
  const middle = useRef(pin ?? { x: 0, y: 0 });
  middle.current = pin ?? middle.current;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const { x, y } = middle.current;
    el.scrollLeft = ((x + radius) / (2 * radius)) * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = ((radius - y) / (2 * radius)) * el.scrollHeight - el.clientHeight / 2;
  }, [zoom, radius]);

  return (
    <form method="post" action={action} onSubmit={() => setSending(true)}>
      <div className="pin-frame">
        <div className="pin-scroll" ref={box}>
          <button
            type="button"
            className="pin-photo"
            style={{ width: `${size * 100}%` }}
            aria-label="Aerial photo. Tap the house to measure."
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              // A keyboard press has no position; use the middle of what's showing.
              const view = box.current?.getBoundingClientRect() ?? r;
              const [cx, cy] =
                e.detail === 0 ? [view.left + view.width / 2, view.top + view.height / 2] : [e.clientX, e.clientY];
              const x = ((cx - r.left) / r.width) * 2 * radius - radius;
              const y = radius - ((cy - r.top) / r.height) * 2 * radius;
              setPin({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
            }}
          >
            <img src={src} alt="" draggable={false} />
            <span className="pin-address" style={{ left: "50%", top: "50%" }} />
            {pin && (
              <span className="pin-mark" style={{ left: `${left(pin.x)}%`, top: `${top(pin.y)}%` }}>
                <svg viewBox="0 0 24 32" width="30" height="40" aria-hidden="true">
                  <path d="M12 31C12 31 23 19 23 11.5A11 11 0 0 0 1 11.5C1 19 12 31 12 31Z" />
                  <circle cx="12" cy="11.5" r="4" />
                </svg>
              </span>
            )}
          </button>
        </div>
        <div className="pin-zoom">
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zoom === ZOOMS.length - 1}
            onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoom === 0}
            onClick={() => setZoom((z) => Math.max(0, z - 1))}
          >
            −
          </button>
        </div>
      </div>
      <p className="muted small">
        The ring is where the address lookup landed. It&apos;s often on the street, so check the house itself.
      </p>
      <input type="hidden" name="x" value={pin?.x ?? ""} />
      <input type="hidden" name="y" value={pin?.y ?? ""} />
      <div className="form-actions">
        <button className="btn btn-primary" type="submit" disabled={pin === null || sending}>
          {pin === null ? "Tap the house first" : sending ? "Starting…" : "Measure this house"}
        </button>
      </div>
    </form>
  );
}
