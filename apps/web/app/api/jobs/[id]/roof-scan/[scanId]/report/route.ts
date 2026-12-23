import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { getProfile, getRoofScan, roofScanPhoto } from "@reroof/db";
import { roofScanOpenTo } from "@/lib/product";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { roofReportPdf } from "@/lib/roof-report";
import { currentWorkingUser, inDivision, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The roof report as a PDF in the company's own name, logo and color. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; scanId: string }> }) {
  const user = await currentWorkingUser();
  const { id, scanId } = await params;
  if (user === null || !roofScanOpenTo(user) || !UUID.test(id) || !UUID.test(scanId))
    return new NextResponse("Not found", { status: 404 });
  const wanted = Number(new URL(request.url).searchParams.get("building") ?? "1");
  const data = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const scan = await getRoofScan(tx, id, scanId);
    const building = scan?.report?.buildings.find((b) => b.number === wanted);
    if (!scan?.report || !building) return null;
    const settings = await tx.one<{ time_zone: string; logo: Buffer | null; logo_type: string | null }>(
      "SELECT time_zone, logo, logo_type FROM tenant_settings",
    );
    return {
      scan,
      report: scan.report,
      building,
      settings,
      profile: await getProfile(tx),
      photo: await roofScanPhoto(tx, id, scanId),
    };
  });
  if (data === null) return new NextResponse("Not found", { status: 404 });
  // PDFs can't hold WebP pictures, so a WebP logo is turned into a PNG first.
  let logo = data.settings?.logo ? new Uint8Array(data.settings.logo) : null;
  let logoType = data.settings?.logo_type ?? null;
  if (logo && logoType === "image/webp") {
    try {
      const { default: sharp } = await import("sharp");
      logo = new Uint8Array(await sharp(logo).png().toBuffer());
      logoType = "image/png";
    } catch {
      logo = null;
    }
  }
  const branding = await tenantBranding(user.tenantId);
  const { profile } = data;
  const bytes = await roofReportPdf({
    company: {
      name: branding.companyName,
      color: branding.primaryColor,
      logo,
      logoType,
      lines: [
        [
          profile.street,
          [profile.city, [profile.state, profile.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "),
        ]
          .filter(Boolean)
          .join(", "),
        [profile.phone, profile.email, profile.website].filter(Boolean).join("  |  "),
      ].filter(Boolean),
    },
    address: data.scan.address,
    reportId: data.scan.id.slice(0, 8).toUpperCase(),
    measuredOn: new Intl.DateTimeFormat("en-US", {
      dateStyle: "long",
      timeZone: data.settings?.time_zone ?? "America/Chicago",
    }).format(data.scan.createdAt),
    report: data.report,
    building: data.building,
    photo: data.photo ? new Uint8Array(data.photo) : null,
  });
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="Roof report ${data.scan.id.slice(0, 8)}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
