import { NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import { can } from "@reroof/auth";
import { addJobFile, JOB_FILE_MAX_BYTES } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const MAX_PAGES = 20;
const LETTER_WIDTH = 612; // points

/** Photos of paper pages, put together as one PDF, a page per photo. */
async function pagesToPdf(pages: Uint8Array[]): Promise<Uint8Array | null> {
  const doc = await PDFDocument.create();
  for (const bytes of pages) {
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
    if (!isJpeg && !isPng) return null;
    const img = isJpeg ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
    const scale = LETTER_WIDTH / img.width;
    const page = doc.addPage([LETTER_WIDTH, img.height * scale]);
    page.drawImage(img, { x: 0, y: 0, width: LETTER_WIDTH, height: img.height * scale });
  }
  doc.setProducer("RooferPrime");
  return doc.save();
}

/** Keeps one file on a job, or several photographed pages as one PDF. Answers in JSON for the uploader. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "That job wasn't found." }, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > JOB_FILE_MAX_BYTES + 300 * 1024) {
    return NextResponse.json({ error: "That file is over 4 MB. Save a smaller copy and try again." }, { status: 413 });
  }
  let f: FormData;
  try {
    f = await request.formData();
  } catch {
    return NextResponse.json({ error: "That upload didn't come through. Try again." }, { status: 400 });
  }
  const category = String(f.get("category") ?? "other");
  const note = String(f.get("note") ?? "").slice(0, 600);
  let name: string;
  let bytes: Uint8Array;
  const pages = f.getAll("page").filter((p): p is File => p instanceof Blob);
  if (pages.length > 0) {
    if (pages.length > MAX_PAGES)
      return NextResponse.json({ error: `Up to ${MAX_PAGES} pages at a time.` }, { status: 400 });
    const made = await pagesToPdf(
      await Promise.all(pages.map(async (p) => new Uint8Array(await p.arrayBuffer()))),
    ).catch(() => null);
    if (!made) return NextResponse.json({ error: "Those pages couldn't be put together. Try again." }, { status: 400 });
    bytes = made;
    const title = String(f.get("name") ?? "").trim() || "Scanned pages";
    name = /\.pdf$/i.test(title) ? title : `${title}.pdf`;
  } else {
    const file = f.get("file");
    if (!(file instanceof Blob)) return NextResponse.json({ error: "Pick a file first." }, { status: 400 });
    bytes = new Uint8Array(await file.arrayBuffer());
    name = file instanceof File && file.name ? file.name : "File";
  }
  const result = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return { problem: "That job wasn't found." };
    }
    return addJobFile(tx, { jobId: id, category, name, note, bytes, userId: user.userId });
  });
  if ("problem" in result) return NextResponse.json({ error: result.problem }, { status: 400 });
  return NextResponse.json({ ok: true, id: result.id });
}
