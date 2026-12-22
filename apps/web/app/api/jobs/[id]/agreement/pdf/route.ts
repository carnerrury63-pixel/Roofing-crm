import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { agreementById, agreementSignature, currentAgreement, documentTemplatePdf } from "@reroof/db";
import { formatDollars } from "@reroof/workflow";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";
import { signedDocumentPdf } from "@/lib/signed-pdf";

export const dynamic = "force-dynamic";

/** The agreement as a PDF: the work and price, the terms or the company's own contract, and the signature. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentWorkingUser();
  if (user === null || !can(user.role, "prices.view")) return new NextResponse("Not found", { status: 404 });
  const { id } = await params;
  const wanted = new URL(request.url).searchParams.get("a");
  if (!UUID.test(id) || (wanted && !UUID.test(wanted))) return new NextResponse("Not found", { status: 404 });
  const data = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const a = wanted ? await agreementById(tx, wanted) : await currentAgreement(tx, id);
    if (!a || a.jobId !== id) return null;
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return {
      a,
      tz,
      sig: await agreementSignature(tx, a.id),
      contract: a.contractTemplateId ? await documentTemplatePdf(tx, a.contractTemplateId) : null,
    };
  });
  if (data === null) return new NextResponse("Not found", { status: 404 });
  const { a, tz } = data;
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
    original: data.contract ? new Uint8Array(data.contract.bytes) : null,
    signatures: [{ role: "Homeowner", name: a.signedName ?? "", at, png: data.sig ? new Uint8Array(data.sig) : null }],
    footer: `Roofing agreement ${a.number} - ${a.company.name} - ${a.homeownerName}${a.voidedAt ? " - VOIDED" : ""}`,
  });
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="Agreement - ${a.homeownerName.replace(/[^\w.\- ]/g, "_").slice(0, 80)}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
