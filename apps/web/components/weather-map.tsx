"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as MapView } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

export type MapDot = { lat: number; lon: number; kind: "hail" | "wind" | "job"; size: number | null; label: string };

const STREET = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}";

/** Storm reports (and the company's jobs) on a map. Tap a dot to see what it is. */
export function WeatherMap({
  dots,
  center,
  radiusMiles,
}: {
  dots: MapDot[];
  center: { lat: number; lon: number } | null;
  radiusMiles: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapView | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const gl = await import("maplibre-gl");
        if (!live || !box.current) return;
        gl.setWorkerUrl(`/map-worker.js?v=${gl.getVersion()}`);
        const storms = dots.filter((d) => d.kind !== "job");
        const start = center ?? storms[0] ?? { lat: 38, lon: -96 };
        const zoom = center ? (radiusMiles <= 25 ? 9 : radiusMiles <= 50 ? 8 : 7) : storms.length ? 6 : 3.4;
        const m = new gl.Map({
          container: box.current,
          center: [start.lon, start.lat],
          zoom,
          maxZoom: 16,
          pitchWithRotate: false,
          attributionControl: { compact: true },
          style: {
            version: 8,
            sources: {
              street: {
                type: "raster",
                tiles: [STREET],
                tileSize: 256,
                maxzoom: 16,
                attribution: "Map: USGS · Storms: NOAA",
              },
              dots: {
                type: "geojson",
                data: {
                  type: "FeatureCollection",
                  features: dots.map((d) => ({
                    type: "Feature",
                    geometry: { type: "Point", coordinates: [d.lon, d.lat] },
                    properties: { kind: d.kind, size: d.size ?? 0, label: d.label },
                  })),
                },
              },
            },
            layers: [
              { id: "street", type: "raster", source: "street" },
              {
                id: "jobs",
                type: "circle",
                source: "dots",
                filter: ["==", ["get", "kind"], "job"],
                paint: {
                  "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 2, 10, 3.5, 14, 5],
                  "circle-color": "#2563eb",
                  "circle-opacity": 0.55,
                  "circle-stroke-color": "#ffffff",
                  "circle-stroke-width": 0.5,
                },
              },
              {
                id: "storms",
                type: "circle",
                source: "dots",
                filter: ["!=", ["get", "kind"], "job"],
                paint: {
                  "circle-radius": [
                    "case",
                    ["==", ["get", "kind"], "hail"],
                    ["interpolate", ["linear"], ["get", "size"], 0, 6, 1, 8, 1.75, 12, 2.75, 17, 4, 22],
                    7,
                  ],
                  "circle-color": [
                    "case",
                    ["==", ["get", "kind"], "wind"],
                    "#7c3aed",
                    [">=", ["get", "size"], 1.75],
                    "#dc2626",
                    [">=", ["get", "size"], 1],
                    "#f97316",
                    "#eab308",
                  ],
                  "circle-opacity": 0.85,
                  "circle-stroke-color": "#111827",
                  "circle-stroke-width": 1,
                },
              },
            ],
          },
        });
        m.addControl(new gl.NavigationControl({ showCompass: false }), "top-right");
        const pop = new gl.Popup({ closeButton: false, maxWidth: "260px" });
        for (const layer of ["storms", "jobs"]) {
          m.on("click", layer, (e) => {
            const f = e.features?.[0];
            if (!f) return;
            const el = document.createElement("div");
            el.className = "wx-pop";
            el.textContent = String(f.properties?.label ?? "");
            pop.setLngLat(e.lngLat).setDOMContent(el).addTo(m);
          });
          m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
          m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
        }
        map.current = m;
      } catch {
        if (live) setBroken(true);
      }
    })();
    return () => {
      live = false;
      map.current?.remove();
      map.current = null;
    };
  }, [dots, center, radiusMiles]);
  if (broken) {
    return (
      <p className="notice notice-warn">The map can&apos;t show on this device. Every report is in the list below.</p>
    );
  }
  return <div ref={box} className="wx-map" role="img" aria-label="Map of storm reports" />;
}
