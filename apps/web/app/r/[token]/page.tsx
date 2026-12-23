import type { Metadata } from "next";
import { PHOTO_TAGS, reportPhotos } from "@reroof/db";
import { readableTextOn } from "@reroof/theme";
import { REPORT_PART_SIZE } from "@/lib/photo-report";
import { withReportLink } from "@/lib/pick";
import { ShareButton } from "@/components/share-button";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Photo report",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Props = { params: Promise<{ token: string }> };

/** What a homeowner or adjuster sees from a shared link: the company, the photos, and the PDF to keep. */
export default async function SharedReportPage({ params }: Props) {
  const { token } = await params;
  const view = await withReportLink(
    token,
    async (tx, link) => {
      const job = await tx.one<{ street: string; city: string; state: string; job_number: number | null }>(
        `SELECT p.street, p.city, p.state, j.job_number FROM jobs j JOIN properties p ON p.id = j.property_id WHERE j.id = $1`,
        [link.jobId],
      );
      const s = await tx.one<{ company_name: string; primary_color: string; time_zone: string; has_logo: boolean }>(
        "SELECT company_name, primary_color, time_zone, logo IS NOT NULL AS has_logo FROM tenant_settings",
      );
      const photos = (await reportPhotos(tx, link.jobId, link.photoIds)).map((p) => ({
        id: p.id,
        tag: PHOTO_TAGS[p.tag] ?? "Photos",
        caption: p.caption,
        when: p.createdAt,
        marked: p.marked,
      }));
      return { link, job, s, photos };
    },
    { count: true },
  );
  if (!view || !view.job) {
    return (
      <main className="ho">
        <div className="ho-card">
          <h1>This link doesn&apos;t work</h1>
          <p>It may have expired or been turned off. Ask the company that sent it for a new one.</p>
        </div>
      </main>
    );
  }
  const color = view.s?.primary_color ?? "#2563eb";
  const brand = { "--ho-brand": color, "--ho-brand-text": readableTextOn(color) } as React.CSSProperties;
  const tz = view.s?.time_zone ?? "America/Chicago";
  const day = (d: Date) =>
    new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: tz }).format(d);
  const parts = Math.max(1, Math.ceil(view.photos.length / REPORT_PART_SIZE));
  return (
    <main className="ho rp" style={brand}>
      <div className="ho-card rp-card">
        {view.s?.has_logo ? (
          <img className="rp-logo" src={`/api/logo/${view.link.tenantId}`} alt={view.s.company_name} />
        ) : (
          <p className="ho-company">{view.s?.company_name}</p>
        )}
        <h1>{view.link.title}</h1>
        <p>
          {view.job.street}, {view.job.city}, {view.job.state} · {view.photos.length}{" "}
          {view.photos.length === 1 ? "photo" : "photos"}
        </p>
        <div className="rp-actions">
          {Array.from({ length: parts }, (_, i) => (
            <a key={i} className="ho-button" href={`/r/${token}/pdf${parts > 1 ? `?part=${i + 1}` : ""}`}>
              {parts > 1 ? `Open PDF, part ${i + 1}` : "Open PDF"}
            </a>
          ))}
          <ShareButton title={view.link.title} />
        </div>
        {view.photos.length === 0 ? (
          <p>No photos yet.</p>
        ) : (
          <ul className="rp-grid">
            {view.photos.map((p) => (
              <li key={p.id}>
                <a href={`/r/${token}/photo/${p.id}`} target="_blank" rel="noopener noreferrer">
                  <img src={`/r/${token}/photo/${p.id}?size=thumb`} alt={p.caption || p.tag} loading="lazy" />
                </a>
                <span className="rp-tag">{p.tag}</span>
                {p.caption && <span className="rp-cap">{p.caption}</span>}
                <span className="rp-when">
                  {day(p.when)}
                  {p.marked ? " · marked up" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
