import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import {
  clip,
  degrees,
  endPath,
  LineCapStyle,
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from "pdf-lib";
import type { FoundBuilding, RoofFacet, RoofResult, ScanReport, XY } from "@reroof/roof";
import { roofIn3d } from "./roof-3d";
import { EDGE_STYLE, feetInches, fitRoof, pathOf, wholeNumber } from "./roof-drawing";

const [W, H, M] = [612, 792, 44];
const WASTE = [0, 5, 10, 12, 15, 20, 25];

// ---------- Color ----------

type Mix = [number, number, number];
const WHITE: Mix = [1, 1, 1];
const NIGHT: Mix = [0.027, 0.04, 0.07];
const ink = ([r, g, b]: Mix): RGB => rgb(r, g, b);
const blend = (a: Mix, b: Mix, t: number): Mix => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const parse = (hex: string): Mix =>
  /^#[0-9a-f]{6}$/i.test(hex)
    ? [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255]
    : [0.145, 0.388, 0.922];
/** Brightness as the eye weighs it, 0 to 1. */
const bright = (c: Mix) => {
  const f = (v: number) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};

/** Moves a color lighter or darker without washing it out: red stays red instead of turning pink. */
function lighter([r, g, b]: Mix, by: number): Mix {
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (hi + lo) / 2;
  const to = Math.max(0, Math.min(1, l + by));
  // The spread between channels scales with the room available at each lightness.
  const k = hi === lo ? 1 : (1 - Math.abs(2 * to - 1)) / (1 - Math.abs(2 * l - 1) || 1);
  const move = (v: number) => Math.max(0, Math.min(1, to + (v - l) * k));
  return [move(r), move(g), move(b)];
}

/** Everything the report draws with, made from the company's one color so any brand reads well. */
function paletteFor(hex: string) {
  const brand = parse(hex);
  let onDark = brand;
  for (let i = 0; i < 40 && bright(onDark) < 0.22; i++) onDark = lighter(onDark, 0.02);
  let onLight = brand;
  for (let i = 0; i < 40 && bright(onLight) > 0.17; i++) onLight = lighter(onLight, -0.02);
  return {
    onDark,
    onLight,
    night: blend(NIGHT, brand, 0.1),
    nightUp: blend(NIGHT, brand, 0.24),
    text: [0.07, 0.09, 0.13] as Mix,
    soft: [0.36, 0.4, 0.46] as Mix,
    line: [0.87, 0.89, 0.92] as Mix,
    wash: blend(WHITE, onLight, 0.06),
    warn: [0.67, 0.31, 0.02] as Mix,
  };
}

// ---------- Fonts ----------

const fontFile = (family: string, weight: number) =>
  // Next runs from apps/web; the packages sit at the top of the repository.
  [path.join(process.cwd(), "../.."), process.cwd()].map((root) =>
    path.join(root, `node_modules/@fontsource/${family}/files/${family}-latin-${weight}-normal.woff`),
  );
const loaded = new Map<string, Promise<Uint8Array>>();
function fontBytes(family: string, weight: number): Promise<Uint8Array> {
  const key = `${family}-${weight}`;
  const had = loaded.get(key);
  if (had) return had;
  const [first = "", second = ""] = fontFile(family, weight);
  const read = readFile(first).catch(() => readFile(second));
  loaded.set(key, read);
  read.catch(() => loaded.delete(key));
  return read;
}

export type RoofReportInput = {
  company: { name: string; color: string; logo: Uint8Array | null; logoType: string | null; lines: string[] };
  address: string;
  reportId: string;
  measuredOn: string;
  report: ScanReport;
  building: FoundBuilding;
  photo: Uint8Array | null;
};

type TextStyle = {
  size?: number;
  font?: PDFFont;
  color?: Mix;
  align?: "left" | "right" | "center";
  opacity?: number;
};

/** The roof report, in the contractor's own name and color. Every page says it still needs checking. */
export async function roofReportPdf(input: RoofReportInput): Promise<Uint8Array> {
  const { report, building, company } = input;
  const { roof } = building;
  const L = roof.lengthsFt;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`Roof report, ${input.address}`);
  doc.setAuthor(company.name);
  const [body, strong, figure, title] = (await Promise.all(
    (
      [
        ["inter", 400],
        ["inter", 600],
        ["barlow-condensed", 500],
        ["barlow-condensed", 600],
      ] as const
    ).map(async ([f, w]) => doc.embedFont(await fontBytes(f, w), { subset: true })),
  )) as [PDFFont, PDFFont, PDFFont, PDFFont];
  const C = paletteFor(company.color);

  let logo: PDFImage | null = null;
  try {
    if (company.logo && company.logoType === "image/png") logo = await doc.embedPng(company.logo);
    if (company.logo && company.logoType === "image/jpeg") logo = await doc.embedJpg(company.logo);
  } catch {
    // An unreadable logo falls back to the company name.
  }
  let photo: PDFImage | null = null;
  try {
    if (input.photo) photo = await doc.embedJpg(input.photo);
  } catch {
    // No photo is fine; the numbers don't come from it.
  }

  const known = new Map<PDFFont, Set<number>>();
  /** Swaps letters a font doesn't have, so an unusual name never breaks the file. */
  const safe = (text: string, font: PDFFont) => {
    const set = known.get(font) ?? new Set(font.getCharacterSet());
    known.set(font, set);
    return [...text.normalize("NFC")].map((ch) => (set.has(ch.codePointAt(0) ?? 0) ? ch : "?")).join("");
  };
  const widthOf = (text: string, size: number, font: PDFFont) => font.widthOfTextAtSize(safe(text, font), size);
  const write = (page: PDFPage, text: string, x: number, y: number, o: TextStyle = {}) => {
    const { size = 9.5, font = body, color = C.text, align = "left" } = o;
    const t = safe(text, font);
    const w = font.widthOfTextAtSize(t, size);
    page.drawText(t, {
      x: align === "right" ? x - w : align === "center" ? x - w / 2 : x,
      y,
      size,
      font,
      color: ink(color),
      ...(o.opacity === undefined ? {} : { opacity: o.opacity }),
    });
    return w;
  };
  /** Shrinks a line until it fits. */
  const fitted = (page: PDFPage, text: string, x: number, y: number, max: number, o: TextStyle = {}) => {
    let size = o.size ?? 9.5;
    while (size > 6 && widthOf(text, size, o.font ?? body) > max) size -= 0.5;
    return write(page, text, x, y, { ...o, size });
  };
  const paragraph = (page: PDFPage, text: string, x: number, y: number, width: number, o: TextStyle = {}) => {
    const size = o.size ?? 9.5;
    let line = "";
    const flush = () => {
      if (line) write(page, line, x, y, { color: C.soft, ...o, size });
      y -= size * 1.5;
    };
    for (const word of text.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (widthOf(next, size, o.font ?? body) > width && line) {
        flush();
        line = word;
      } else line = next;
    }
    flush();
    return y;
  };
  const rule = (page: PDFPage, x0: number, x1: number, y: number, color: Mix = C.line, thickness = 0.6) =>
    page.drawLine({ start: { x: x0, y }, end: { x: x1, y }, thickness, color: ink(color) });

  cover();
  edgesPage();
  surfacesPage();
  orderPage();
  return doc.save();

  // ---------- Page 1: the roof, and the one number everyone wants ----------
  function cover() {
    const page = doc.addPage([W, H]);
    page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: ink(C.night) });

    let x = M;
    if (logo) {
      // Logos come in every color, so they sit on white.
      const s = Math.min(130 / logo.width, 38 / logo.height);
      const [w, h] = [logo.width * s, logo.height * s];
      page.drawRectangle({ x, y: H - 88, width: w + 12, height: h + 12, color: ink(WHITE) });
      page.drawImage(logo, { x: x + 6, y: H - 82, width: w, height: h });
      x += w + 28;
    }
    fitted(page, company.name, x, H - 58, W - M - x - 120, { size: 15, font: strong, color: WHITE });
    company.lines.forEach((l, i) =>
      fitted(page, l, x, H - 72 - i * 11, W - M - x - 100, { size: 8, color: WHITE, opacity: 0.65 }),
    );
    write(page, input.measuredOn, W - M, H - 56, { size: 8.5, color: WHITE, align: "right", opacity: 0.65 });
    write(page, `Report ${input.reportId}`, W - M, H - 68, { size: 8.5, color: WHITE, align: "right", opacity: 0.65 });

    // The measured roof, to scale, with a line for every foot it rises.
    const box = { x: M + 6, top: H - 128, w: W - 2 * M - 12, h: 322 };
    const view = roofIn3d(roof, box.w, box.h);
    const at = { x: box.x, y: box.top };
    page.drawSvgPath(pathOf(view.shadow), { ...at, color: ink([0, 0, 0]), opacity: 0.35 });
    for (const face of view.faces) {
      const tone = blend(blend(C.night, C.onDark, 0.3), blend(C.onDark, WHITE, 0.25), (face.light - 0.3) / 0.7);
      page.drawSvgPath(pathOf(face.points), { ...at, color: ink(tone) });
      for (const [a, b] of face.contours) {
        page.drawLine({
          start: { x: box.x + a[0], y: box.top - a[1] },
          end: { x: box.x + b[0], y: box.top - b[1] },
          thickness: 0.45,
          color: ink(C.night),
          opacity: 0.38,
        });
      }
      page.drawSvgPath(pathOf(face.points), { ...at, borderColor: ink(WHITE), borderWidth: 1.1, borderOpacity: 0.95 });
    }
    write(page, "Drawn to scale from the laser scan. Each line is one foot of rise. Walls weren't measured.", M, 322, {
      size: 7.5,
      color: WHITE,
      opacity: 0.55,
    });

    const comma = input.address.indexOf(",");
    const street = comma > 0 ? input.address.slice(0, comma) : input.address;
    fitted(page, street, M, 270, W - 2 * M, { size: 34, font: title, color: WHITE });
    if (comma > 0)
      write(page, input.address.slice(comma + 1).trim(), M, 252, { size: 11, color: WHITE, opacity: 0.75 });

    const area = wholeNumber(roof.areaSqFt);
    const w = write(page, area, M - 2, 142, { size: 92, font: figure, color: C.onDark });
    write(page, "square feet of roof", M + w + 10, 164, { size: 13, color: WHITE });
    write(page, `${(roof.areaSqFt / 100).toFixed(2)} squares before waste`, M + w + 10, 146, {
      size: 10,
      color: WHITE,
      opacity: 0.7,
    });

    const facts: [string, string][] = [
      ["Main pitch", `${roof.mainPitch}/12`],
      ["Surfaces", String(roof.facets.length)],
      ["Ridge + hip", `${wholeNumber(L.ridge + L.hip)} ft`],
      ["Valley", `${wholeNumber(L.valley)} ft`],
      ["Eave + rake", `${wholeNumber(L.eave + L.rake)} ft`],
    ];
    const step = (W - 2 * M) / facts.length;
    page.drawLine({
      start: { x: M, y: 118 },
      end: { x: W - M, y: 118 },
      thickness: 0.6,
      color: ink(WHITE),
      opacity: 0.25,
    });
    facts.forEach(([label, value], i) => {
      write(page, value, M + i * step, 90, { size: 23, font: figure, color: WHITE });
      write(page, label, M + i * step, 76, { size: 8.5, color: WHITE, opacity: 0.65 });
    });
    page.drawRectangle({ x: 0, y: 0, width: W, height: 44, color: ink(C.nightUp) });
    write(page, "Unverified. Check on site before quoting or ordering material.", M, 18, {
      size: 9,
      font: strong,
      color: [1, 0.82, 0.45],
    });
  }

  function inner(heading: string, say: string): PDFPage {
    const page = doc.addPage([W, H]);
    page.drawRectangle({ x: 0, y: H - 5, width: W, height: 5, color: ink(C.onLight) });
    write(page, company.name, M, H - 34, { size: 8.5, font: strong });
    write(page, input.address, W - M, H - 34, { size: 8.5, color: C.soft, align: "right" });
    write(page, heading, M, H - 82, { size: 32, font: title });
    write(page, say, M, H - 99, { size: 10, color: C.soft });
    write(page, "Unverified. Check on site before quoting or ordering material.", M, 24, {
      size: 8,
      font: strong,
      color: C.warn,
    });
    write(page, `${input.reportId}   ${doc.getPageCount()}`, W - M, 24, { size: 8, color: C.soft, align: "right" });
    return page;
  }

  /** Keeps labels from landing on each other; the tables still list everything. */
  function room() {
    const taken: [number, number, number, number][] = [];
    return (x: number, y: number, w: number, h: number) => {
      const b: [number, number, number, number] = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
      if (taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) return false;
      taken.push(b);
      return true;
    };
  }

  function plan(page: PDFPage, top: number, height: number) {
    const at = fitRoof(roof, W - 2 * M, height, 22);
    return {
      paper: (p: XY): XY => {
        const [x, y] = at(p);
        return [M + x, top - y];
      },
      shape: (f: RoofFacet) => pathOf(f.outline.map(at)),
      north: () => {
        const x = W - M - 8;
        page.drawSvgPath("M0 -11L4.5 2L0 -1L-4.5 2Z", { x, y: top - 10, color: ink(C.text) });
        write(page, "N", x, top - 24, { size: 8, font: strong, align: "center" });
      },
    };
  }

  // ---------- Page 2: every edge ----------
  function edgesPage() {
    const page = inner("Edges", "Every length follows the slope of the roof, the way you would tape it.");
    const top = H - 116;
    const d = plan(page, top, 420);
    for (const f of roof.facets) page.drawSvgPath(d.shape(f), { x: M, y: top, color: ink(C.wash) });
    const free = room();
    const sorted = [...roof.edges].sort((a, b) => b.lengthFt - a.lengthFt);
    for (const e of [...sorted].reverse()) {
      const [a, b] = [d.paper(e.from), d.paper(e.to)];
      const style = EDGE_STYLE[e.kind];
      page.drawLine({
        start: { x: a[0], y: a[1] },
        end: { x: b[0], y: b[1] },
        thickness: 2.2,
        color: ink(parse(style.color)),
        lineCap: LineCapStyle.Round,
        ...(style.dash ? { dashArray: style.dash.map((n) => n * 1.4) } : {}),
      });
    }
    for (const e of sorted) {
      const [a, b] = [d.paper(e.from), d.paper(e.to)];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const text = feetInches(e.lengthFt);
      const w = widthOf(text, 10.5, title);
      if (Math.hypot(dx, dy) < w + 12) continue;
      const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const upright = Math.abs(dy) > Math.abs(dx);
      if (!free(x, y, upright ? 15 : w + 7, upright ? w + 7 : 15)) continue;
      let turn = Math.atan2(dy, dx);
      if (turn > Math.PI / 2 || turn <= -Math.PI / 2) turn += Math.PI;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      // A white plate breaks the line so the number reads cleanly.
      const [pw, ph] = [w + 7, 13];
      page.drawRectangle({
        x: x - (c * pw) / 2 + (s * ph) / 2,
        y: y - (s * pw) / 2 - (c * ph) / 2,
        width: pw,
        height: ph,
        rotate: degrees((turn * 180) / Math.PI),
        color: ink(WHITE),
      });
      page.drawText(text, {
        x: x - (c * w) / 2 + s * 3.6,
        y: y - (s * w) / 2 - c * 3.6,
        size: 10.5,
        font: title,
        color: ink(C.text),
        rotate: degrees((turn * 180) / Math.PI),
      });
    }
    d.north();

    // Totals double as the key.
    const kinds = (["ridge", "hip", "valley", "eave", "rake", "step", "transition"] as const).filter(
      (k) => L[k] > 0 || !["step", "transition"].includes(k),
    );
    const per = kinds.length > 5 ? 4 : kinds.length;
    const step = (W - 2 * M) / per;
    kinds.forEach((k, i) => {
      const x = M + (i % per) * step;
      const y = 216 - Math.floor(i / per) * 68;
      const n = roof.edges.filter((e) => e.kind === k).length;
      page.drawLine({
        start: { x, y },
        end: { x: x + step - 16, y },
        thickness: 3,
        color: ink(L[k] > 0 ? parse(EDGE_STYLE[k].color) : C.line),
      });
      write(page, feetInches(L[k]), x, y - 28, { size: 25, font: figure, color: L[k] > 0 ? C.text : C.soft });
      write(page, n > 0 ? `${EDGE_STYLE[k].label}, ${n} ${n === 1 ? "run" : "runs"}` : EDGE_STYLE[k].label, x, y - 42, {
        size: 8.5,
        color: C.soft,
      });
    });
    write(page, "Pipes, vents, chimneys and skylights can't be counted from the scan. Count them on site.", M, 58, {
      size: 9,
      color: C.soft,
    });
  }

  // ---------- Page 3: every surface ----------
  function surfacesPage() {
    let page = inner("Surfaces", "Steeper surfaces are darker. Arrows point the way water runs.");
    const top = H - 116;
    const d = plan(page, top, 330);
    const steepest = Math.max(12, ...roof.facets.map((f) => f.pitch));
    const shade = (pitch: number) => blend(blend(WHITE, C.onLight, 0.07), C.onLight, (pitch / steepest) * 0.8);
    const free = room();
    for (const f of roof.facets) {
      page.drawSvgPath(d.shape(f), {
        x: M,
        y: top,
        color: ink(shade(f.pitch)),
        borderColor: ink(WHITE),
        borderWidth: 2,
      });
    }
    for (const f of [...roof.facets].sort((a, b) => b.areaSqFt - a.areaSqFt)) {
      const [x, y] = d.paper(f.label);
      const back = bright(shade(f.pitch));
      const on: Mix = 1.05 / (back + 0.05) > (back + 0.05) / (bright(C.text) + 0.05) ? WHITE : C.text;
      // Clear paper around the label's spot, out to the nearest edge.
      const clear = Math.min(
        ...f.outline.map((p, i) => gapTo(d.paper(p), d.paper(f.outline[(i + 1) % f.outline.length] ?? p), [x, y])),
      );
      if (clear > 27 && free(x, y, 56, 46)) {
        write(page, `${Math.round(f.pitch)}/12`, x, y + 2, { size: 17, font: title, color: on, align: "center" });
        write(page, `${f.id}   ${wholeNumber(f.areaSqFt)} sq ft`, x, y - 9, { size: 7.5, color: on, align: "center" });
        if (f.pitch >= 0.5) arrow(page, x, y - 21, f.facing, on);
      } else if (clear > 15 && free(x, y, 30, 26)) {
        write(page, `${Math.round(f.pitch)}/12`, x, y + 1, { size: 13, font: title, color: on, align: "center" });
        write(page, f.id, x, y - 9, { size: 7.5, font: strong, color: on, align: "center" });
      } else if (free(x, y, 14, 12)) {
        write(page, f.id, x, y - 3, { size: 9, font: strong, color: on, align: "center" });
      }
    }
    d.north();

    const biggest = Math.max(...roof.facets.map((f) => f.areaSqFt));
    const columns = { id: M, bar: M + 34, area: 350, pitch: 430, faces: 470 };
    let y = 302;
    const heading = () => {
      write(page, "Surface", columns.id, y, { size: 8.5, color: C.soft });
      write(page, "Area, sq ft", columns.area, y, { size: 8.5, color: C.soft, align: "right" });
      write(page, "Pitch", columns.pitch, y, { size: 8.5, color: C.soft, align: "right" });
      write(page, "Faces", columns.faces, y, { size: 8.5, color: C.soft });
      rule(page, M, W - M, y - 7, C.text, 0.8);
      y -= 23;
    };
    heading();
    for (const f of [...roof.facets].sort((a, b) => b.areaSqFt - a.areaSqFt)) {
      if (y < 56) {
        page = inner("Surfaces", "Continued.");
        y = H - 130;
        heading();
      }
      write(page, f.id, columns.id, y, { size: 10, font: strong });
      page.drawRectangle({
        x: columns.bar,
        y: y - 1,
        width: Math.max(2, (f.areaSqFt / biggest) * 220),
        height: 9,
        color: ink(shade(f.pitch)),
      });
      write(page, wholeNumber(f.areaSqFt), columns.area, y, { size: 13, font: title, align: "right" });
      write(page, `${f.pitch.toFixed(1)}/12`, columns.pitch, y, { size: 13, font: title, align: "right" });
      const compass = ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"];
      write(page, f.pitch < 0.3 ? "Flat" : `${compass[Math.round(f.facing / 45) % 8] ?? ""}`, columns.faces, y, {
        color: C.soft,
      });
      rule(page, M, W - M, y - 7);
      y -= 21;
    }
  }

  // ---------- Page 4: what to order, what to check, where it came from ----------
  function orderPage() {
    const page = inner(
      "Order and check",
      "Waste only adds a percentage. The right one depends on the roof and the crew.",
    );
    let y = H - 126;
    const step = (W - 2 * M) / WASTE.length;
    WASTE.forEach((pct, i) => {
      const x = M + i * step;
      const area = roof.areaSqFt * (1 + pct / 100);
      const first = i === 0;
      page.drawRectangle({
        x,
        y: y - 74,
        width: step - 5,
        height: 74,
        color: ink(first ? C.onLight : C.wash),
      });
      const on = first ? WHITE : C.text;
      write(page, first ? "Measured" : `+${pct}%`, x + 8, y - 17, { size: 9, font: strong, color: on });
      write(page, (area / 100).toFixed(1), x + 8, y - 45, { size: 25, font: figure, color: on });
      write(page, "squares", x + 8, y - 56, { size: 7.5, color: on, opacity: 0.8 });
      write(page, `${wholeNumber(area)} sq ft`, x + 8, y - 67, { size: 7.5, color: on, opacity: 0.8 });
    });
    y -= 90;
    write(page, "Ridge cap, starter, pipe boots and flashing are extra.", M, y, { size: 8.5, color: C.soft });
    y -= 34;

    const side = photo ? 218 : 0;
    const left = photo ? M + side + 24 : M;
    if (photo) {
      photoWithOutline(
        page,
        photo,
        roof,
        report.photoRadius,
        report.photoShift ?? { x: 0, y: 0 },
        { x: M, y: y - side + 12, size: side },
        C.onDark,
      );
      write(page, "Aerial photo: USGS / USDA NAIP. For looking only; its date can differ.", M, y - side, {
        size: 6.8,
        color: C.soft,
      });
    }
    write(page, "What to check", left, y, { size: 17, font: title });
    let cy = y - 20;
    for (const flag of [
      ...roof.flags,
      "Count pipes, vents and layers.",
      "Tape one eave and one rake to confirm the scale.",
    ]) {
      page.drawRectangle({ x: left, y: cy - 1, width: 8, height: 8, borderColor: ink(C.soft), borderWidth: 0.8 });
      cy = paragraph(page, flag, left + 16, cy, W - M - left - 16, { size: 9, color: C.text }) - 4;
    }

    y = Math.min(y - side - 30, cy - 18);
    write(page, "Where the numbers come from", M, y, { size: 17, font: title });
    y -= 22;
    const flown = report.flownOn ?? (report.surveyYear === null ? "Unknown" : String(report.surveyYear));
    const facts: [string, string][] = [
      ["Laser scan flown", flown],
      ["Survey", report.survey],
      ["Points on this roof", `${roof.pointsPerSqM.toFixed(1)} per square meter`],
      ["Area added up a second way", `${wholeNumber(roof.crossCheckSqFt)} sq ft`],
      ["Address matched", report.matchedAddress],
      ["Low slope / steep", `${wholeNumber(roof.lowSlopeSqFt)} / ${wholeNumber(roof.steepSqFt)} sq ft`],
    ];
    const half = (W - 2 * M - 24) / 2;
    facts.forEach(([label, value], i) => {
      const x = M + (i % 2) * (half + 24);
      const ry = y - Math.floor(i / 2) * 32;
      write(page, label, x, ry, { size: 8, color: C.soft });
      fitted(page, value, x, ry - 13, half, { size: 10, font: strong });
    });
    paragraph(
      page,
      `Laser data: U.S. Geological Survey, 3D Elevation Program, through AWS Open Data. Address lookup: U.S. Census Bureau. These agencies did not make or review this report. Its accuracy has not been independently validated. Engine ${report.engine}.`,
      M,
      y - 106,
      W - 2 * M,
      { size: 7.5 },
    );
  }

  function arrow(page: PDFPage, x: number, y: number, facing: number, color: Mix) {
    const t = (facing * Math.PI) / 180;
    const [dx, dy] = [Math.sin(t), Math.cos(t)];
    const tip = { x: x + dx * 8, y: y + dy * 8 };
    const line = (from: { x: number; y: number }) =>
      page.drawLine({ start: from, end: tip, thickness: 1.3, color: ink(color), lineCap: LineCapStyle.Round });
    line({ x: x - dx * 8, y: y - dy * 8 });
    for (const s of [-1, 1]) line({ x: tip.x - dx * 4.5 + s * dy * 3.2, y: tip.y - dy * 4.5 - s * dx * 3.2 });
  }
}

/** Distance from a spot to a straight side. */
function gapTo(a: XY, b: XY, p: XY): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
}

/** The house cut out of the wider photo, with the measured outline on top. */
function photoWithOutline(
  page: PDFPage,
  photo: PDFImage,
  roof: RoofResult,
  radius: number,
  shift: { x: number; y: number },
  box: { x: number; y: number; size: number },
  color: Mix,
) {
  const outline = roof.outline.map((p): XY => [p[0] + shift.x, p[1] + shift.y]);
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const half = Math.min(radius, Math.max(Math.max(...xs) - cx, Math.max(...ys) - cy) + 6);
  const x0 = Math.max(-radius, Math.min(radius - 2 * half, cx - half));
  const y0 = Math.max(-radius, Math.min(radius - 2 * half, cy - half));
  const k = box.size / (2 * half);
  page.pushOperators(pushGraphicsState(), rectangle(box.x, box.y, box.size, box.size), clip(), endPath());
  page.drawImage(photo, {
    x: box.x + (-radius - x0) * k,
    y: box.y + (-radius - y0) * k,
    width: 2 * radius * k,
    height: 2 * radius * k,
  });
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length] ?? p;
    page.drawLine({
      start: { x: box.x + (p[0] - x0) * k, y: box.y + (p[1] - y0) * k },
      end: { x: box.x + (q[0] - x0) * k, y: box.y + (q[1] - y0) * k },
      thickness: 2,
      color: ink(color),
      lineCap: LineCapStyle.Round,
    });
  });
  page.pushOperators(popGraphicsState());
}
