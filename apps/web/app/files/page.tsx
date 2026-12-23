import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { FILE_CATEGORIES, FILE_CATEGORY_LABELS, fileLookFromType, fileSize, searchJobFiles } from "@reroof/db";
import { Shell } from "@/components/shell";
import { badge } from "@/lib/files";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

const PAGE = 50;

/** Every file kept on the company's jobs, newest first: find a scope, contract or permit by customer, address or name. */
export default async function FilesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  if (!can(user.role, "jobs.edit")) redirect("/");
  const q = await searchParams;
  const term = (q.q ?? "").slice(0, 100);
  const type = q.type ?? "";
  const page = Math.max(0, Math.min(200, Number.parseInt(q.page ?? "0", 10) || 0));
  const [branding, timeZone, found] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => {
      const r = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
      return r?.time_zone ?? "America/Chicago";
    }),
    inDivision(user, (tx) =>
      searchJobFiles(tx, {
        term,
        category: type,
        onlyRep: can(user.role, "jobs.view_all") ? null : user.userId,
        limit: PAGE,
        offset: page * PAGE,
      }),
    ),
  ]);
  const day = (d: Date) =>
    new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone }).format(d);
  const link = (p: number) => {
    const u = new URLSearchParams();
    if (term) u.set("q", term);
    if (type) u.set("type", type);
    if (p) u.set("page", String(p));
    const s = u.toString();
    return s ? `/files?${s}` : "/files";
  };
  return (
    <Shell user={user} branding={branding} section="files" title="Files">
      <p className="muted">
        {can(user.role, "jobs.view_all") ? "Every file kept on your company's jobs." : "Every file kept on your jobs."}{" "}
        Add files from a job&apos;s Files section.
      </p>
      <form className="files-search" method="get" action="/files" role="search">
        <input
          type="search"
          name="q"
          defaultValue={term}
          placeholder="Customer, address, job # or file name"
          aria-label="Search files"
        />
        <select name="type" defaultValue={type} aria-label="Type of file">
          <option value="">All types</option>
          {FILE_CATEGORIES.map((k) => (
            <option key={k} value={k}>
              {FILE_CATEGORY_LABELS[k]}
            </option>
          ))}
        </select>
        <button className="btn btn-primary">Search</button>
      </form>
      <section className="panel">
        {found.hits.length === 0 ? (
          <p className="muted">{term || type ? "No files match." : "No files yet."}</p>
        ) : (
          <ul className="files-list">
            {found.hits.map((f) => {
              const look = fileLookFromType(f.contentType, f.name);
              return (
                <li key={f.id} className="files-item">
                  <span className="files-kind" aria-hidden="true">
                    {badge(look.label)}
                  </span>
                  <div className="files-main">
                    <a
                      className="files-name"
                      href={`/api/files/${f.id}${look.opens ? "" : "?download=1"}`}
                      target={look.opens ? "_blank" : undefined}
                      rel="noopener"
                    >
                      {f.name}
                    </a>
                    <span className="muted small">
                      {FILE_CATEGORY_LABELS[f.category]} · {look.label} · {fileSize(f.sizeBytes)} · {day(f.createdAt)}
                      {f.uploadedByName ? ` · ${f.uploadedByName}` : ""}
                    </span>
                    <a className="small files-job" href={`/jobs/${f.jobId}#files`}>
                      {f.customerName} · {f.street}, {f.city}
                      {f.jobNumber ? ` · #${f.jobNumber}` : ""}
                    </a>
                  </div>
                  <div className="files-actions">
                    <a className="btn btn-quiet btn-sm" href={`/api/files/${f.id}?download=1`}>
                      Download
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {(page > 0 || found.more) && (
          <p className="files-pages">
            {page > 0 && <a href={link(page - 1)}>Newer</a>}
            {found.more && <a href={link(page + 1)}>Older</a>}
          </p>
        )}
      </section>
    </Shell>
  );
}
