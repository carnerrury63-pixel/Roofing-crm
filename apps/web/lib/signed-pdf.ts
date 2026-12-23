import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

/** Letter size, in points. */
const W = 612;
const H = 792;
const M = 54;

export type SignatureBlock = {
  role: string;
  name: string;
  at: string;
  png: Uint8Array | null;
  /** Small lines under the signature: when, where and from what device it was signed. */
  detail?: string[];
};

/** A signature record page: one block of label and value rows per signature. */
export type AuditBlock = { heading: string; rows: [string, string][] };

/** The built-in PDF font covers plain Western text; swap anything else so a name never breaks the file. */
function safe(text: string): string {
  return text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/→/g, "->")
    .replace(/·/g, "-")
    .replace(/\t/g, "    ")
    .split("")
    .map((ch) => {
      const c = ch.charCodeAt(0);
      return ch === "\n" || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) ? ch : "?";
    })
    .join("");
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of safe(text).split("\n")) {
    if (para.trim() === "") {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        if (line) out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

class Writer {
  page!: PDFPage;
  y = 0;
  constructor(
    readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    readonly footer: string,
  ) {}
  newPage() {
    this.page = this.doc.addPage([W, H]);
    this.y = H - M;
    this.page.drawText(safe(this.footer), { x: M, y: 28, size: 8, font: this.font, color: rgb(0.45, 0.5, 0.56) });
  }
  need(h: number) {
    if (this.y - h < M) this.newPage();
  }
  text(t: string, opts: { size?: number; bold?: boolean; gap?: number; color?: ReturnType<typeof rgb> } = {}) {
    const size = opts.size ?? 10.5;
    const font = opts.bold ? this.bold : this.font;
    for (const line of wrap(t, font, size, W - 2 * M)) {
      this.need(size + 4);
      if (line)
        this.page.drawText(line, { x: M, y: this.y - size, size, font, color: opts.color ?? rgb(0.06, 0.09, 0.16) });
      this.y -= size + 4;
    }
    this.y -= opts.gap ?? 4;
  }
  row(label: string, value: string) {
    this.need(18);
    this.page.drawText(safe(label), {
      x: M,
      y: this.y - 11,
      size: 10.5,
      font: this.font,
      color: rgb(0.28, 0.33, 0.41),
    });
    const v = safe(value);
    const vw = this.bold.widthOfTextAtSize(v, 10.5);
    this.page.drawText(v, { x: W - M - vw, y: this.y - 11, size: 10.5, font: this.bold, color: rgb(0.06, 0.09, 0.16) });
    this.y -= 20;
  }
  async signatures(blocks: SignatureBlock[]) {
    for (const b of blocks) {
      this.need(110);
      this.text(b.role, { bold: true, size: 11, gap: 2 });
      if (b.png) {
        try {
          const img = await this.doc.embedPng(b.png);
          const scale = Math.min(220 / img.width, 70 / img.height);
          this.page.drawImage(img, {
            x: M,
            y: this.y - img.height * scale,
            width: img.width * scale,
            height: img.height * scale,
          });
          this.y -= img.height * scale + 4;
        } catch {
          this.text("(signature on file)");
        }
      } else {
        this.y -= 50;
      }
      this.page.drawLine({
        start: { x: M, y: this.y },
        end: { x: M + 260, y: this.y },
        thickness: 0.6,
        color: rgb(0.6, 0.64, 0.7),
      });
      this.y -= 6;
      this.text(b.png ? `${b.name}, signed ${b.at}` : "Not signed yet", {
        size: 9.5,
        gap: b.png && b.detail?.length ? 2 : 12,
      });
      if (b.png && b.detail?.length) {
        b.detail.forEach((line, i) =>
          this.text(line, { size: 7.5, gap: i === (b.detail?.length ?? 0) - 1 ? 12 : 1, color: rgb(0.4, 0.44, 0.5) }),
        );
      }
    }
  }
}

async function start(footer: string) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, w: new Writer(doc, font, bold, footer) };
}

/**
 * A signed copy as a PDF. An uploaded document keeps its own pages exactly; a signature page is added
 * after them. A text document is typeset, with the signatures at the end.
 */
export async function signedDocumentPdf(input: {
  title: string;
  company: string;
  homeowner: string;
  address: string;
  body: string | null;
  original: Uint8Array | null;
  /** Rows shown above the body, such as the work and price on an agreement. */
  summary?: { heading: string; rows: [string, string][] }[];
  signatures: SignatureBlock[];
  footer: string;
  /** A closing page recording how each signature was made. */
  audit?: AuditBlock[];
}): Promise<Uint8Array> {
  const { doc, w } = await start(input.footer);
  const head = () => {
    w.text(input.company, { size: 9.5, gap: 2 });
    w.text(input.title, { size: 16, bold: true, gap: 6 });
    w.text(`${input.homeowner} - ${input.address}`, { size: 10, gap: 10 });
  };
  if (input.summary?.length || input.body) {
    w.newPage();
    head();
    for (const s of input.summary ?? []) {
      w.text(s.heading, { bold: true, size: 11.5, gap: 4 });
      for (const [l, v] of s.rows) w.row(l, v);
      w.y -= 8;
    }
    if (input.body) w.text(input.body, { size: 10, gap: 10 });
  }
  if (input.original) {
    const src = await PDFDocument.load(input.original, { ignoreEncryption: true });
    const pages = await doc.copyPages(src, src.getPageIndices());
    for (const p of pages) {
      doc.addPage(p);
      p.drawText(safe(input.footer), { x: 18, y: 10, size: 7, font: w.font, color: rgb(0.45, 0.5, 0.56) });
    }
    w.newPage();
    w.text(`Signature page - ${input.title}`, { size: 14, bold: true, gap: 6 });
    w.text(
      `This page is part of "${input.title}" (the ${pages.length} page${pages.length === 1 ? "" : "s"} before it).`,
      {
        size: 10,
        gap: 14,
      },
    );
  } else if (!input.body && !input.summary?.length) {
    w.newPage();
    head();
  }
  w.y -= 6;
  await w.signatures(input.signatures);
  if (input.audit?.length) {
    w.newPage();
    w.text(`Signature record - ${input.title}`, { size: 14, bold: true, gap: 4 });
    w.text(
      "How each signature on this document was made. The fingerprints change if a single word of the document or signature is changed.",
      { size: 9, gap: 12 },
    );
    for (const a of input.audit) {
      w.text(a.heading, { bold: true, size: 11, gap: 4 });
      for (const [l, v] of a.rows) w.text(`${l}: ${v}`, { size: 8.5, gap: 2 });
      w.y -= 10;
    }
  }
  return doc.save();
}

/** How many pages an uploaded PDF has; null if it can't be read. */
export async function pdfPageCount(bytes: Uint8Array): Promise<number | null> {
  try {
    const d = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return d.getPageCount();
  } catch {
    return null;
  }
}
