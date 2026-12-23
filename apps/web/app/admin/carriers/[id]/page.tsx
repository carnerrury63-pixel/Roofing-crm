import { notFound } from "next/navigation";
import { carrierHistory, getDirectoryCarrier, lastAutoCheck, listDirectory, REVIEW_DAYS } from "@reroof/db";
import { CarrierAdminForm } from "@/components/carrier-admin-form";
import { Shell } from "@/components/shell";
import { db, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ m?: string; e?: string }> };

const DONE: Record<string, string> = {
  saved: "Saved. Every company sees the change; their own overrides are kept.",
  archive: "Archived. It no longer shows in searches.",
  restore: "Restored.",
  merged: "Merged. Companies using the duplicate now use this carrier.",
};

/** Platform staff: one directory carrier, its full details, history, archive and merge. */
export default async function AdminCarrierPage({ params, searchParams }: Props) {
  const user = await requireUser();
  if (!user.isPlatformAdmin) notFound();
  const { id } = await params;
  const q = await searchParams;
  const [c, history, all, branding, auto] = await Promise.all([
    db().platform((tx) => getDirectoryCarrier(tx, id)),
    carrierHistory(db(), id),
    db().platform((tx) => listDirectory(tx)),
    tenantBranding(user.tenantId),
    lastAutoCheck(db(), id),
  ]);
  if (!c) notFound();
  const errors = (() => {
    try {
      return q.e ? (JSON.parse(q.e) as string[]) : [];
    } catch {
      return [];
    }
  })();
  return (
    <Shell user={user} branding={branding} section="admin" title={c.name}>
      <p className="small">
        <a href="/admin?tab=carriers">← All carriers</a>
        {!c.active && <span className="status-wait"> · Archived</span>}
      </p>
      {q.m && DONE[q.m] && <p className="notice notice-ok">{DONE[q.m]}</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      <p className="small">
        {c.verificationStatus === "needs_review"
          ? "Flagged for review. The automatic check skips it until you save it as verified (see History for why)."
          : auto
            ? `Automatic check ${auto.on}: ${auto.result}`
            : `The automatic check looks at this carrier's official page once it is ${REVIEW_DAYS} days past its last verification.`}
      </p>
      <section className="panel">
        <CarrierAdminForm c={c} />
      </section>
      <section className="panel">
        <h2 className="section-title">Archive or merge</h2>
        <form method="post" action="/api/admin/carriers" className="status-actions">
          <input type="hidden" name="action" value={c.active ? "archive" : "restore"} />
          <input type="hidden" name="id" value={c.id} />
          <button className="btn btn-quiet btn-sm" type="submit">
            {c.active ? "Archive this carrier" : "Restore this carrier"}
          </button>
        </form>
        {c.active && (
          <form method="post" action="/api/admin/carriers" className="ins-report">
            <input type="hidden" name="action" value="merge" />
            <input type="hidden" name="id" value={c.id} />
            <span className="small">This is a duplicate of</span>
            <select name="into" required defaultValue="">
              <option value="" disabled>
                Pick the carrier to keep
              </option>
              {all
                .filter((x) => x.id !== c.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
            <button className="btn btn-quiet btn-sm" type="submit">
              Merge into it
            </button>
          </form>
        )}
      </section>
      <section className="panel">
        <h2 className="section-title">History</h2>
        <ol className="ins-log">
          {history.map((h, i) => (
            <li key={i}>
              <span className="ins-log-when">{h.at}</span>
              <span>
                <strong>{h.action}</strong>
                {h.by ? ` · ${h.by}` : ""}
                {h.source ? ` · ${h.source}` : ""}
                {Object.keys(h.changes ?? {}).length > 0 && (
                  <span className="ins-log-notes">
                    {Object.entries(h.changes)
                      .map(([k, v]) =>
                        typeof v === "object" && v && "to" in v
                          ? `${k}: ${JSON.stringify((v as unknown as { from: unknown }).from)} → ${JSON.stringify((v as unknown as { to: unknown }).to)}`
                          : `${k}: ${JSON.stringify(v)}`,
                      )
                      .join("\n")}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </Shell>
  );
}
