import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { listCarriers } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function CarriersPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const [branding, carriers] = await Promise.all([tenantBranding(user.tenantId), inDivision(user, listCarriers)]);
  const errors = readErrors(query.e);
  return (
    <Shell user={user} branding={branding} section="carriers" title="Insurance carriers">
      <p className="muted">
        The carriers you work with and the email each one uses for claim paperwork. Certificates of completion go to
        this address, with the claim number in the subject line.
      </p>
      {query.m === "saved" && <p className="notice notice-ok">Carrier saved.</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <section className="panel">
        <h2 className="section-title">Add a carrier</h2>
        <CarrierForm />
      </section>
      {carriers.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Your carriers</h2>
          <ul className="status-list">
            {carriers.map((c) => (
              <li key={c.id}>
                <details>
                  <summary>
                    <strong>{c.name}</strong>
                    <span className={c.claimsEmail ? "muted small" : "small status-wait"}>
                      {c.claimsEmail ?? "No claims email yet"}
                    </span>
                  </summary>
                  <CarrierForm carrier={c} />
                  <form method="post" action="/api/settings/carriers" className="status-actions">
                    <input type="hidden" name="action" value="retire" />
                    <input type="hidden" name="id" value={c.id} />
                    <button className="link-btn" type="submit">
                      Remove
                    </button>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  );
}

function CarrierForm({ carrier }: { carrier?: { id: string; name: string; claimsEmail: string | null } }) {
  return (
    <form className="form-grid status-form" method="post" action="/api/settings/carriers">
      <input type="hidden" name="action" value="save" />
      {carrier && <input type="hidden" name="id" value={carrier.id} />}
      <label>
        Carrier name
        <input name="name" required maxLength={80} defaultValue={carrier?.name ?? ""} placeholder="State Farm" />
      </label>
      <label>
        Claims email
        <input
          name="email"
          type="email"
          maxLength={320}
          defaultValue={carrier?.claimsEmail ?? ""}
          placeholder="claims@carrier.com"
        />
      </label>
      <div className="form-actions span-2">
        <button className="btn btn-primary btn-sm" type="submit">
          {carrier ? "Save changes" : "Add carrier"}
        </button>
      </div>
    </form>
  );
}
