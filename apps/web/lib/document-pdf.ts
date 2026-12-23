import { documentTemplatePdf, jobDocument, jobDocumentSignature, signatureRecords, type TenantTx } from "@reroof/db";
import { auditBlocks, linesFor } from "./signature-print";
import { signedDocumentPdf } from "./signed-pdf";

const stamp = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: tz }).format(d);

/** A job document as a PDF with its signatures and signature record. Null if it isn't on that job. */
export async function documentPdf(
  tx: TenantTx,
  jobId: string,
  docId: string,
): Promise<{ bytes: Uint8Array; name: string } | null> {
  const d = await jobDocument(tx, docId);
  if (!d || d.jobId !== jobId) return null;
  const meta = await tx.one<{ time_zone: string; company_name: string; address: string }>(
    `SELECT s.time_zone, s.company_name, p.street || ', ' || p.city || ', ' || p.state || ' ' || p.zip AS address
       FROM jobs j JOIN properties p ON p.id = j.property_id CROSS JOIN tenant_settings s WHERE j.id = $1`,
    [jobId],
  );
  if (!meta) return null;
  const original = d.kind === "pdf" ? await documentTemplatePdf(tx, d.templateId) : null;
  const home = await jobDocumentSignature(tx, d.id, "homeowner");
  const company = d.companySigns ? await jobDocumentSignature(tx, d.id, "company") : null;
  const records = await signatureRecords(tx, "document", d.id);
  const tz = meta.time_zone;
  const homeLines = linesFor(records, "homeowner", tz);
  const companyLines = linesFor(records, "company", tz);
  const bytes = await signedDocumentPdf({
    title: d.title,
    company: meta.company_name,
    homeowner: d.homeownerName,
    address: meta.address,
    body: d.body,
    original: original ? new Uint8Array(original.bytes) : null,
    signatures: [
      {
        role: "Homeowner",
        name: d.homeownerSignedName ?? "",
        at: d.homeownerSignedAt ? stamp(d.homeownerSignedAt, tz) : "",
        png: home ? new Uint8Array(home) : null,
        ...(homeLines ? { detail: homeLines } : {}),
      },
      ...(d.companySigns
        ? [
            {
              role: meta.company_name,
              name: d.companySignedName ?? "",
              at: d.companySignedAt ? stamp(d.companySignedAt, tz) : "",
              png: company ? new Uint8Array(company) : null,
              ...(companyLines ? { detail: companyLines } : {}),
            },
          ]
        : []),
    ],
    audit: auditBlocks(records, tz),
    footer: `${d.title} - ${meta.company_name} - document ${d.id.slice(0, 8)}${d.voidedAt ? " - VOIDED" : ""}`,
  });
  return { bytes, name: `${d.title} - ${d.homeownerName}`.replace(/[^\w.\- ]/g, "_").slice(0, 100) + ".pdf" };
}
