import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { formatPhone10, listCompanyCarriers, listDirectory, type CompanyCarrier } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const ROLES = {
  field_adjuster: "Field adjuster",
  desk_adjuster: "Desk adjuster",
  adjuster: "Adjuster",
  office: "Claims office",
  other: "Other",
} as const;

/** The nationwide carrier directory plus the company's own stars, private details, adjusters and local carriers. */
export default async function CarriersPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const q = (query.q ?? "").trim().toLowerCase();
  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => ({ mine: await listCompanyCarriers(tx), directory: await listDirectory(tx) })),
  ]);
  const errors = readErrors(query.e);
  const mineByDir = new Map(data.mine.filter((m) => m.directoryId).map((m) => [m.directoryId as string, m]));
  const shown = data.directory.filter(
    (d) =>
      !q ||
      d.name.toLowerCase().includes(q) ||
      d.altNames.some((a) => a.toLowerCase().includes(q)) ||
      d.legacyNames.some((a) => a.toLowerCase().includes(q)),
  );
  const saved: Record<string, string> = {
    saved: "Saved.",
    starred: "Added to your carriers.",
    unstarred: "Removed the star.",
    contact: "Contact added.",
    removed: "Carrier removed from your list.",
  };

  return (
    <Shell user={user} branding={branding} section="carriers" title="Insurance carriers">
      <p className="muted">
        Every RooferPrime company gets the nationwide carrier directory ({data.directory.length} carriers) with claims
        numbers and websites. Star the ones you use, add your own numbers, document emails, local office and adjusters.
        What you add here is private to your company.
      </p>
      {query.m && saved[query.m] && <p className="notice notice-ok">{saved[query.m]}</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {data.mine.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Your carriers</h2>
          <ul className="status-list">
            {data.mine.map((c) => (
              <MyCarrier key={c.id} c={c} />
            ))}
          </ul>
        </section>
      )}

      <section className="panel">
        <div className="panel-head">
          <h2 className="section-title">Nationwide directory</h2>
          <form action="/settings/carriers" className="carrier-find">
            <input name="q" defaultValue={query.q ?? ""} placeholder="Find a carrier" aria-label="Find a carrier" />
            <button className="btn btn-quiet btn-sm" type="submit">
              Find
            </button>
          </form>
        </div>
        <ul className="dir-list">
          {shown.map((d) => {
            const mine = mineByDir.get(d.id);
            return (
              <li key={d.id}>
                <span className="dir-name">
                  <strong>{d.name}</strong>
                  <small className="muted">
                    {d.claimsPhone ? formatPhone10(d.claimsPhone) : "No verified number"}
                    {d.claimsPhoneNote ? ` · ${d.claimsPhoneNote}` : ""}
                  </small>
                </span>
                <form method="post" action="/api/settings/carriers">
                  <input type="hidden" name="action" value={mine?.favorite ? "unstar" : "star"} />
                  <input type="hidden" name="id" value={d.id} />
                  <input
                    type="hidden"
                    name="next"
                    value={`/settings/carriers${q ? `?q=${encodeURIComponent(q)}` : ""}`}
                  />
                  <button className={`btn btn-sm ${mine?.favorite ? "btn-quiet" : "btn-quiet"}`} type="submit">
                    {mine?.favorite ? "★ Starred" : "☆ Star"}
                  </button>
                </form>
              </li>
            );
          })}
          {shown.length === 0 && <li className="muted">No carrier matches. Add it as a local carrier below.</li>}
        </ul>
      </section>

      <section className="panel">
        <h2 className="section-title">Add a local carrier</h2>
        <p className="small muted">For a carrier that isn&apos;t in the directory, like a small local mutual.</p>
        <form className="form-grid status-form" method="post" action="/api/settings/carriers">
          <input type="hidden" name="action" value="save" />
          <label>
            Carrier name
            <input name="name" required maxLength={80} placeholder="Middle Tennessee Mutual" />
          </label>
          <label>
            Claims phone
            <input name="phone" inputMode="tel" maxLength={30} placeholder="615-555-1234" />
          </label>
          <label>
            Claim documents email <small className="muted">only one you&apos;ve confirmed</small>
            <input name="email" type="email" maxLength={320} />
          </label>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit">
              Add carrier
            </button>
          </div>
        </form>
      </section>
    </Shell>
  );
}

function MyCarrier({ c }: { c: CompanyCarrier }) {
  return (
    <li>
      <details>
        <summary>
          <strong>
            {c.favorite ? "★ " : ""}
            {c.name}
          </strong>
          <span className="muted small">
            {c.claimsPhone
              ? `${formatPhone10(c.claimsPhone)} (yours)`
              : c.directoryPhone
                ? formatPhone10(c.directoryPhone)
                : "No claims number"}
            {c.directoryId ? "" : " · local carrier"}
            {c.contacts.length ? ` · ${c.contacts.length} contact${c.contacts.length === 1 ? "" : "s"}` : ""}
          </span>
        </summary>
        <form className="form-grid status-form" method="post" action="/api/settings/carriers">
          <input type="hidden" name="action" value="override" />
          <input type="hidden" name="id" value={c.id} />
          <label>
            Your claims phone <small className="muted">used instead of the directory&apos;s</small>
            <input
              name="phone"
              inputMode="tel"
              maxLength={30}
              defaultValue={c.claimsPhone ? formatPhone10(c.claimsPhone) : ""}
            />
          </label>
          <label>
            Menu steps or extension
            <input
              name="phone_note"
              maxLength={200}
              defaultValue={c.claimsPhoneNote ?? ""}
              placeholder="Option 2, then 4"
            />
          </label>
          <label>
            Claim documents email <small className="muted">only one you&apos;ve confirmed</small>
            <input
              name="docs_email"
              type="email"
              maxLength={320}
              defaultValue={c.documentationEmail ?? c.claimsEmail ?? ""}
            />
          </label>
          <label>
            Supplements email
            <input name="supplement_email" type="email" maxLength={320} defaultValue={c.supplementEmail ?? ""} />
          </label>
          <label>
            Claims website
            <input name="url" type="url" maxLength={300} defaultValue={c.claimsUrl ?? ""} placeholder="https://" />
          </label>
          <label>
            Local or regional claims office
            <input name="office" maxLength={300} defaultValue={c.localOffice ?? ""} />
          </label>
          <label className="span-2">
            Notes for your team
            <textarea name="notes" rows={2} maxLength={2000} defaultValue={c.notes ?? ""} />
          </label>
          <label className="check-inline">
            <input type="checkbox" name="favorite" defaultChecked={c.favorite} /> Starred (shows first in search)
          </label>
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" type="submit">
              Save
            </button>
          </div>
        </form>
        <h3 className="small">Preferred adjusters and contacts</h3>
        {c.contacts.length > 0 && (
          <ul className="tight small">
            {c.contacts.map((x) => (
              <li key={x.id}>
                <strong>{x.name}</strong> · {ROLES[x.role as keyof typeof ROLES] ?? x.role}
                {x.area ? ` · ${x.area}` : ""}
                {x.phone ? ` · ${formatPhone10(x.phone)}` : ""}
                {x.email ? ` · ${x.email}` : ""}{" "}
                <form method="post" action="/api/settings/carriers" className="inline-form">
                  <input type="hidden" name="action" value="contact_retire" />
                  <input type="hidden" name="id" value={x.id} />
                  <button className="link-btn" type="submit">
                    Remove
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <form className="form-grid status-form" method="post" action="/api/settings/carriers">
          <input type="hidden" name="action" value="contact" />
          <input type="hidden" name="id" value={c.id} />
          <label>
            Name
            <input name="name" required maxLength={80} />
          </label>
          <label>
            Role
            <select name="role" defaultValue="field_adjuster">
              {Object.entries(ROLES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Phone
            <input name="phone" inputMode="tel" maxLength={30} />
          </label>
          <label>
            Email
            <input name="email" type="email" maxLength={320} />
          </label>
          <label>
            Area
            <input name="area" maxLength={120} placeholder="Middle TN" />
          </label>
          <div className="form-actions">
            <button className="btn btn-quiet btn-sm" type="submit">
              Add contact
            </button>
          </div>
        </form>
        <form method="post" action="/api/settings/carriers" className="status-actions">
          <input type="hidden" name="action" value="retire" />
          <input type="hidden" name="id" value={c.id} />
          <button className="link-btn" type="submit">
            Remove from your carriers
          </button>
        </form>
      </details>
    </li>
  );
}
