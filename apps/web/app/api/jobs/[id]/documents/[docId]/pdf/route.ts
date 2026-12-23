import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { documentTemplatePdf, jobDocument, jobDocumentSignature, signatureRecords } from "@reroof/db";
import { auditBlocks, linesFor } from "@/lib/signature-print";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";
import { signedDocumentPdf } from "@/lib/signed-pdf";

export const dynamic = "force-dynamic";

const stamp = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: tz }).format(d);

/** The document as a PDF with the signatures on it, built fresh from what was frozen and signed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const user = await currentWorkingUser();
  if (user === null) return new NextResponse("Not found", { status: 404 });
  const { id, docId } = await params;
  if (!UUID.test(id) || !UUID.test(docId)) return new NextResponse("Not found", { status: 404 });
  const data = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const d = await jobDocument(tx, docId);
    if (!d || d.jobId !== id) return null;
    const meta = await tx.one<{ time_zone: string; company_name: string; address: string }>(
      `SELECT s.time_zone, s.company_name, p.street || ', ' || p.city || ', ' || p.state || ' ' || p.zip AS address
         FROM jobs j JOIN properties p ON p.id = j.property_id CROSS JOIN tenant_settings s WHERE j.id = $1`,
      [id],
    );
    return {
      d,
      meta,
      original: d.kind === "pdf" ? await documentTemplatePdf(tx, d.templateId) : null,
      home: await jobDocumentSignature(tx, d.id, "homeowner"),
      company: d.companySigns ? await jobDocumentSignature(tx, d.id, "company") : null,
      records: await signatureRecords(tx, "document", d.id),
    };
  });
  if (data === null || data.meta === null) return new NextResponse("Not found", { status: 404 });
  const { d, meta } = data;
  const tz = meta.time_zone;
  const bytes = await signedDocumentPdf({
    title: d.title,
    company: meta.company_name,
    homeowner: d.homeownerName,
    address: meta.address,
    body: d.body,
    original: data.original ? new Uint8Array(data.original.bytes) : null,
    signatures: [
      {
        role: "Homeowner",
        name: d.homeownerSignedName ?? "",
        at: d.homeownerSignedAt ? stamp(d.homeownerSignedAt, tz) : "",
        png: data.home ? new Uint8Array(data.home) : null,
        ...(linesFor(data.records, "homeowner", tz) ? { detail: linesFor(data.records, "homeowner", tz) } : {}),
      },
      ...(d.companySigns
        ? [
            {
              role: meta.company_name,
              name: d.companySignedName ?? "",
              at: d.companySignedAt ? stamp(d.companySignedAt, tz) : "",
              png: data.company ? new Uint8Array(data.company) : null,
              ...(linesFor(data.records, "company", tz) ? { detail: linesFor(data.records, "company", tz) } : {}),
            },
          ]
        : []),
    ],
    audit: auditBlocks(data.records, tz),
    footer: `${d.title} - ${meta.company_name} - document ${d.id.slice(0, 8)}${d.voidedAt ? " - VOIDED" : ""}`,
  });
  const name = `${d.title} - ${d.homeownerName}`.replace(/[^\w.\- ]/g, "_").slice(0, 100);
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
