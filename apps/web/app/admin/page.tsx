import { notFound } from "next/navigation";
import { divisionEnabled, listCompanies } from "@reroof/db";
import { Shell } from "@/components/shell";
import { db, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Query = { m?: string; e?: string; name?: string };

/** Platform staff only: every contractor company, add a new one, or open one to set it up. */
export default async function AdminPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireUser();
  if (!user.isPlatformAdmin) notFound();
  const query = await searchParams;
  const [companies, branding] = await Promise.all([listCompanies(db()), tenantBranding(user.tenantId)]);
  const errors = (() => {
    try {
      return query.e ? (JSON.parse(query.e) as string[]) : [];
    } catch {
      return [];
    }
  })();

  return (
    <Shell user={user} branding={branding} section="more" title="Companies">
      {query.m === "created" && (
        <div className="notice notice-ok">
          {query.name ?? "The company"} is set up. The owner already has a password, so they can sign in now and pick
          it.
        </div>
      )}
      {query.m === "seats" && <div className="notice notice-ok">Office logins saved.</div>}
      {errors.length > 0 && (
        <div className="notice notice-error">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="panel">
        <h2 className="section-title">Companies</h2>
        <ul className="company-list">
          {companies.map((c) => (
            <li key={c.id}>
              <div>
                <strong>{c.companyName}</strong>
                <span className="muted small"> · {c.owners.join(", ") || "no owner yet"}</span>
                <form className="seat-form" method="post" action="/api/admin/seats">
                  <input type="hidden" name="tenant" value={c.id} />
                  <label className="small muted">
                    Office logins {c.seatsUsed} of
                    <input
                      name="seats"
                      type="number"
                      min={Math.max(1, c.seatsUsed)}
                      max={5000}
                      defaultValue={c.seats}
                      aria-label={`Office logins for ${c.companyName}`}
                    />
                  </label>
                  <button className="btn btn-sm" type="submit">
                    Save
                  </button>
                </form>
              </div>
              {c.id === user.tenantId ? (
                <span className="muted small">You're in this one</span>
              ) : (
                <form method="post" action="/api/admin/open">
                  <input type="hidden" name="tenant" value={c.id} />
                  <button className="btn btn-sm btn-primary" type="submit">
                    Open
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2 className="section-title">Add a company</h2>
        <form className="form-grid" method="post" action="/api/admin/companies" encType="multipart/form-data">
          <label>
            Company name
            <input name="company" required maxLength={120} />
          </label>
          <label>
            Short web name
            <span className="muted small">lowercase and dashes, like generations</span>
            <input name="slug" required maxLength={48} pattern="[a-z0-9][a-z0-9-]*[a-z0-9]" />
          </label>
          <label>
            Owner's name
            <input name="ownerName" required maxLength={120} />
          </label>
          <label>
            Owner's email
            <input name="ownerEmail" type="email" required maxLength={320} />
          </label>
          <label>
            Main color
            <input name="primary" type="color" defaultValue="#2563EB" />
          </label>
          <label>
            Second color
            <input name="secondary" type="color" defaultValue="#0A0A0B" />
          </label>
          <fieldset className="checks">
            <legend>Sides of the business</legend>
            <label>
              <input type="checkbox" name="division" value="roofing" defaultChecked /> Roofing
            </label>
            {divisionEnabled("restoration") && (
              <label>
                <input type="checkbox" name="division" value="restoration" /> Restoration
              </label>
            )}
          </fieldset>
          <label>
            Logo
            <span className="muted small">optional · PNG, JPEG or WebP under 512 KB</span>
            <input name="logo" type="file" accept="image/png,image/jpeg,image/webp" />
          </label>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit">
              Add company
            </button>
          </div>
        </form>
      </section>
    </Shell>
  );
}
