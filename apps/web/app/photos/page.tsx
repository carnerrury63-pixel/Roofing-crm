import { can } from "@reroof/auth";
import { FieldCamPicker } from "@/components/fieldcam";
import { SuggestBox } from "@/components/suggest-box";
import { isPhotoTag, PHOTO_TAGS, recentPhotos, type FeedPhoto } from "@reroof/db";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

/** FieldCam: every job's photos, newest first, by day. Tap one to open its job. */
export default async function PhotosPage({ searchParams }: Props) {
  const user = await requireUser();
  const query = await searchParams;
  const tag = isPhotoTag(query.tag) ? query.tag : undefined;
  const search = (query.q ?? "").slice(0, 100);
  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => {
      const tz =
        (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
      const photos = await recentPhotos(tx, {
        ...(tag ? { tag } : {}),
        ...(search ? { search } : {}),
        ...(can(user.role, "jobs.view_all") ? {} : { onlyRepId: user.userId }),
      });
      return { photos, tz };
    }),
  ]);
  const days = new Map<string, FeedPhoto[]>();
  for (const p of data.photos) {
    const day = todayIn(data.tz, new Date(p.createdAt));
    days.set(day, [...(days.get(day) ?? []), p]);
  }
  const today = todayIn(data.tz);
  const dayName = (d: string) =>
    d === today
      ? "Today"
      : new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }).format(
          new Date(`${d}T12:00:00Z`),
        );
  const link = (t?: string) => {
    const p = new URLSearchParams();
    if (search) p.set("q", search);
    if (t) p.set("tag", t);
    const qs = p.toString();
    return qs ? `/photos?${qs}` : "/photos";
  };

  return (
    <Shell user={user} branding={branding} section="photos" title="FieldCam">
      {can(user.role, "jobs.edit") && <FieldCamPicker />}
      <div className="toolbar">
        <form className="search" role="search" action="/photos">
          <SuggestBox
            name="q"
            defaultValue={search}
            placeholder="Find photos by name, address or job #"
            inputProps={{ "aria-label": "Search photos", maxLength: 100 }}
          />
          {tag && <input type="hidden" name="tag" value={tag} />}
        </form>
        <div className="seg" role="group" aria-label="Tag">
          <a href={link()} aria-current={tag ? undefined : "true"}>
            All
          </a>
          {Object.entries(PHOTO_TAGS).map(([k, v]) => (
            <a key={k} href={link(k)} aria-current={tag === k ? "true" : undefined}>
              {v}
            </a>
          ))}
        </div>
      </div>
      {data.photos.length === 0 ? (
        <div className="empty">
          <strong>{search || tag ? "No photos match" : "No photos yet"}</strong>
          {search || tag ? <a href="/photos">Clear the filters</a> : "Find a job above and tap Take photo."}
        </div>
      ) : (
        [...days.entries()].map(([day, list]) => (
          <section key={day} className="fc-feed">
            <h2 className="fc-feed-day">
              {dayName(day)} · {list.length} {list.length === 1 ? "photo" : "photos"}
            </h2>
            <ul className="fc-grid">
              {list.map((p) => (
                <li key={p.id} className={p.isCover ? "is-cover" : ""}>
                  <a href={`/jobs/${p.jobId}#photos`}>
                    <img src={`/api/photos/${p.id}?size=thumb`} alt={p.caption || PHOTO_TAGS[p.tag]} loading="lazy" />
                  </a>
                  <div className="fc-meta">
                    <a className="fc-job" href={`/jobs/${p.jobId}#photos`}>
                      {p.jobNumber !== null ? `#${p.jobNumber} ` : ""}
                      {p.customerName} · {p.street}
                    </a>
                    <span className="muted small">
                      {PHOTO_TAGS[p.tag]}
                      {p.takenBy ? ` · ${p.takenBy}` : ""}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </Shell>
  );
}
