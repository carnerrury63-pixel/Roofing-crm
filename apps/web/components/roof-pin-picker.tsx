"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

type Spot = { x: number; y: number };
type House = Spot & { number: string; street: string };

/** How wide one photo square is, as a share of the window. */
const ZOOMS = [0.5, 1, 2, 3.5];
/** Sharper squares asked for at once, and tries for each photo. */
const AT_ONCE = 3;
const TRIES = 3;

/**
 * An aerial map the salesperson moves around and taps to say which house to measure. North is up.
 * One wide photo covers the whole map; sharper squares fill in on top as they come into view, a few at
 * a time, and a missed one is tried again. House numbers go on top.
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
  const [numbers, setNumbers] = useState<{ state: "loading" | "ok" | "failed"; problem?: string }>({
    state: "loading",
  });
  const [numbersTry, setNumbersTry] = useState(0);
  // Photos start after the page is live, so a load or a miss is never overlooked.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [wide, setWide] = useState<{ state: "loading" | "ok" | "failed"; tries: number }>({
    state: "loading",
    tries: 0,
  });
  const [sharp, setSharp] = useState<Record<string, { ok: boolean; tries: number }>>({});
  /** Put the pin on the job's own house once the list has it, unless a person already picked. */
  const placeOwn = useRef(start === null);
  const [placed, setPlaced] = useState(found);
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
    setNumbers({ state: "loading" });
    // Never a kept copy: an older, empty answer must not hide the numbers.
    fetch(`${base}/houses?v=2&try=${numbersTry}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((body: { houses?: House[]; own?: House | null; problem?: string }) => {
        if (!live) return;
        setHouses(body.houses ?? []);
        setNumbers(body.problem || !body.houses ? { state: "failed", problem: body.problem } : { state: "ok" });
        if (body.own && placeOwn.current) {
          const own = { x: body.own.x, y: body.own.y };
          placeOwn.current = false;
          setPin(own);
          setPlaced(true);
          middle.current = own;
          go(own);
        }
      })
      .catch(() => live && setNumbers({ state: "failed" }));
    return () => {
      live = false;
    };
  }, [base, numbersTry, go]);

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
  const [midC, midR] = [(view.c0 + view.c1) / 2 - tiles, tiles - (view.r0 + view.r1) / 2];
  squares.sort((a, b) => Math.hypot(a.col - midC, a.row - midR) - Math.hypot(b.col - midC, b.row - midR));
  const inView = houses.filter((h) => {
    const [c, r] = [Math.floor((h.x + reach) / (2 * radius)), Math.floor((reach - h.y) / (2 * radius))];
    return c >= view.c0 && c <= view.c1 && r >= view.r0 && r <= view.r1;
  });
  let waiting = 0;
  // Zoomed all the way out, the wide photo is already as sharp as the screen can show.
  const shown = squares.filter(({ col, row }) => {
    if (!ready) return false;
    const s = sharp[`${col},${row}`];
    if (s?.ok) return true;
    if (zoom === 0 && (col !== 0 || row !== 0)) return false;
    return (s?.tries ?? 0) < TRIES && waiting++ < AT_ONCE;
  });
  const missed = (key: string) =>
    setSharp((all) => ({ ...all, [key]: { ok: false, tries: (all[key]?.tries ?? 0) + 1 } }));

  return (
    <form method="post" action={`${base}/pin`} onSubmit={() => setSending(true)}>
      <p className="muted small">
        {retry
          ? "Move the pin: drag the map and tap the middle of the roof."
          : placed
            ? "We put the pin on this address. Check it's on the right roof. If it isn't, drag the map and tap the house."
            : "We couldn't find this exact house, so the map starts on its street. Drag the map and tap the house."}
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
              placeOwn.current = false;
              setPin({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
            }}
          >
            {ready && wide.state !== "failed" && (
              <img
                key={`wide${wide.tries}`}
                src={`${base}/map?try=${wide.tries}`}
                alt=""
                draggable={false}
                style={{ left: 0, top: 0, width: "100%", height: "100%" }}
                onLoad={() => setWide((w) => ({ ...w, state: "ok" }))}
                onError={() =>
                  setWide((w) => ({ state: (w.tries + 1) % TRIES === 0 ? "failed" : "loading", tries: w.tries + 1 }))
                }
              />
            )}
            {shown.map(({ col, row }) => (
              <img
                key={`${col},${row},${sharp[`${col},${row}`]?.tries ?? 0}`}
                src={
                  col === 0 && row === 0
                    ? `${base}/photo?of=address`
                    : `${base}/tile?col=${col}&row=${row}&try=${sharp[`${col},${row}`]?.tries ?? 0}`
                }
                alt=""
                onLoad={() =>
                  setSharp((all) => ({
                    ...all,
                    [`${col},${row}`]: { ok: true, tries: all[`${col},${row}`]?.tries ?? 0 },
                  }))
                }
                onError={() => missed(`${col},${row}`)}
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
              inView.map((h) => (
                <span
                  key={`${h.number}|${h.street}|${h.x}|${h.y}`}
                  className={h === closest ? "pin-house pin-house-on" : "pin-house"}
                  style={{ left: `${left(h.x)}%`, top: `${top(h.y)}%` }}
                >
                  {h.number}
                </span>
              ))}
            {!placed && !retry && <span className="pin-address" style={{ left: "50%", top: "50%" }} />}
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
      {wide.state === "loading" && <p className="muted small">Loading the rest of the map…</p>}
      {wide.state === "failed" && (
        <p className="small">
          The rest of the map didn&apos;t load.{" "}
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={() => {
              setSharp((all) => Object.fromEntries(Object.entries(all).filter(([, s]) => s.ok)));
              setWide((w) => ({ state: "loading", tries: w.tries }));
            }}
          >
            Load the map again
          </button>
        </p>
      )}
      {numbers.state === "loading" && <p className="muted small">Loading house numbers…</p>}
      {numbers.state === "ok" && houses.length === 0 && (
        <p className="muted small">No house numbers are listed around here.</p>
      )}
      {numbers.state === "failed" && (
        <p className="small">
          House numbers didn&apos;t load. {numbers.problem}{" "}
          <button type="button" className="btn btn-sm btn-quiet" onClick={() => setNumbersTry((n) => n + 1)}>
            Try the numbers again
          </button>
        </p>
      )}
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
