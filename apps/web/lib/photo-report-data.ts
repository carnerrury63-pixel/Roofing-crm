import { getProfile, PHOTO_TAGS, reportPhotos, type TenantTx } from "@reroof/db";
import { photoReportPdf, REPORT_PART_SIZE, type ReportInput } from "./photo-report";

/** Everything the photo report shows, read inside the company's own walls. Null if the job isn't there. */
export async function loadReport(tx: TenantTx, jobId: string, photoIds: string[], title: string) {
  const job = await tx.one<{
    job_number: number | null;
    customer: string;
    street: string;
    city: string;
    state: string;
    zip: string;
  }>(
    `SELECT j.job_number, c.name AS customer, p.street, p.city, p.state, p.zip
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id WHERE j.id = $1`,
    [jobId],
  );
  if (!job) return null;
  const settings = await tx.one<{ time_zone: string; logo: Buffer | null; logo_type: string | null }>(
    "SELECT time_zone, logo, logo_type FROM tenant_settings",
  );
  const profile = await getProfile(tx);
  const photos = await reportPhotos(tx, jobId, photoIds);
  return { job, settings, profile, photos, title };
}

export type LoadedReport = NonNullable<Awaited<ReturnType<typeof loadReport>>>;

export const reportParts = (r: LoadedReport) => Math.max(1, Math.ceil(r.photos.length / REPORT_PART_SIZE));

/** Builds one part of the report as a PDF. */
export async function buildReport(r: LoadedReport, part: number): Promise<Uint8Array> {
  const of = reportParts(r);
  const n = Math.min(Math.max(1, part), of);
  const slice = r.photos.slice((n - 1) * REPORT_PART_SIZE, n * REPORT_PART_SIZE);
  let logo = r.settings?.logo ? new Uint8Array(r.settings.logo) : null;
  if (logo && r.settings?.logo_type !== "image/png" && r.settings?.logo_type !== "image/jpeg") {
    try {
      const { default: sharp } = await import("sharp");
      logo = new Uint8Array(await sharp(logo).png().toBuffer());
    } catch {
      logo = null;
    }
  }
  const timeZone = r.settings?.time_zone ?? "America/Chicago";
  const p = r.profile;
  const input: ReportInput = {
    company: {
      name: p.companyName,
      color: p.primaryColor,
      logo,
      lines: [
        [p.street, [p.city, [p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")]
          .filter(Boolean)
          .join(", "),
        [p.phone, p.email, p.website].filter(Boolean).join("  |  "),
      ].filter(Boolean),
    },
    title: r.title,
    customer: r.job.customer,
    address: `${r.job.street}, ${r.job.city}, ${r.job.state} ${r.job.zip}`,
    jobNumber: r.job.job_number,
    madeOn: new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone }).format(new Date()),
    timeZone,
    part: { number: n, of },
    photos: slice.map((ph) => ({
      tag: PHOTO_TAGS[ph.tag] ?? "Photos",
      caption: ph.caption,
      when: ph.createdAt,
      by: ph.takenBy,
      marked: ph.marked,
      bytes: new Uint8Array(ph.bytes),
    })),
  };
  return photoReportPdf(input);
}

export function reportFileName(r: LoadedReport, part: number): string {
  const base = `${r.title} - ${r.job.street}`
    .replace(/[^A-Za-z0-9 ._-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  return reportParts(r) > 1 ? `${base} part ${part}.pdf` : `${base}.pdf`;
}
