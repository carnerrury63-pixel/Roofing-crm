"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

type Spot = { x: number; y: number };
type House = Spot & { number: string; street: string };

/** How wide one photo square is, as a share of the window. */
const ZOOMS = [0.5, 1, 2, 3.5];

/**
 * An aerial map the salesperson moves around and taps to say which house to measure. North is up.
 * It is a grid of photo squares, loaded only as they come into view, with house numbers on top.
 */
export function RoofPinPicker({
  base,
  radius,
  tiles,
  start,
  found,
  retry,
}: {
  /** Address of this run's photos and house numbers. */
  base: string;
  /** Half of one photo square's width, meters. */
  radius: number;
  /** Squares available on each side of the middle one. */
  tiles: number;
  start: Spot | null;
  /** The pin already sits on the job's own house, from the address list. */
  found: boolean;
  /** The last try missed. */
  retry: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(2);
  const [pin, setPin] = useState(start);
  const [houses, setHouses] = useState<House[]>([]);
  const [sending, setSending] = useState(false);
  const [view, setView] = useState({ c0: 0, c1: 0, r0: 0, r1: 0 });
  const across = 2 * tiles + 1;
  const reach = radius * across;
  const size = (ZOOMS[zoom] ?? 1) * across;
  const left = (x: number) => ((x + reach) / (2 * reach)) * 100;
  const top = (y: number) => ((reach - y) / (2 * reach)) * 100;

  const look = useCallback(() => {
    const el = box.current;
    if (!el || el.scrollWidth === 0) return;
    const square = el.scrollWidth / across;
    const at = (px: number) => Math.floor(px / square);
    const next = {
      c0: Math.max(0, at(el.scrollLeft - 40)),
      c1: Math.min(across - 1, at(el.scrollLeft + el.clientWidth + 40)),
      r0: Math.max(0, at(el.scrollTop - 40)),
      r1: Math.min(across - 1, at(el.scrollTop + el.clientHeight + 40)),
    };
    setView((v) => (v.c0 === next.c0 && v.c1 === next.c1 && v.r0 === next.r0 && v.r1 === next.r1 ? v : next));
  }, [across]);

  const go = useCallback(
    ({ x, y }: Spot) => {
      const el = box.current;
      if (!el) return;
      el.scrollLeft = ((x + reach) / (2 * reach)) * el.scrollWidth - el.clientWidth / 2;
      el.scrollTop = ((reach - y) / (2 * reach)) * el.scrollHeight - el.clientHeight / 2;
      look();
    },
    [reach, look],
  );

  // Zooming keeps whatever is in the middle of the window in the middle.
  const middle = useRef<Spot>(start ?? { x: 0, y: 0 });
  useLayoutEffect(() => go(middle.current), [zoom, go]);
  const zoomTo = (next: number) => {
    const el = box.current;
    if (el) {
      middle.current = {
        x: ((el.scrollLeft + el.clientWidth / 2) / el.scrollWidth) * 2 * reach - reach,
        y: reach - ((el.scrollTop + el.clientHeight / 2) / el.scrollHeight) * 2 * reach,
      };
    }
    setZoom(next);
  };

  useEffect(() => {
    let live = true;
    fetch(`${base}/houses`)
      .then((r) => (r.ok ? r.json() : []))
      .then((list: House[]) => live && setHouses(list))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [base]);

  // A mouse drags the map; fingers already scroll it.
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);

  const closest = pin
    ? houses
        .map((h) => ({ h, d: Math.hypot(h.x - pin.x, h.y - pin.y) }))
        .filter((o) => o.d < 45)
        .sort((a, b) => a.d - b.d)[0]?.h
    : undefined;

  const squares: { col: number; row: number }[] = [];
  for (let c = view.c0; c <= view.c1; c++) {
    for (let r = view.r0; r <= view.r1; r++) squares.push({ col: c - tiles, row: tiles - r });
  }

  return (
    <form method="post" action={`${base}/pin`} onSubmit={() => setSending(true)}>
      <p className="muted small">
        {retry
          ? "Move the pin: drag the map and tap the middle of the roof."
          : found
            ? "We put the pin on this address. Check it's on the right roof. If it isn't, drag the map and tap the house."
            : "This address isn't on the house list, so the map starts on the street. Drag the map and tap the house."}
      </p>
      <div className="pin-frame">
        <div className="pin-scroll" ref={box} onScroll={look}>
          <button
            type="button"
            className="pin-photo"
            style={{ width: `${size * 100}%` }}
            aria-label="Aerial map. Drag to move, tap the house to measure."
            onPointerDown={(e) => {
              const el = box.current;
              if (e.pointerType !== "mouse" || !el) return;
              drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
            }}
            onPointerMove={(e) => {
              const [d, el] = [drag.current, box.current];
              if (!d || !el || e.buttons !== 1) return;
              if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) d.moved = true;
              if (!d.moved) return;
              el.scrollLeft = d.left - (e.clientX - d.x);
              el.scrollTop = d.top - (e.clientY - d.y);
            }}
            onClick={(e) => {
              const dragged = drag.current?.moved;
              drag.current = null;
              if (dragged) return;
              const r = e.currentTarget.getBoundingClientRect();
              // A keyboard press has no position; use the middle of what's showing.
              const shown = box.current?.getBoundingClientRect() ?? r;
              const [cx, cy] =
                e.detail === 0 ? [shown.left + shown.width / 2, shown.top + shown.height / 2] : [e.clientX, e.clientY];
              const x = ((cx - r.left) / r.width) * 2 * reach - reach;
              const y = reach - ((cy - r.top) / r.height) * 2 * reach;
              setPin({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
            }}
          >
            {squares.map(({ col, row }) => (
              <img
                key={`${col},${row}`}
                src={col === 0 && row === 0 ? `${base}/photo?of=address` : `${base}/tile?col=${col}&row=${row}`}
                alt=""
                draggable={false}
                style={{
                  left: `${((col + tiles) / across) * 100}%`,
                  top: `${((tiles - row) / across) * 100}%`,
                  width: `${100 / across}%`,
                  height: `${100 / across}%`,
                }}
              />
            ))}
            {zoom > 0 &&
              houses.map((h) => (
                <span
                  key={`${h.number}|${h.street}|${h.x}|${h.y}`}
                  className={h === closest ? "pin-house pin-house-on" : "pin-house"}
                  style={{ left: `${left(h.x)}%`, top: `${top(h.y)}%` }}
                >
                  {h.number}
                </span>
              ))}
            {!found && !retry && <span className="pin-address" style={{ left: "50%", top: "50%" }} />}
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
            onClick={() => zoomTo(Math.min(ZOOMS.length - 1, zoom + 1))}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoom === 0}
            onClick={() => zoomTo(Math.max(0, zoom - 1))}
          >
            −
          </button>
          <button type="button" aria-label="Back to the pin" onClick={() => go(pin ?? { x: 0, y: 0 })}>
            ◎
          </button>
        </div>
      </div>
      <p className="small" role="status">
        {pin === null ? (
          <span className="muted">No house picked yet.</span>
        ) : closest ? (
          <>
            Pin is on <strong>{`${closest.number} ${closest.street}`}</strong>
          </>
        ) : houses.length > 0 ? (
          <span className="muted">No listed address right by the pin. Make sure it&apos;s the right house.</span>
        ) : null}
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
