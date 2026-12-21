import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getPresentationContent, getProfile, MANUFACTURERS, shingleOptions } from "@reroof/db";
import { readErrors, SetupFrame } from "@/components/onboarding";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function ProductsStep({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => ({
      profile: await getProfile(tx),
      content: await getPresentationContent(tx),
      options: await shingleOptions(tx),
    })),
  ]);
  const { profile, content, options } = data;
  const known = new Set<string>(MANUFACTURERS);
  const other = profile.manufacturers.find((m) => !known.has(m)) ?? "";

  return (
    <SetupFrame
      user={user}
      branding={branding}
      step="products"
      title="Manufacturers and products"
      intro="What you install, and what homeowners should know about each option you offer."
      notice={query.m === "saved" ? "Saved." : null}
      errors={readErrors(query.e)}
    >
      <form className="story-form" method="post" action="/api/onboarding/products">
        <section className="panel">
          <h2 className="section-title">Which manufacturers do you install?</h2>
          <div className="seg-field">
            {MANUFACTURERS.map((m) => (
              <label key={m} className="seg-option">
                <input
                  type="checkbox"
                  name="manufacturer"
                  value={m}
                  defaultChecked={profile.manufacturers.includes(m)}
                />
                {m}
              </label>
            ))}
          </div>
          <label>
            Another manufacturer <span className="hint">optional</span>
            <input name="otherManufacturer" maxLength={60} defaultValue={other} />
          </label>
          <label>
            Certifications <span className="hint">only ones you currently hold; shown to homeowners</span>
            <input
              name="certifications"
              maxLength={300}
              defaultValue={profile.certifications}
              placeholder="e.g. GAF Master Elite, Owens Corning Platinum Preferred"
            />
          </label>
        </section>

        <section className="panel">
          <h2 className="section-title">Your shingle options</h2>
          {options.length === 0 ? (
            <p className="muted">
              Set up your options on the <a href="/settings/pricing">Pricing</a> page first, then come back to describe
              them.
            </p>
          ) : (
            <div className="option-setup">
              {options.map((o, i) => {
                const d = content.optionDetails[o.key];
                return (
                  <fieldset key={o.key} className="option-box">
                    <legend>
                      Option {i + 1}: {o.label}
                    </legend>
                    <label>
                      One line about it
                      <input name={`subtitle_${o.key}`} maxLength={120} defaultValue={d?.subtitle ?? ""} />
                    </label>
                    <label>
                      Highlights{" "}
                      <span className="hint">one per line, up to 6; stick to what the manufacturer states</span>
                      <textarea
                        name={`highlights_${o.key}`}
                        rows={5}
                        maxLength={1200}
                        defaultValue={(d?.highlights ?? []).join("\n")}
                      />
                    </label>
                    <label className="check">
                      <input
                        type="radio"
                        name="recommended"
                        value={o.key}
                        defaultChecked={content.recommendedOption === o.key}
                      />
                      Mark as Recommended
                    </label>
                  </fieldset>
                );
              })}
              <label className="check">
                <input type="radio" name="recommended" value="" defaultChecked={content.recommendedOption === ""} />
                Don&apos;t mark either as recommended
              </label>
            </div>
          )}
          <label>
            Fine print under the options
            <input name="optionsNote" maxLength={300} defaultValue={content.optionsNote} />
          </label>
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" type="submit">
              Save
            </button>
          </div>
        </section>
      </form>
    </SetupFrame>
  );
}
