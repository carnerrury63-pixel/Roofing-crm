import { copyFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// The PrimeCanvas map draws in a background worker, which has to come from this site.
copyFileSync(
  path.join(import.meta.dirname, "../../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"),
  path.join(import.meta.dirname, "public/map-worker.js"),
);

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=()" },
  {
    key: "Content-Security-Policy",
    value:
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  },
];

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["pg", "copc", "laz-perf"],
  // The laser-scan reader loads this file while running, so it has to be shipped with the server.
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  outputFileTracingIncludes: {
    "/api/jobs/[id]/roof-scan/[scanId]/report": [
      "../../node_modules/@fontsource/inter/files/inter-latin-{400,600}-normal.woff",
      "../../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-{500,600}-normal.woff",
    ],
    "/api/jobs/[id]/photo-report": ["../../node_modules/@fontsource/inter/files/inter-latin-{400,600}-normal.woff"],
    "/r/[token]/pdf": ["../../node_modules/@fontsource/inter/files/inter-latin-{400,600}-normal.woff"],
    "/api/jobs/[id]/roof-scan": ["../../node_modules/laz-perf/lib/node/*"],
    "/api/jobs/[id]/roof-scan/[scanId]/pin": ["../../node_modules/laz-perf/lib/node/*"],
  },
  async headers() {
    return [
      // Kept files set their own, stricter policy (and none on PDFs, whose viewer needs to be left alone).
      { source: "/((?!api/files/).*)", headers: securityHeaders },
      // The PrimeCanvas map page also reads USGS and Tennessee map squares directly.
      {
        source: "/canvass",
        headers: securityHeaders.map((h) =>
          h.key === "Content-Security-Policy"
            ? { ...h, value: `${h.value}; connect-src 'self' https://basemap.nationalmap.gov https://tnmap.tn.gov` }
            : h,
        ),
      },
      // The Weather map reads USGS map squares directly too.
      {
        source: "/weather",
        headers: securityHeaders.map((h) =>
          h.key === "Content-Security-Policy"
            ? { ...h, value: `${h.value}; connect-src 'self' https://basemap.nationalmap.gov` }
            : h,
        ),
      },
      // Asked for by version, so a phone can keep it.
      { source: "/map-worker.js", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/api/files/:path*", headers: securityHeaders.filter((h) => h.key !== "Content-Security-Policy") },
    ];
  },
};

export default config;
