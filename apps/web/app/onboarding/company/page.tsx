import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getProfile } from "@reroof/db";
import { readErrors, SetupFrame } from "@/components/onboarding";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function CompanyStep({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const [branding, p] = await Promise.all([tenantBranding(user.tenantId), inDivision(user, (tx) => getProfile(tx))]);
  const phone = p.phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");

  return (
    <SetupFrame
      user={user}
      branding={branding}
      step="company"
      title="Your company"
      intro="This is how your company shows up everywhere: the app, presentations, homeowner pages and purchase orders."
      notice={query.m === "saved" ? "Saved." : null}
      errors={readErrors(query.e)}
    >
      <form className="panel form-grid" method="post" action="/api/onboarding/company" encType="multipart/form-data">
        <label className="span-2">
          Company name
          <input name="companyName" required maxLength={80} defaultValue={p.companyName} />
        </label>
        <div className="span-2 logo-row">
          {branding.logoUrl ? (
            // A logo the company uploaded; served from our own address.
            <img className="logo-preview" src={branding.logoUrl} alt="Your logo" />
          ) : (
            <span className="logo-empty">No logo yet</span>
          )}
          <label>
            Logo{" "}
            <span className="hint">PNG, JPEG or WebP, under 512 KB. A wide logo on a clear background looks best.</span>
            <input name="logo" type="file" accept="image/png,image/jpeg,image/webp" />
          </label>
          {branding.logoUrl && (
            <label className="check">
              <input type="checkbox" name="removeLogo" value="1" /> Remove the logo
            </label>
          )}
        </div>
        <label>
          Main color
          <input className="color" name="primaryColor" type="color" defaultValue={p.primaryColor} />
        </label>
        <label>
          Second color
          <input className="color" name="secondaryColor" type="color" defaultValue={p.secondaryColor} />
        </label>
        <h2 className="span-2 section-title">How customers reach you</h2>
        <label>
          Office phone
          <input name="phone" type="tel" maxLength={30} defaultValue={phone} />
        </label>
        <label>
          Office email
          <input name="email" type="email" maxLength={320} defaultValue={p.email} />
        </label>
        <label className="span-2">
          Website <span className="hint">optional</span>
          <input name="website" maxLength={200} defaultValue={p.website} placeholder="yourcompany.com" />
        </label>
        <label className="span-2">
          Office address
          <input name="street" maxLength={160} defaultValue={p.street} />
        </label>
        <label>
          City
          <input name="city" maxLength={80} defaultValue={p.city} />
        </label>
        <div className="pair">
          <label>
            State
            <input name="state" maxLength={2} defaultValue={p.state} style={{ textTransform: "uppercase" }} />
          </label>
          <label>
            ZIP
            <input name="zip" inputMode="numeric" maxLength={5} defaultValue={p.zip} />
          </label>
        </div>
        <h2 className="span-2 section-title">About the business</h2>
        <label>
          Year you started
          <input
            name="foundedYear"
            inputMode="numeric"
            maxLength={4}
            defaultValue={p.foundedYear ?? ""}
            placeholder="2008"
          />
        </label>
        <label>
          Where you work <span className="hint">cities, counties or regions</span>
          <input name="serviceAreas" maxLength={300} defaultValue={p.serviceAreas} placeholder="Middle Tennessee" />
        </label>
        <label className="span-2">
          License and insurance numbers <span className="hint">shown on agreements and the guarantee page</span>
          <input name="licenses" maxLength={300} defaultValue={p.licenses} placeholder="TN Contractor #…" />
        </label>
        <div className="span-2 form-actions">
          <button className="btn btn-primary btn-sm" type="submit">
            Save
          </button>
        </div>
      </form>
    </SetupFrame>
  );
}
