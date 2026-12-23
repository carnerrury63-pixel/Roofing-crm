"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GeoJSONSource, Map as MapView, MapMouseEvent, RasterTileSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CanvassSession, DoorVisit, KnownJob, MapDoor, Territory } from "@reroof/db";
import {
  addressKey,
  DOOR_STATUS,
  insideRing,
  LEFT_INFO,
  type DoorOutcome,
  type DoorStatus,
  type LeftInfo,
} from "@reroof/workflow";
import { drawPin } from "@/lib/canvass-pins";
import { VisitQueue, type QueuedVisit } from "@/lib/canvass-queue";

type Home = { street: string; city: string; state: string; zip: string; lon: number; lat: number };
type Spot = Home & { key: string; status: DoorStatus; door: MapDoor | null; job: KnownJob | null; waiting: boolean };
type Layer = "satellite" | "street";
type Panel =
  | { step: "choose" }
  | { step: "saved"; outcome: DoorOutcome }
  | { step: "lead"; book: "inspection" | "estimate" | null }
  | { step: "confirm_dnk" }
  | { step: "clear_dnk" };
type Filter = "all" | "untouched" | "not_home" | "follow_up" | "interested";

// Start on the map itself right away, while the rest of the page wakes up.
if (typeof window !== "undefined") void import("maplibre-gl").catch(() => undefined);

const HOMES_ZOOM = 16;
/** Closer than this, every listed home shows; farther out, only doors that were visited. */
const HOMES_FROM = 15.5;
const FAST: [DoorOutcome, string][] = [
  ["not_home", "Not home"],
  ["not_interested", "Not interested"],
  ["interested", "Interested"],
  ["return_later", "Return later"],
];
const REST: DoorOutcome[] = ["renter_confirmed", "roof_recently_replaced", "customer_exists", "vacant", "inaccessible"];
const FILTERS: Record<Filter, string> = {
  all: "All doors",
  untouched: "Not visited",
  not_home: "Not home",
  follow_up: "Follow-ups",
  interested: "Interested",
};
const EMPTY = { type: "FeatureCollection" as const, features: [] };

const tileOf = (lon: number, lat: number) => {
  const n = 2 ** HOMES_ZOOM;
  const r = (lat * Math.PI) / 180;
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)] as const;
};
const close = (a: { lon: number; lat: number }, lat: number, lon: number) =>
  Math.abs(a.lat - lat) < 0.0012 && Math.abs(a.lon - lon) < 0.0015;
const day = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(
    new Date(iso.length === 10 ? `${iso}T12:00:00` : iso),
  );
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const newId = () => crypto.randomUUID();
async function call<T>(url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error("No signal. Try again when you have service.");
  }
  const got = (await res.json().catch(() => ({}))) as T & { error?: string; problems?: string[] };
  if (!res.ok) throw new Error(got.problems?.join(" ") ?? got.error ?? "That didn't work. Try again.");
  return got;
}
const say = (e: unknown) => (e instanceof Error ? e.message : "That didn't work. Try again.");

/** Ready-made squares, read by the phone itself. Quicker than going through our server, and costs us nothing. */
const STRAIGHT = {
  photo: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
  state: "https://tnmap.tn.gov/arcgis/rest/services/BASEMAPS/IMAGERY_WEB_MERCATOR/MapServer/tile/{z}/{y}/{x}",
  street: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
};
type Squares = keyof typeof STRAIGHT;
const throughUs = new Set<Squares>();
/** Whether reading these directly failed on this phone in the last day. */
function viaUs(l: Squares): boolean {
  try {
    return throughUs.has(l) || Date.now() - Number(localStorage.getItem(`canvass:via-us:${l}`) ?? 0) < 86_400_000;
  } catch {
    return throughUs.has(l);
  }
}
function goViaUs(l: Squares) {
  throughUs.add(l);
  try {
    localStorage.setItem(`canvass:via-us:${l}`, String(Date.now()));
  } catch {
    // Remembered until the page closes.
  }
}

/** Where this phone's map was last time. */
function lastView(tenantId: string): { lon: number; lat: number; zoom: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(`canvass:view:${tenantId}`) ?? "null") as {
      lon: number;
      lat: number;
      zoom: number;
    } | null;
    // A view of half the country is where a first visit gave up, not somewhere to go back to.
    return v && [v.lon, v.lat, v.zoom].every(Number.isFinite) && v.zoom >= 9 ? v : null;
  } catch {
    return null;
  }
}

/** Middle of a drawn area, for its name. */
const middle = (ring: Territory["ring"]): [number, number] => [
  ring.reduce((n, p) => n + p[0], 0) / ring.length,
  ring.reduce((n, p) => n + p[1], 0) / ring.length,
];

export function CanvassMap({
  me,
  today,
  start,
  go,
  firstSession,
  firstTerritories,
  people,
}: {
  me: { tenantId: string; userId: string; canManage: boolean; staff: boolean };
  today: string;
  /** Where the company last worked, or null for a new one. */
  start: { lon: number; lat: number } | null;
  /** A door to open, from the follow-up list. */
  go: { lon: number; lat: number; address: string } | null;
  firstSession: CanvassSession | null;
  firstTerritories: Territory[];
  people: { id: string; name: string }[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapView | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [ready, setReady] = useState(false);
  const [mapFailed, setMapFailed] = useState<string | null>(null);
  const [picturesDown, setPicturesDown] = useState(false);
  const homes = useRef(new Map<string, Home[]>());
  /** Squares in places with no public address list. */
  const unlisted = useRef(new Set<string>());
  const asked = useRef(new Map<string, "loading" | "ok" | "failed">());
  const doors = useRef(new Map<string, MapDoor>());
  const jobs = useRef(new Map<string, KnownJob>());
  const spots = useRef(new Map<string, Spot>());
  const [stamp, setStamp] = useState(0);
  const redraw = useCallback(() => setStamp((n) => n + 1), []);
  const [picked, setPicked] = useState<Spot | null>(null);
  const [fresh, setFresh] = useState<{ lon: number; lat: number } | null>(null);
  const [panel, setPanel] = useState<Panel>({ step: "choose" });
  const [history, setHistory] = useState<DoorVisit[] | null>(null);
  const [layer, setLayer] = useState<Layer>("satellite");
  const [filter, setFilter] = useState<Filter>("all");
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const [homesNote, setHomesNote] = useState<"" | "loading" | "far" | "none" | "failed">("far");
  const [session, setSession] = useState(firstSession);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [askStart, setAskStart] = useState(false);
  const [territories, setTerritories] = useState(firstTerritories);
  const [draw, setDraw] = useState<{ id?: string; name: string; ring: [number, number][]; people: string[] } | null>(
    null,
  );
  const [areasOpen, setAreasOpen] = useState(false);
  const [waitingOpen, setWaitingOpen] = useState(false);
  const [sendNote, setSendNote] = useState<string | null>(null);
  const here = useRef<{ latitude: number; longitude: number; accuracyM: number; at: number } | null>(null);
  const [locate, setLocate] = useState(false);

  const queue = useMemo(() => new VisitQueue(me.tenantId, me.userId, redraw), [me.tenantId, me.userId, redraw]);
  const [queued, setQueued] = useState<QueuedVisit[]>([]);
  useEffect(() => setQueued(queue.all()), [queue, stamp]);
  const refused = queued.filter((v) => v.refused);
  const waiting = queued.length - refused.length;

  // How long this opening took, shown to platform staff only.
  const [times, setTimes] = useState<Record<string, number>>({});
  const mark = useCallback((what: string) => {
    const at = performance.now() / 1000;
    setTimes((t) => (what in t ? t : { ...t, [what]: at }));
  }, []);
  useEffect(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav) setTimes((t) => ({ ...t, page: nav.responseEnd / 1000 }));
  }, []);

  // ----- Loading what's on screen -------------------------------------------------------------------------------
  const loadDoors = useCallback(async () => {
    const m = map.current;
    if (!m) return;
    const b = m.getBounds();
    const zips = new Set<string>();
    if (m.getZoom() >= HOMES_FROM)
      for (const list of homes.current.values())
        for (const h of list) if (h.zip && b.contains([h.lon, h.lat])) zips.add(h.zip);
    const q = new URLSearchParams({
      in: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((n) => n.toFixed(5)).join(","),
      zips: [...zips].slice(0, 12).join(","),
    });
    try {
      const res = await fetch(`/api/canvass/doors?${q}`, { cache: "no-store" });
      if (res.status === 401 || res.status === 404)
        return setNotice({ text: "Sign in again to see your doors.", bad: true });
      if (!res.ok) return;
      const body = (await res.json()) as { doors: MapDoor[]; more: boolean; jobs: KnownJob[] };
      for (const d of body.doors) doors.current.set(d.id, d);
      for (const j of body.jobs) jobs.current.set(`${j.key}|${j.zip}`, j);
      if (body.more) setNotice({ text: "Too many doors to show at once. Zoom in to see them all." });
      redraw();
    } catch {
      // No signal: what's already on the map stays.
    }
  }, [redraw]);

  const loadHomes = useCallback(async () => {
    const m = map.current;
    if (!m) return;
    if (m.getZoom() < HOMES_FROM) return setHomesNote("far");
    const b = m.getBounds();
    const [x0, y0] = tileOf(b.getWest(), b.getNorth());
    const [x1, y1] = tileOf(b.getEast(), b.getSouth());
    const want: [number, number][] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) want.push([x, y]);
    // A big desktop screen could ask for dozens of squares; the middle ones come first and the rest as you move.
    const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
    want.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    const now = want.slice(0, 16);
    const missing = now.filter(([x, y]) => !["loading", "ok"].includes(asked.current.get(`${x}/${y}`) ?? ""));
    if (missing.length) setHomesNote("loading");
    await Promise.all(
      missing.map(async ([x, y]) => {
        const k = `${x}/${y}`;
        asked.current.set(k, "loading");
        try {
          const res = await fetch(`/api/canvass/homes?x=${x}&y=${y}`);
          if (!res.ok) throw new Error();
          const body = (await res.json()) as { listed: boolean; homes: Home[] };
          homes.current.set(k, body.homes);
          mark("numbers");
          asked.current.set(k, "ok");
          if (!body.listed) unlisted.current.add(k);
          redraw();
        } catch {
          asked.current.set(k, "failed");
        }
      }),
    );
    const states = now.map(([x, y]) => asked.current.get(`${x}/${y}`));
    setHomesNote(
      states.includes("failed")
        ? "failed"
        : states.includes("loading")
          ? "loading"
          : now.every(([x, y]) => unlisted.current.has(`${x}/${y}`))
            ? "none"
            : "",
    );
    if (missing.length) void loadDoors();
  }, [loadDoors, redraw]);

  // ----- The map itself -----------------------------------------------------------------------------------------
  const onTap = useRef<(e: MapMouseEvent) => void>(() => undefined);
  useEffect(() => {
    let live = true;
    let made: MapView | null = null;
    void (async () => {
      try {
        const gl = await import("maplibre-gl");
        if (!live || !box.current) return;
        gl.setWorkerUrl(`/map-worker.js?v=${gl.getVersion()}`);
        const last = lastView(me.tenantId);
        const view = go
          ? { ...go, zoom: 18 }
          : last
            ? last
            : start
              ? { ...start, zoom: 17 }
              : { lon: -96, lat: 38, zoom: 3.4 };
        // Nowhere to go back to: find the person. If they say no, they can search.
        if (!go && !last && !start) setLocate(true);
        const ours = (l: Squares) => `${location.origin}/api/canvass/map/${l}/{z}/{x}/{y}`;
        const squares = (l: Squares, deepest: number, attribution: string) => ({
          type: "raster" as const,
          tiles: [viaUs(l) ? ours(l) : STRAIGHT[l]],
          tileSize: 256,
          maxzoom: deepest,
          attribution,
        });
        const m = new gl.Map({
          container: box.current,
          center: [view.lon, view.lat],
          zoom: view.zoom,
          maxZoom: 20,
          pitchWithRotate: false,
          attributionControl: { compact: true },
          style: {
            version: 8,
            sources: {
              photo: squares("photo", 16, "Photos: USGS, USDA"),
              // Only asked for over Tennessee, and only close enough to matter.
              state: {
                ...squares("state", 19, "TDOT Aerial Surveys"),
                minzoom: 13,
                bounds: [-90.32, 34.97, -81.64, 36.69] as [number, number, number, number],
              },
              street: squares("street", 16, "Map: USGS"),
            },
            layers: [
              { id: "back", type: "background", paint: { "background-color": "#1f2d45" } },
              { id: "photo", type: "raster", source: "photo" },
              { id: "state", type: "raster", source: "state", minzoom: 13 },
              { id: "street", type: "raster", source: "street", layout: { visibility: "none" } },
            ],
          },
        });
        made = m;
        map.current = m;
        m.addControl(new gl.NavigationControl({ visualizePitch: false }), "top-right");
        m.setMissingStyleImageResolver((id) => {
          if (m.hasImage(id)) return;
          const image = drawPin(id);
          if (image) m.addImage(id, image, { pixelRatio: 2 });
        });
        // As soon as the map can hold layers. "load" would wait for every picture first, and house numbers matter more.
        m.once("style.load", () => {
          mark("map");
          m.addSource("areas", { type: "geojson", data: EMPTY });
          m.addSource("draft", { type: "geojson", data: EMPTY });
          m.addSource("picked", { type: "geojson", data: EMPTY });
          m.addSource("me", { type: "geojson", data: EMPTY });
          m.addSource("doors", { type: "geojson", data: EMPTY, cluster: true, clusterMaxZoom: 13, clusterRadius: 44 });
          const isArea = ["==", ["geometry-type"], "Polygon"] as never;
          const isPoint = ["==", ["geometry-type"], "Point"] as never;
          m.addLayer({
            id: "area-fill",
            type: "fill",
            source: "areas",
            filter: isArea,
            paint: { "fill-color": "#38bdf8", "fill-opacity": ["case", ["get", "mine"], 0.16, 0.06] },
          });
          m.addLayer({
            id: "area-line",
            type: "line",
            source: "areas",
            filter: isArea,
            paint: {
              "line-color": "#38bdf8",
              "line-width": ["case", ["get", "mine"], 3.5, 2],
              "line-dasharray": [2, 1],
            },
          });
          m.addLayer({
            id: "area-name",
            type: "symbol",
            source: "areas",
            filter: isPoint,
            maxzoom: 17.5,
            layout: { "icon-image": ["concat", "area:", ["get", "name"]], "icon-size": 0.85 },
          });
          m.addLayer({
            id: "draft-fill",
            type: "fill",
            source: "draft",
            filter: isArea,
            paint: { "fill-color": "#facc15", "fill-opacity": 0.2 },
          });
          m.addLayer({
            id: "draft-line",
            type: "line",
            source: "draft",
            filter: ["!=", ["geometry-type"], "Point"] as never,
            paint: { "line-color": "#facc15", "line-width": 3 },
          });
          m.addLayer({
            id: "draft-dot",
            type: "circle",
            source: "draft",
            filter: isPoint,
            paint: {
              "circle-color": "#facc15",
              "circle-radius": 7,
              "circle-stroke-color": "#0b1426",
              "circle-stroke-width": 2,
            },
          });
          m.addLayer({
            id: "me-dot",
            type: "circle",
            source: "me",
            paint: {
              "circle-color": "#2563eb",
              "circle-radius": 8,
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 3,
            },
          });
          m.addLayer({
            id: "picked-ring",
            type: "circle",
            source: "picked",
            paint: {
              "circle-color": "#38bdf8",
              "circle-opacity": 0.35,
              "circle-radius": 30,
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 3,
            },
          });
          m.addLayer({ id: "door-pins", type: "symbol", source: "doors", layout: {
            "icon-image": ["case", ["has", "point_count"], ["concat", "many:", ["to-string", ["get", "point_count_abbreviated"]]], ["get", "icon"]],
            "icon-allow-overlap": true,
            "icon-size": ["interpolate", ["linear"], ["zoom"], 13, 0.7, 16, 0.62, 17.5, 0.85, 19, 1.15],
            "symbol-sort-key": ["coalesce", ["get", "rank"], 5],
          } }); // prettier-ignore
          setReady(true);
        });
        // A blank map says why. The state's sharper photos missing is fine: the others show under them.
        const missed = { photo: 0, street: 0 };
        m.on("error", (e) => {
          const from = (e as { sourceId?: string }).sourceId;
          if (from !== "photo" && from !== "street" && from !== "state") return;
          // An answer, even "no picture here", means the phone can reach them. No answer at all: go through our server.
          const answered = Number((e.error as { status?: number } | undefined)?.status) > 0;
          if (!viaUs(from) && !answered) {
            goViaUs(from);
            (m.getSource(from) as RasterTileSource).setTiles([ours(from)]);
            return;
          }
          if (from === "state") return;
          missed[from] += 1;
          if (missed[from] === 2) setPicturesDown(true);
        });
        // One that arrives means they're back.
        m.on("sourcedata", (e) => {
          const from = e.sourceId;
          if ((from !== "photo" && from !== "street" && from !== "state") || e.tile?.state !== "loaded") return;
          mark(from === "state" ? "sharp" : "photo");
          if (from !== "state") missed[from] = 0;
          setPicturesDown(false);
        });
        m.once("idle", () => mark("settled"));
        m.on("click", (e) => onTap.current(e));
        m.on("moveend", () => {
          const c = m.getCenter();
          try {
            localStorage.setItem(
              `canvass:view:${me.tenantId}`,
              JSON.stringify({ lon: c.lng, lat: c.lat, zoom: m.getZoom() }),
            );
          } catch {
            // Only a convenience.
          }
          clearTimeout(settle.current);
          settle.current = setTimeout(() => {
            void loadDoors();
            void loadHomes();
          }, 200);
          redraw();
        });
      } catch (e) {
        if (live) setMapFailed(e instanceof Error ? e.message.slice(0, 160) : "unknown");
      }
    })();
    return () => {
      live = false;
      clearTimeout(settle.current);
      made?.remove();
      map.current = null;
    };
    // The map is made once; everything it needs later comes through refs.
  }, []);

  useEffect(() => {
    if (!ready) return;
    void loadDoors();
    void loadHomes();
  }, [ready, loadDoors, loadHomes]);

  // ----- Pins ---------------------------------------------------------------------------------------------------
  const spotFor = useCallback((h: Home, door: MapDoor | null, unsent: Map<string, QueuedVisit[]>): Spot => {
    const key = addressKey(h.street);
    const job = jobs.current.get(`${key}|${h.zip}`) ?? null;
    const mine = unsent.get(key)?.filter((v) => close(h, v.door.latitude, v.door.longitude)) ?? [];
    const last = mine.at(-1);
    const settled = door?.status ?? job?.status ?? "untouched";
    const status = last && settled !== "do_not_knock" && !door?.hasJob ? last.outcome : settled;
    return { ...h, key, door, job, status, waiting: mine.length > 0 };
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const unsent = new Map<string, QueuedVisit[]>();
    for (const v of queue.all()) {
      if (v.refused) continue;
      const k = addressKey(v.door.address);
      unsent.set(k, [...(unsent.get(k) ?? []), v]);
    }
    const byKey = new Map<string, MapDoor[]>();
    for (const d of doors.current.values()) byKey.set(d.key, [...(byKey.get(d.key) ?? []), d]);
    const next = new Map<string, Spot>();
    const used = new Set<string>();
    const near = m.getZoom() >= HOMES_FROM;
    const b = m.getBounds();
    const put = (s: Spot) => next.set(`${s.key}@${s.lat.toFixed(4)},${s.lon.toFixed(4)}`, s);
    for (const list of homes.current.values())
      for (const h of list) {
        const door = byKey.get(addressKey(h.street))?.find((d) => close(h, d.latitude, d.longitude)) ?? null;
        const s = spotFor(h, door, unsent);
        if (door) used.add(door.id);
        if (s.status !== "untouched" || (near && b.contains([h.lon, h.lat]))) put(s);
        if (s.waiting) unsent.delete(s.key);
      }
    for (const d of doors.current.values())
      if (!used.has(d.id)) {
        const s = spotFor(
          { street: d.address, city: d.city, state: d.state, zip: d.zip, lon: d.longitude, lat: d.latitude },
          d,
          unsent,
        );
        if (s.waiting) unsent.delete(s.key);
        put(s);
      }
    // A door added by hand that hasn't been sent yet.
    for (const v of [...unsent.values()].flatMap((l) => l.slice(-1)))
      put(
        spotFor(
          {
            street: v.door.address,
            city: v.door.city,
            state: v.door.state,
            zip: v.door.zip,
            lon: v.door.longitude,
            lat: v.door.latitude,
          },
          null,
          new Map([[addressKey(v.door.address), [v]]]),
        ),
      );
    spots.current = next;
    const show = (s: Spot) =>
      filter === "all" || (filter === "follow_up" ? Boolean(s.door?.followUpOn) : s.status === filter);
    (m.getSource("doors") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: [...next.entries()]
        .filter(([, s]) => show(s))
        .map(([id, s]) => {
          const number = s.key.split(" ")[0] ?? "";
          const unit = /UNIT (\w+)$/.exec(s.key)?.[1];
          const text = unit ? `${number}-${unit}` : number;
          return {
            type: "Feature",
            geometry: { type: "Point", coordinates: [s.lon, s.lat] },
            properties: {
              id,
              icon: s.status === "untouched" ? `home:${text}` : `pin:${s.status}:${near ? text : ""}`,
              rank: s.status === "untouched" ? 1 : 9,
            },
          };
        }),
    });
    setPicked((p) => (p ? (next.get(`${p.key}@${p.lat.toFixed(4)},${p.lon.toFixed(4)}`) ?? p) : p));
  }, [stamp, ready, filter, queue, spotFor]);

  useEffect(() => {
    const at = picked ?? fresh;
    (map.current?.getSource("picked") as GeoJSONSource | undefined)?.setData(
      at ? { type: "Feature", geometry: { type: "Point", coordinates: [at.lon, at.lat] }, properties: {} } : EMPTY,
    );
  }, [picked, fresh, ready]);

  useEffect(() => {
    (map.current?.getSource("areas") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: territories
        .filter((t) => t.id !== draw?.id)
        .flatMap((t) => {
          const properties = { name: t.name, mine: t.people.some((p) => p.id === me.userId) };
          return [
            {
              type: "Feature" as const,
              geometry: { type: "Polygon" as const, coordinates: [[...t.ring, t.ring[0] as [number, number]]] },
              properties,
            },
            { type: "Feature" as const, geometry: { type: "Point" as const, coordinates: middle(t.ring) }, properties },
          ];
        }),
    });
  }, [territories, ready, draw?.id, me.userId]);

  useEffect(() => {
    const r = draw?.ring ?? [];
    (map.current?.getSource("draft") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: [
        ...(r.length > 2
          ? [
              {
                type: "Feature" as const,
                geometry: { type: "Polygon" as const, coordinates: [[...r, r[0] as [number, number]]] },
                properties: {},
              },
            ]
          : []),
        ...(r.length > 1
          ? [{ type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: r }, properties: {} }]
          : []),
        ...r.map((p) => ({
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: p },
          properties: {},
        })),
      ],
    });
  }, [draw, ready]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    for (const id of ["photo", "state"])
      m.setLayoutProperty(id, "visibility", layer === "satellite" ? "visible" : "none");
    m.setLayoutProperty("street", "visibility", layer === "street" ? "visible" : "none");
  }, [layer, ready]);

  // ----- Tapping ------------------------------------------------------------------------------------------------
  const open = useCallback((s: Spot) => {
    setPicked(s);
    setFresh(null);
    setPanel({ step: "choose" });
    setHistory(null);
    setNotice(null);
    // On a phone the panel covers the bottom of the map; keep the house in the part that still shows.
    const m = map.current;
    if (m && window.innerWidth < 800) {
      const tall = m.getContainer().clientHeight;
      const y = m.project([s.lon, s.lat]).y;
      if (y > tall * 0.36 || y < 130) m.easeTo({ center: [s.lon, s.lat], offset: [0, -tall * 0.24], duration: 250 });
    }
  }, []);
  onTap.current = (e) => {
    const m = map.current;
    if (!m) return;
    if (draw) return setDraw({ ...draw, ring: [...draw.ring, [e.lngLat.lng, e.lngLat.lat]] });
    // A thumb covers more than a pixel: take the nearest pin around the tap.
    const R = 14;
    const hits = m.queryRenderedFeatures([[e.point.x - R, e.point.y - R], [e.point.x + R, e.point.y + R]], { layers: ["door-pins"] }); // prettier-ignore
    const best = hits
      .map((f) => {
        const [lon = 0, lat = 0] = (f.geometry as { coordinates: number[] }).coordinates;
        const p = m.project([lon, lat]);
        return { f, d: Math.hypot(p.x - e.point.x, p.y - e.point.y), lon, lat };
      })
      .sort((a, b) => a.d - b.d)[0];
    if (best?.f.properties?.point_count)
      return void m.easeTo({ center: [best.lon, best.lat], zoom: m.getZoom() + 2.5 });
    const spot = best ? spots.current.get(String(best.f.properties?.id)) : undefined;
    if (spot) return open(spot);
    setPicked(null);
    // Nothing listed where they tapped: they can add the door themselves.
    setFresh(!picked && !fresh && m.getZoom() >= HOMES_FROM ? { lon: e.lngLat.lng, lat: e.lngLat.lat } : null);
  };

  const doorId = picked?.door?.id;
  useEffect(() => {
    if (!doorId) return;
    let live = true;
    fetch(`/api/canvass/door/${doorId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { visits: DoorVisit[] } | null) => live && b && setHistory(b.visits))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [doorId, stamp]);

  // The follow-up list opens a door directly.
  const opened = useRef(false);
  useEffect(() => {
    if (!go || opened.current) return;
    const k = addressKey(go.address);
    const s = [...spots.current.values()].find((x) => x.key === k && close(x, go.lat, go.lon) && x.door);
    if (s) {
      opened.current = true;
      open(s);
    }
  }, [go, stamp, open]);

  // ----- Sending ------------------------------------------------------------------------------------------------
  const send = useCallback(async () => {
    const problem = await queue.send();
    setSendNote(problem);
    if (problem === null) await loadDoors();
    return problem;
  }, [queue, loadDoors]);
  useEffect(() => {
    let pause = 15_000;
    let timer: ReturnType<typeof setTimeout>;
    const again = async () => {
      if (queue.all().some((v) => !v.refused)) pause = (await send()) === null ? 15_000 : Math.min(pause * 2, 120_000);
      timer = setTimeout(() => void again(), pause);
    };
    void again();
    const back = () => {
      clearTimeout(timer);
      pause = 15_000;
      void again();
    };
    window.addEventListener("online", back);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", back);
    };
  }, [queue, send]);

  const visitOf = (s: Home, outcome: DoorOutcome, more: Partial<QueuedVisit> = {}): QueuedVisit => {
    const p = here.current;
    return {
      id: newId(),
      door: { address: s.street, city: s.city, state: s.state, zip: s.zip, latitude: s.lat, longitude: s.lon },
      outcome,
      happenedAt: new Date().toISOString(),
      // Only while a session is running, and only a position from the last minute.
      ...(session && !session.paused && p && Date.now() - p.at < 60_000
        ? { position: { latitude: p.latitude, longitude: p.longitude, accuracyM: p.accuracyM } }
        : {}),
      ...more,
    };
  };
  const record = (outcome: DoorOutcome, more: Partial<QueuedVisit> = {}, after: Panel = { step: "saved", outcome }) => {
    if (!picked) return;
    queue.add(visitOf(picked, outcome, more));
    setPanel(after);
    void send();
  };
  const done = (text: string) => {
    setPicked(null);
    setNotice({ text });
  };
  useEffect(() => {
    if (!notice || notice.bad) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // ----- Session and location -----------------------------------------------------------------------------------
  const changeSession = async (action: string) => {
    setSessionBusy(true);
    try {
      const r = await call<{ session: CanvassSession | null }>("/api/canvass/session", { action });
      setSession(r.session);
      if (action === "start") setLocate(true);
      if (action === "end") {
        setLocate(false);
        here.current = null;
      }
    } catch (e) {
      setNotice({ text: say(e), bad: true });
    }
    setSessionBusy(false);
    setAskStart(false);
  };
  const running = session !== null && !session.paused;
  useEffect(() => {
    if (!(locate || running) || !navigator.geolocation) return;
    let first = locate;
    const watch = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        here.current = {
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracyM: coords.accuracy,
          at: timestamp,
        };
        (map.current?.getSource("me") as GeoJSONSource | undefined)?.setData({
          type: "Feature",
          geometry: { type: "Point", coordinates: [coords.longitude, coords.latitude] },
          properties: {},
        });
        if (first && map.current) {
          first = false;
          map.current.easeTo({
            center: [coords.longitude, coords.latitude],
            zoom: Math.max(17.5, map.current.getZoom()),
          });
        }
      },
      (e) => {
        setLocate(false);
        if (first)
          setNotice({
            text:
              e.code === 1
                ? "Location is off for this app. You can still record doors."
                : "Your location isn't available right now. You can still record doors.",
            bad: true,
          });
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
    return () => {
      navigator.geolocation.clearWatch(watch);
      (map.current?.getSource("me") as GeoJSONSource | undefined)?.setData(EMPTY);
    };
  }, [locate, running, ready]);

  // ----- Screen -------------------------------------------------------------------------------------------------
  const area = picked ? territories.find((t) => insideRing(t.ring, picked.lon, picked.lat)) : undefined;
  const othersArea = area && area.people.length > 0 && !area.people.some((p) => p.id === me.userId) ? area : undefined;
  const jobId = picked?.door?.jobId ?? picked?.job?.jobId;
  const taken = Boolean(picked?.door?.hasJob || picked?.job);

  return (
    <div className="cv-map">
      <div ref={box} className="cv-canvas" />
      {mapFailed !== null && (
        <p className="cv-toast cv-bad" role="alert">
          <span>
            The map couldn&apos;t start on this phone. Close the app, open it again, and check for a phone update.
            <small className="cv-why">Reason: {mapFailed}</small>
          </span>
        </p>
      )}
      {me.staff && times.page !== undefined && (
        <p className="cv-times">
          {(
            [
              ["page", "Page"],
              ["map", "Map"],
              ["photo", "Photo"],
              ["sharp", "Sharp"],
              ["numbers", "Numbers"],
              ["settled", "All done"],
            ] as const
          ).map(([k, label]) => (
            <span key={k}>
              {label} {times[k]?.toFixed(1) ?? "…"}
            </span>
          ))}
          {throughUs.size > 0 && <span>Via us: {[...throughUs].join(", ")}</span>}
        </p>
      )}
      {picturesDown && mapFailed === null && (
        <p className="cv-toast cv-bad" role="alert">
          The map pictures aren&apos;t loading right now. You can still save doors.
          <button type="button" aria-label="Close" onClick={() => setPicturesDown(false)}>
            ×
          </button>
        </p>
      )}

      <div className="cv-top">
        <FindAddress onFound={(p) => map.current?.easeTo({ center: [p.lon, p.lat], zoom: 18 })} />
        <div className="cv-row">
          <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            {Object.entries(FILTERS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => setLayer(layer === "satellite" ? "street" : "satellite")}>
            {layer === "satellite" ? "Street map" : "Satellite"}
          </button>
          <button
            type="button"
            onClick={() => {
              setAreasOpen(!areasOpen);
              setPicked(null);
              setFresh(null);
            }}
            aria-expanded={areasOpen}
          >
            Territories
          </button>
        </div>
        {queued.length > 0 && (
          <button
            type="button"
            className={refused.length ? "cv-wait cv-wait-bad" : "cv-wait"}
            onClick={() => setWaitingOpen(!waitingOpen)}
          >
            {refused.length
              ? `${refused.length} door${refused.length === 1 ? "" : "s"} need a look`
              : `${waiting} waiting to send`}
          </button>
        )}
        {homesNote !== "" && !picked && !draw && (
          <p className="cv-hint">
            {homesNote === "far" && "Find an address or tap ◎ to see house numbers."}
            {homesNote === "loading" && "Loading house numbers…"}
            {homesNote === "none" && "No public address list for this area yet. Tap a house to add it."}
            {homesNote === "failed" && (
              <>
                Some house numbers didn&apos;t load.{" "}
                <button type="button" className="link-btn" onClick={() => void loadHomes()}>
                  Try again
                </button>
              </>
            )}
          </p>
        )}
      </div>

      <button
        type="button"
        className="cv-locate"
        aria-label="Show where I am"
        onClick={() => {
          setLocate(false);
          setTimeout(() => setLocate(true));
        }}
      >
        ◎
      </button>

      {!picked && !fresh && !draw && !areasOpen && !waitingOpen && !askStart && (
        <div className="cv-session">
          {session === null ? (
            <button
              type="button"
              className="cv-go"
              onClick={() => {
                setNotice(null);
                setAskStart(true);
              }}
            >
              Start canvassing
            </button>
          ) : (
            <>
              <span className="cv-clock">
                <Clock session={session} />
              </span>
              <button
                type="button"
                disabled={sessionBusy}
                onClick={() => void changeSession(session.paused ? "resume" : "pause")}
              >
                {session.paused ? "Resume" : "Pause"}
              </button>
              <button type="button" disabled={sessionBusy} onClick={() => void changeSession("end")}>
                End
              </button>
            </>
          )}
        </div>
      )}

      {notice && (
        <p className={notice.bad ? "cv-toast cv-bad" : "cv-toast"} role="status">
          {notice.text}
          <button type="button" aria-label="Close" onClick={() => setNotice(null)}>
            ×
          </button>
        </p>
      )}

      {askStart && (
        <Sheet title="Start canvassing" onClose={() => setAskStart(false)}>
          <p>
            While you&apos;re canvassing, your location is saved with each door you record, and your managers can see
            it. You aren&apos;t followed between doors, and nothing is saved when you pause or end. Locations are erased
            after 90 days.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={sessionBusy}
            onClick={() => void changeSession("start")}
          >
            Start
          </button>
        </Sheet>
      )}

      {waitingOpen && queued.length > 0 && (
        <Sheet title="Doors on this phone" onClose={() => setWaitingOpen(false)}>
          {sendNote && <p className="muted">{sendNote}</p>}
          {!queue.stored && (
            <p className="cv-problem">
              This phone won&apos;t let the app save. Keep this page open until these are sent.
            </p>
          )}
          <ul className="cv-list">
            {queued.map((v) => (
              <li key={v.id}>
                <span>
                  <strong>{v.door.address}</strong> {DOOR_STATUS[v.outcome].label}
                  {v.refused && <small className="cv-problem">{v.refused}</small>}
                </span>
                {v.refused && (
                  <button type="button" className="btn btn-sm btn-quiet" onClick={() => queue.drop(v.id)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          {waiting > 0 && (
            <button type="button" className="btn btn-primary" onClick={() => void send()}>
              Send now
            </button>
          )}
        </Sheet>
      )}

      {areasOpen && !draw && (
        <Sheet title="Territories" onClose={() => setAreasOpen(false)}>
          {territories.length === 0 && <p className="muted">No territories yet.</p>}
          <ul className="cv-list">
            {territories.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="cv-line"
                  onClick={() => {
                    setAreasOpen(false);
                    map.current?.easeTo({ center: middle(t.ring), zoom: 15.5 });
                  }}
                >
                  <strong>{t.name}</strong>
                  <small>
                    {t.people.map((p) => p.name).join(", ") || "Nobody assigned"}
                    {t.knownDoors !== null && ` · ${t.knownDoors.toLocaleString()} homes`}
                  </small>
                </button>
                {me.canManage && (
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => setDraw({ id: t.id, name: t.name, ring: t.ring, people: t.people.map((p) => p.id) })}
                  >
                    Change
                  </button>
                )}
              </li>
            ))}
          </ul>
          {me.canManage && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setDraw({ name: "", ring: [], people: [] })}
            >
              Draw a territory
            </button>
          )}
        </Sheet>
      )}

      {draw && (
        <TerritoryForm
          draft={draw}
          people={people}
          onChange={setDraw}
          onClose={() => setDraw(null)}
          onSaved={(list, message) => {
            setTerritories(list);
            setDraw(null);
            setAreasOpen(false);
            setNotice(message);
          }}
        />
      )}

      {fresh && (
        <Sheet title="Add a door here" onClose={() => setFresh(null)}>
          <AddDoor
            onAdd={(street) => {
              const nearby = [...spots.current.values()]
                .filter((s) => s.zip)
                .sort(
                  (a, b) =>
                    Math.hypot(a.lon - fresh.lon, a.lat - fresh.lat) - Math.hypot(b.lon - fresh.lon, b.lat - fresh.lat),
                )[0];
              const guess = nearby && close(nearby, fresh.lat, fresh.lon) ? nearby : undefined;
              open({
                street,
                city: guess?.city ?? "",
                state: guess?.state ?? "",
                zip: guess?.zip ?? "",
                ...fresh,
                key: addressKey(street),
                status: "untouched",
                door: null,
                job: null,
                waiting: false,
              });
            }}
          />
        </Sheet>
      )}

      {picked && (
        <Sheet
          title={picked.street}
          note={[picked.city, picked.zip].filter(Boolean).join(" ")}
          onClose={() => setPicked(null)}
        >
          <p className="cv-status">
            <span
              className="cv-chip"
              style={{ background: DOOR_STATUS[picked.status].color, color: DOOR_STATUS[picked.status].ink }}
            >
              {DOOR_STATUS[picked.status].label}
            </span>
            {picked.waiting ? (
              <span className="muted">waiting to send</span>
            ) : (
              picked.door && (
                <span className="muted">
                  {picked.door.lastBy}, {day(picked.door.lastAt)}
                </span>
              )
            )}
            {picked.door?.followUpOn && <span className="muted">Go back {day(picked.door.followUpOn)}</span>}
            <a
              className="cv-dir"
              href={`https://www.google.com/maps/dir/?api=1&destination=${picked.lat},${picked.lon}`}
              target="_blank"
              rel="noreferrer"
            >
              Directions
            </a>
          </p>
          {othersArea && (
            <p className="cv-problem">
              This is in {othersArea.name}, assigned to {othersArea.people.map((p) => p.name).join(", ")}.
            </p>
          )}

          {picked.status === "do_not_knock" ? (
            panel.step === "clear_dnk" && picked.door ? (
              <ClearDnk
                doorId={picked.door.id}
                onDone={() => {
                  void loadDoors();
                  done("Cleared. This door can be knocked again.");
                }}
              />
            ) : (
              <>
                <p className="cv-stop">Do not knock on this door.</p>
                {me.canManage && picked.door && (
                  <button type="button" className="btn btn-quiet" onClick={() => setPanel({ step: "clear_dnk" })}>
                    Clear it…
                  </button>
                )}
              </>
            )
          ) : panel.step === "lead" ? (
            <LeadForm
              key={`${picked.key}${panel.book}`}
              spot={picked}
              book={panel.book}
              today={today}
              onBack={() => setPanel({ step: "choose" })}
              submit={async (fields) => {
                // Anything already recorded here goes first, so it isn't counted as a second knock.
                await queue.send();
                const v = visitOf(picked, "interested");
                const r = await call<{ jobId: string }>("/api/canvass/lead", {
                  visit: {
                    id: fields.id,
                    door: v.door,
                    note: fields.note,
                    happenedAt: v.happenedAt,
                    position: v.position ?? null,
                  },
                  ...fields,
                });
                void loadDoors();
                return r.jobId;
              }}
            />
          ) : panel.step === "confirm_dnk" ? (
            <>
              <p>Nobody from your company will be sent here again unless a manager clears it.</p>
              <div className="cv-two">
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    record("do_not_knock");
                    done("Marked do not knock.");
                  }}
                >
                  Do not knock
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setPanel({ step: "choose" })}>
                  Go back
                </button>
              </div>
            </>
          ) : panel.step === "saved" ? (
            <Saved
              key={panel.outcome}
              outcome={panel.outcome}
              today={today}
              onMore={(more) => {
                record(panel.outcome, more);
                done("Saved.");
              }}
              onLead={() => setPanel({ step: "lead", book: null })}
              onDone={() => done("Saved.")}
            />
          ) : (
            <>
              {taken && (
                <p className="cv-taken">
                  {jobId ? (
                    <a href={`/jobs/${jobId}`}>Open the job</a>
                  ) : (
                    "This house is already in RooferPrime with someone else on your team."
                  )}
                </p>
              )}
              <div className="cv-grid">
                {FAST.map(([o, label]) => (
                  <button
                    key={o}
                    type="button"
                    className="cv-out"
                    style={{ "--c": DOOR_STATUS[o].color } as React.CSSProperties}
                    onClick={() => record(o, o === "return_later" ? { followUpOn: addDays(today, 1) } : {})}
                  >
                    <b aria-hidden="true" style={{ background: DOOR_STATUS[o].color, color: DOOR_STATUS[o].ink }}>
                      {DOOR_STATUS[o].mark}
                    </b>
                    {label}
                  </button>
                ))}
                {!taken &&
                  (["inspection", "estimate"] as const).map((k) => {
                    const s = DOOR_STATUS[k === "inspection" ? "inspection_scheduled" : "appointment_set"];
                    return (
                      <button
                        key={k}
                        type="button"
                        className="cv-out"
                        onClick={() => setPanel({ step: "lead", book: k })}
                      >
                        <b aria-hidden="true" style={{ background: s.color, color: s.ink }}>
                          {s.mark}
                        </b>
                        {k === "inspection" ? "Inspection" : "Appointment"}
                      </button>
                    );
                  })}
                <button type="button" className="cv-out" onClick={() => setPanel({ step: "confirm_dnk" })}>
                  <b aria-hidden="true" style={{ background: "#000", color: "#fff" }}>
                    ⊘
                  </b>
                  Do not knock
                </button>
                <label className="cv-out cv-other">
                  <b aria-hidden="true">…</b>
                  <span>Other</span>
                  <select aria-label="Other outcome" value="" onChange={(e) => record(e.target.value as DoorOutcome)}>
                    <option value="" disabled>
                      Other
                    </option>
                    {REST.map((o) => (
                      <option key={o} value={o}>
                        {DOOR_STATUS[o].label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {history && history.length > 0 && (
                <details className="cv-history">
                  <summary>
                    {history.length} visit{history.length === 1 ? "" : "s"}
                  </summary>
                  <ul>
                    {history.map((v) => (
                      <li key={v.id}>
                        <strong>{DOOR_STATUS[v.outcome].label}</strong> {v.who}, {day(v.at)}
                        {v.leftInfo && v.leftInfo !== "nothing" && <small>{LEFT_INFO[v.leftInfo]}</small>}
                        {v.note && <small>{v.note}</small>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}

function Clock({ session }: { session: CanvassSession }) {
  const [now, setNow] = useState(0);
  const began = useRef(0);
  useEffect(() => {
    began.current = Date.now();
    setNow(0);
    if (session.paused) return;
    const t = setInterval(() => setNow(Date.now() - began.current), 10_000);
    return () => clearInterval(t);
  }, [session]);
  const m = Math.floor((session.seconds + now / 1000) / 60);
  return (
    <>
      {session.paused ? "Paused" : "Canvassing"} {Math.floor(m / 60)}h {String(m % 60).padStart(2, "0")}m
    </>
  );
}

function Sheet({
  title,
  note,
  onClose,
  children,
}: {
  title: string;
  note?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="cv-sheet" aria-label={title}>
      <header>
        <h2>
          {title}
          {note && <small>{note}</small>}
        </h2>
        <button type="button" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      {children}
    </section>
  );
}

function FindAddress({ onFound }: { onFound: (p: { lon: number; lat: number }) => void }) {
  const [state, setState] = useState<{ busy: boolean; problem: string | null }>({ busy: false, problem: null });
  return (
    <form
      className="cv-find"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const box = e.currentTarget.elements.namedItem("q") as HTMLInputElement;
        box.blur();
        setState({ busy: true, problem: null });
        call<{ lon: number; lat: number }>("/api/canvass/find", box.value)
          .then((p) => {
            onFound(p);
            setState({ busy: false, problem: null });
          })
          .catch((x: unknown) => setState({ busy: false, problem: say(x) }));
      }}
    >
      <input
        name="q"
        type="search"
        enterKeyHint="search"
        placeholder={state.busy ? "Looking…" : "Find an address"}
        aria-label="Find an address"
        maxLength={200}
        disabled={state.busy}
      />
      {state.problem && <p className="cv-hint">{state.problem}</p>}
    </form>
  );
}

function AddDoor({ onAdd }: { onAdd: (street: string) => void }) {
  const [problem, setProblem] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const street = (e.currentTarget.elements.namedItem("street") as HTMLInputElement).value.trim();
        if (/^\d+\S*\s+\S/.test(street)) onAdd(street);
        else setProblem(true);
      }}
    >
      <label>
        House number and street
        <input name="street" autoComplete="off" maxLength={160} placeholder="104 Oak Ridge Dr" />
      </label>
      {problem && <p className="cv-problem">Type the house number and the street.</p>}
      <button className="btn btn-primary" type="submit">
        Add this door
      </button>
    </form>
  );
}

/** After an outcome is saved: the one question worth asking, and an optional note. */
function Saved({
  outcome,
  today,
  onMore,
  onLead,
  onDone,
}: {
  outcome: DoorOutcome;
  today: string;
  onMore: (more: { leftInfo?: LeftInfo; note?: string; followUpOn?: string }) => void;
  onLead: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [on, setOn] = useState(addDays(today, 1));
  const keep = note.trim() ? { note: note.trim() } : {};
  const later = outcome === "return_later";
  return (
    <>
      <p className="cv-ok">Saved: {DOOR_STATUS[outcome].label}</p>
      {outcome === "not_home" && (
        <>
          <p>Did you leave anything?</p>
          <div className="cv-grid cv-left">
            {(Object.keys(LEFT_INFO) as LeftInfo[]).map((k) => (
              <button key={k} type="button" className="btn btn-quiet" onClick={() => onMore({ leftInfo: k, ...keep })}>
                {LEFT_INFO[k]}
              </button>
            ))}
          </div>
        </>
      )}
      {outcome === "interested" && (
        <button type="button" className="btn btn-primary" onClick={onLead}>
          Add their name and number
        </button>
      )}
      {later && (
        <label>
          Go back on
          <input type="date" min={today} value={on} onChange={(e) => setOn(e.target.value)} />
        </label>
      )}
      <label>
        Note <span className="hint">optional</span>
        <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button
        type="button"
        className="btn btn-quiet"
        onClick={() =>
          (later && on !== addDays(today, 1)) || note.trim()
            ? onMore({ ...keep, ...(later && on ? { followUpOn: on } : {}) })
            : onDone()
        }
      >
        Done
      </button>
    </>
  );
}

type LeadFields = {
  id: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  state: string;
  zip: string;
  track: string;
  note: string;
  book: { kind: string; date: string; start: string; minutes: number; allowOverlap: boolean } | null;
};

function LeadForm({
  spot,
  book,
  today,
  onBack,
  submit,
}: {
  spot: Spot;
  book: "inspection" | "estimate" | null;
  today: string;
  onBack: () => void;
  submit: (f: LeadFields) => Promise<string>;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  // The same id every try, so a dropped connection can't make two leads.
  const id = useRef(newId());
  if (jobId)
    return (
      <>
        <p className="cv-ok">{book ? "Lead saved and the visit is on your calendar." : "Lead saved."}</p>
        <a className="btn btn-primary" href={`/jobs/${jobId}`}>
          Open the job
        </a>
      </>
    );
  return (
    <form
      className="cv-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const t = (k: string) => String(f.get(k) ?? "");
        setBusy(true);
        setProblem(null);
        submit({
          id: id.current,
          name: t("name"),
          phone: t("phone"),
          email: t("email"),
          city: t("city"),
          state: t("state"),
          zip: t("zip"),
          track: t("track"),
          note: t("note"),
          book: book && {
            kind: book,
            date: t("date"),
            start: t("start"),
            minutes: Number(t("minutes")),
            allowOverlap: f.get("overlap") === "on",
          },
        })
          .then(setJobId)
          .catch((x: unknown) => setProblem(say(x)))
          .finally(() => setBusy(false));
      }}
    >
      <label className="wide">
        Homeowner&apos;s name
        <input name="name" required maxLength={120} autoComplete="off" />
      </label>
      <label>
        Mobile phone <span className="hint">optional</span>
        <input name="phone" type="tel" maxLength={30} autoComplete="off" />
      </label>
      <label>
        Email <span className="hint">optional</span>
        <input name="email" type="email" maxLength={320} autoComplete="off" />
      </label>
      {book && (
        <>
          <label>
            Day
            <input name="date" type="date" required min={today} defaultValue={today} />
          </label>
          <label>
            Time
            <input name="start" type="time" required step={900} />
          </label>
          <label>
            Length
            <select name="minutes" defaultValue="60">
              <option value="30">30 minutes</option>
              <option value="45">45 minutes</option>
              <option value="60">1 hour</option>
              <option value="90">1½ hours</option>
              <option value="120">2 hours</option>
            </select>
          </label>
        </>
      )}
      <label>
        Job type
        <select name="track" defaultValue="retail">
          <option value="retail">Retail</option>
          <option value="insurance">Insurance</option>
        </select>
      </label>
      {/* Known addresses come filled in; only a door added by hand needs these. */}
      <div className={spot.city && spot.state && spot.zip ? "cv-hide" : "cv-place"}>
        <label>
          City
          <input name="city" maxLength={80} defaultValue={spot.city} />
        </label>
        <label>
          State
          <input name="state" maxLength={2} defaultValue={spot.state} />
        </label>
        <label>
          ZIP
          <input name="zip" inputMode="numeric" maxLength={5} defaultValue={spot.zip} />
        </label>
      </div>
      <label className="wide">
        Note <span className="hint">optional</span>
        <input name="note" maxLength={1000} />
      </label>
      {problem && (
        <p className="cv-problem wide" role="alert">
          {problem}
        </p>
      )}
      {problem?.includes("Book anyway") && (
        <label className="cv-check wide">
          <input type="checkbox" name="overlap" /> Book anyway
        </label>
      )}
      <div className="cv-two wide">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Saving…" : book === "inspection" ? "Book inspection" : book ? "Book appointment" : "Save lead"}
        </button>
        <button className="btn btn-quiet" type="button" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}

function ClearDnk({ doorId, onDone }: { doorId: string; onDone: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const reason = (e.currentTarget.elements.namedItem("reason") as HTMLInputElement).value;
        call("/api/canvass/clear", { door: doorId, reason })
          .then(onDone)
          .catch((x: unknown) => setProblem(say(x)));
      }}
    >
      <label>
        Why is it OK to knock here again?
        <input name="reason" required minLength={5} maxLength={300} />
      </label>
      {problem && <p className="cv-problem">{problem}</p>}
      <button className="btn btn-primary" type="submit">
        Clear do not knock
      </button>
    </form>
  );
}

function TerritoryForm({
  draft,
  people,
  onChange,
  onClose,
  onSaved,
}: {
  draft: { id?: string; name: string; ring: [number, number][]; people: string[] };
  people: { id: string; name: string }[];
  onChange: (d: { id?: string; name: string; ring: [number, number][]; people: string[] }) => void;
  onClose: () => void;
  onSaved: (list: Territory[], message: { text: string; bad?: boolean }) => void;
}) {
  const [step, setStep] = useState<"corners" | "details">(draft.ring.length ? "details" : "corners");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const post = (body: unknown, message: (r: { overlaps?: string[] }) => { text: string; bad?: boolean }) => {
    setBusy(true);
    setProblem(null);
    call<{ territories: Territory[]; overlaps?: string[] }>("/api/canvass/territories", body)
      .then((r) => onSaved(r.territories, message(r)))
      .catch((x: unknown) => setProblem(say(x)))
      .finally(() => setBusy(false));
  };
  if (step === "corners")
    return (
      <Sheet title="Draw a territory" onClose={onClose}>
        <p>Tap the map at each corner, in order around the edge.</p>
        <div className="cv-two">
          <button
            type="button"
            className="btn btn-primary"
            disabled={draft.ring.length < 3}
            onClick={() => setStep("details")}
          >
            {draft.ring.length < 3
              ? `${3 - draft.ring.length} more corner${draft.ring.length === 2 ? "" : "s"}`
              : "Next"}
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            disabled={!draft.ring.length}
            onClick={() => onChange({ ...draft, ring: draft.ring.slice(0, -1) })}
          >
            Undo corner
          </button>
        </div>
      </Sheet>
    );
  return (
    <Sheet title={draft.id ? "Change territory" : "New territory"} onClose={onClose}>
      <label>
        Name
        <input value={draft.name} maxLength={80} onChange={(e) => onChange({ ...draft, name: e.target.value })} />
      </label>
      <fieldset className="cv-people">
        <legend>Who works it</legend>
        {people.map((p) => (
          <label key={p.id} className="cv-check">
            <input
              type="checkbox"
              checked={draft.people.includes(p.id)}
              onChange={(e) =>
                onChange({
                  ...draft,
                  people: e.target.checked ? [...draft.people, p.id] : draft.people.filter((x) => x !== p.id),
                })
              }
            />
            {p.name}
          </label>
        ))}
      </fieldset>
      {problem && (
        <p className="cv-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="cv-two">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            post({ action: "save", ...draft }, (r) =>
              r.overlaps?.length
                ? { text: `Saved. It overlaps ${r.overlaps.join(", ")}.`, bad: true }
                : { text: "Territory saved." },
            )
          }
        >
          {busy ? "Saving…" : "Save territory"}
        </button>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => {
            onChange({ ...draft, ring: [] });
            setStep("corners");
          }}
        >
          Draw it again
        </button>
        {draft.id && (
          <button
            type="button"
            className="btn btn-quiet"
            disabled={busy}
            onClick={() =>
              post({ action: "remove", id: draft.id }, () => ({ text: "Territory removed. Its visits are kept." }))
            }
          >
            Remove
          </button>
        )}
      </div>
    </Sheet>
  );
}
