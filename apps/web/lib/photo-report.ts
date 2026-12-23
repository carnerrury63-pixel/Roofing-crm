import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/** A report can be at most this many photos; bigger jobs come in parts. */
export const REPORT_PART_SIZE = 60;
/** Hosting caps one download near 4.5 MB, so the pictures share this much. */
const PHOTO_BUDGET = 3_700_000;

const [W, H, M] = [612, 792, 40];

const fontFile = (weight: number) =>
  [path.join(process.cwd(), "../.."), process.cwd()].map((root) =>
    path.join(root, `node_modules/@fontsource/inter/files/inter-latin-${weight}-normal.woff`),
  );
async function font(weight: number): Promise<Uint8Array> {
  const [a = "", b = ""] = fontFile(weight);
  return readFile(a).catch(() => readFile(b));
}

const parse = (hex: string): [number, number, number] =>
  /^#[0-9a-f]{6}$/i.test(hex)
    ? [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255]
    : [0.145, 0.388, 0.922];

export type ReportInput = {
  company: { name: string; color: string; logo: Uint8Array | null; lines: string[] };
  title: string;
  customer: string;
  address: string;
  jobNumber: number | null;
  madeOn: string;
  timeZone: string;
  part: { number: number; of: number };
  photos: {
    tag: string;
    caption: string;
    when: Date;
    by: string | null;
    marked: boolean;
    bytes: Uint8Array;
  }[];
};

/** A photo made upright, sized and squeezed to its share of the download. */
async function prepare(bytes: Uint8Array, target: number): Promise<{ jpg: Uint8Array; w: number; h: number } | null> {
  try {
    const { default: sharp } = await import("sharp");
    for (const [side, quality] of [
      [1600, 78],
      [1300, 68],
      [1000, 58],
      [800, 50],
    ] as const) {
      const { data, info } = await sharp(bytes)
        .rotate()
        .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      if (data.length <= target || side === 800) return { jpg: new Uint8Array(data), w: info.width, h: info.height };
    }
  } catch {
    // A picture that can't be read is left out with a note rather than failing the whole report.
  }
  return null;
}

/** Breaks text into lines that fit a width. */
function wrap(text: string, f: PDFFont, size: number, width: number, maxLines = 3): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (f.widthOfTextAtSize(next, size) <= width) line = next;
    else {
      if (line) lines.push(line);
      line = w;
    }
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

/** The job's photo report, in the company's name and color: a cover, then two photos to a page. */
export async function photoReportPdf(input: ReportInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${input.title}, ${input.address}`);
  doc.setAuthor(input.company.name);
  doc.setProducer(input.company.name);
  const [body, strong] = await Promise.all([font(400), font(600)]).then(([a, b]) =>
    Promise.all([doc.embedFont(a, { subset: true }), doc.embedFont(b, { subset: true })]),
  );
  const brand = rgb(...parse(input.company.color));
  const ink = rgb(0.08, 0.1, 0.14);
  const soft = rgb(0.4, 0.44, 0.5);
  const line = rgb(0.87, 0.89, 0.92);
  const text = (p: PDFPage, s: string, x: number, y: number, size: number, f = body, color = ink) =>
    p.drawText(s, { x, y, size, font: f, color });
  const dateTime = (d: Date) =>
    new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: input.timeZone,
    }).format(d);

  // Cover
  const cover = doc.addPage([W, H]);
  cover.drawRectangle({ x: 0, y: H - 8, width: W, height: 8, color: brand });
  let top = H - 48;
  if (input.company.logo) {
    try {
      const logo = await (input.company.logo[0] === 0x89
        ? doc.embedPng(input.company.logo)
        : doc.embedJpg(input.company.logo));
      const s = Math.min(220 / logo.width, 90 / logo.height, 1);
      cover.drawImage(logo, { x: M, y: top - logo.height * s, width: logo.width * s, height: logo.height * s });
      top -= logo.height * s + 18;
    } catch {
      // no logo then
    }
  }
  text(cover, input.company.name, M, top - 14, 16, strong);
  top -= 32;
  for (const l of input.company.lines) {
    text(cover, l, M, top - 10, 10, body, soft);
    top -= 15;
  }
  top -= 40;
  text(cover, input.title, M, top - 30, 30, strong);
  top -= 52;
  if (input.part.of > 1) {
    text(cover, `Part ${input.part.number} of ${input.part.of}`, M, top - 12, 12, strong, brand);
    top -= 24;
  }
  cover.drawLine({ start: { x: M, y: top }, end: { x: W - M, y: top }, thickness: 1, color: line });
  top -= 28;
  const facts: [string, string][] = [
    ["Customer", input.customer],
    ["Address", input.address],
    ...(input.jobNumber !== null ? ([["Job", `#${input.jobNumber}`]] as [string, string][]) : []),
    ["Photos", String(input.photos.length)],
    ["Made", input.madeOn],
  ];
  for (const [k, v] of facts) {
    text(cover, k, M, top, 10, body, soft);
    const lines = wrap(v, strong, 13, W - M * 2 - 110, 2);
    lines.forEach((l, i) => text(cover, l, M + 110, top - i * 17, 13, strong));
    top -= 22 + (lines.length - 1) * 17;
  }

  // Photos, two to a page
  const per = Math.max(60_000, Math.min(400_000, Math.floor(PHOTO_BUDGET / Math.max(1, input.photos.length))));
  const boxW = W - M * 2;
  const boxH = (H - M * 2 - 40 - 70) / 2;
  let page: PDFPage | null = null;
  let slot = 0;
  let lastTag = "";
  for (const p of input.photos) {
    if (!page || slot === 2) {
      page = doc.addPage([W, H]);
      page.drawRectangle({ x: 0, y: H - 4, width: W, height: 4, color: brand });
      slot = 0;
    }
    const yTop = H - M - 10 - slot * (boxH + 55);
    const heading = p.tag !== lastTag ? p.tag : "";
    lastTag = p.tag;
    if (heading) text(page, heading.toUpperCase(), M, yTop - 2, 9, strong, brand);
    const imgTop = yTop - 12;
    const img = await prepare(p.bytes, per);
    if (img) {
      const pic = await doc.embedJpg(img.jpg);
      const s = Math.min(boxW / pic.width, boxH / pic.height);
      const [w, h] = [pic.width * s, pic.height * s];
      page.drawRectangle({ x: M, y: imgTop - boxH, width: boxW, height: boxH, color: rgb(0.96, 0.97, 0.98) });
      page.drawImage(pic, { x: M + (boxW - w) / 2, y: imgTop - boxH + (boxH - h) / 2, width: w, height: h });
    } else {
      page.drawRectangle({ x: M, y: imgTop - boxH, width: boxW, height: boxH, borderColor: line, borderWidth: 1 });
      text(page, "This photo couldn't be added.", M + 16, imgTop - boxH / 2, 11, body, soft);
    }
    const meta = [dateTime(p.when), p.by, p.marked ? "Marked up" : null].filter(Boolean).join("  ·  ");
    text(page, meta, M, imgTop - boxH - 14, 9, body, soft);
    const here = page;
    if (p.caption)
      wrap(p.caption, body, 10, boxW, 2).forEach((l, i) => text(here, l, M, imgTop - boxH - 28 - i * 13, 10));
    slot++;
  }

  // Footers
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    const foot = `${input.company.name}  ·  ${input.address}`;
    text(pg, foot.length > 90 ? `${foot.slice(0, 89)}…` : foot, M, 22, 8, body, soft);
    const n = `Page ${i + 1} of ${pages.length}`;
    text(pg, n, W - M - body.widthOfTextAtSize(n, 8), 22, 8, body, soft);
  });
  return doc.save();
}
