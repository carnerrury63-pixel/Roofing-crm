import {
  agreementById,
  agreementSignature,
  currentAgreement,
  documentTemplatePdf,
  signatureRecords,
  type TenantTx,
} from "@reroof/db";
import { auditBlocks, linesFor } from "./signature-print";
import { formatDollars } from "@reroof/workflow";
import { signedDocumentPdf } from "./signed-pdf";

/** The job's agreement (or a given one) as a PDF, with its signature if it has one. Null if there isn't one. */
export async function agreementPdf(
  tx: TenantTx,
  jobId: string,
  agreementId?: string | null,
): Promise<{ bytes: Uint8Array; name: string; signed: boolean } | null> {
  const a = agreementId ? await agreementById(tx, agreementId) : await currentAgreement(tx, jobId);
  if (!a || a.jobId !== jobId) return null;
  const tz =
    (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
  const sig = await agreementSignature(tx, a.id);
  const records = await signatureRecords(tx, "agreement", a.id);
  const contract = a.contractTemplateId ? await documentTemplatePdf(tx, a.contractTemplateId) : null;
  const at = a.signedAt
    ? new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: tz }).format(a.signedAt)
    : "";
  const bytes = await signedDocumentPdf({
    title: "Roofing agreement",
    company: a.company.name,
    homeowner: a.homeownerName,
    address: a.address,
    summary: [
      {
        heading: "The work",
        rows: [
          ["Roof system", a.scope.optionLabel],
          ["Warranty", a.scope.warranty],
          ["Roof size (with waste)", `${a.scope.squares} squares`],
          ...a.scope.colors.map((c) => [c.label, c.description] as [string, string]),
        ],
      },
      {
        heading: "Price",
        rows: [
          ["Contract price", formatDollars(a.priceCents)],
          ["Deposit due at signing", formatDollars(a.depositCents)],
          ["Balance due when the work is complete", formatDollars(a.priceCents - a.depositCents)],
        ],
      },
    ],
    body: `Terms\n\n${a.terms}`,
    original: contract ? new Uint8Array(contract.bytes) : null,
    signatures: [
      {
        role: "Homeowner",
        name: a.signedName ?? "",
        at,
        png: sig ? new Uint8Array(sig) : null,
        ...(linesFor(records, "homeowner", tz) ? { detail: linesFor(records, "homeowner", tz) } : {}),
      },
    ],
    audit: auditBlocks(records, tz),
    footer: `Roofing agreement ${a.number} - ${a.company.name} - ${a.homeownerName}${a.voidedAt ? " - VOIDED" : ""}`,
  });
  return {
    bytes,
    name: `Agreement - ${a.homeownerName.replace(/[^\w.\- ]/g, "_").slice(0, 80)}.pdf`,
    signed: a.signedAt !== null,
  };
}
