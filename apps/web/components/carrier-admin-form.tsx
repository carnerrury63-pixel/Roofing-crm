import type { DirectoryCarrier } from "@reroof/db";

const fmt = (d: string | null) =>
  d && /^\d{10}$/.test(d) ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : (d ?? "");

/** Every field of a directory carrier. Leave a field blank when it isn't verified; nothing is guessed. */
export function CarrierAdminForm({ c }: { c?: DirectoryCarrier }) {
  const field = (
    name: string,
    label: string,
    value: string,
    opts: { type?: string; wide?: boolean; hint?: string } = {},
  ) => (
    <label className={opts.wide ? "span-2" : undefined}>
      {label} {opts.hint && <small className="muted">{opts.hint}</small>}
      {opts.type === "textarea" ? (
        <textarea name={name} rows={3} maxLength={2000} defaultValue={value} />
      ) : (
        <input
          name={name}
          type={opts.type ?? "text"}
          maxLength={opts.type === "url" ? 300 : 320}
          defaultValue={value}
        />
      )}
    </label>
  );
  return (
    <form className="form-grid ins-form" method="post" action="/api/admin/carriers">
      <input type="hidden" name="action" value="save" />
      {c && <input type="hidden" name="id" value={c.id} />}
      {field("displayName", "Display name", c?.name ?? "")}
      {field("slug", "Short id", c?.slug ?? "", { hint: "e.g. state-farm" })}
      {field("legalName", "Legal company name", c?.legalName ?? "")}
      {field("parentCompany", "Parent company", c?.parent ?? "")}
      {field("altNames", "Other names and abbreviations", (c?.altNames ?? []).join(" | "), { hint: "separate with |" })}
      {field("legacyNames", "Old names", (c?.legacyNames ?? []).join(" | "))}
      {field("naicCode", "NAIC code", c?.naicCode ?? "", { hint: "only if verified" })}
      {field("states", "States served", (c?.states ?? []).join(" | "), { hint: "TN | KY" })}
      {field("claimsPhone", "Homeowners claims phone", fmt(c?.claimsPhone ?? null))}
      {field("claimsPhoneNote", "Menu steps or extension", c?.claimsPhoneNote ?? "")}
      {field("existingClaimsPhone", "Existing claims phone", fmt(c?.existingClaimsPhone ?? null))}
      {field("customerServicePhone", "Customer service phone", fmt(c?.customerServicePhone ?? null))}
      {field("claimsFax", "Claims fax", fmt(c?.claimsFax ?? null))}
      {field("newClaimEmail", "New claim reporting email", c?.newClaimEmail ?? "", {
        type: "email",
        hint: "never used for documents",
      })}
      {field("existingClaimEmail", "Existing claim email", c?.existingClaimEmail ?? "", { type: "email" })}
      {field("documentationEmail", "Claim documents email", c?.documentationEmail ?? "", { type: "email" })}
      {field("supplementEmail", "Supplements email", c?.supplementEmail ?? "", { type: "email" })}
      {field("cocEmail", "Certificate of completion email", c?.cocEmail ?? "", { type: "email" })}
      {field("claimsUrl", "Claims website", c?.claimsUrl ?? "", { type: "url" })}
      {field("portalUrl", "Claims portal", c?.portalUrl ?? "", { type: "url" })}
      {field("mailingAddress", "Claims mailing address", c?.mailingAddress ?? "", { wide: true })}
      {field("hours", "Claims hours", c?.hours ?? "")}
      {field("instructions", "Special instructions", c?.instructions ?? "", { type: "textarea", wide: true })}
      {field("sourceUrl", "Official source link", c?.sourceUrl ?? "", { type: "url" })}
      {field("sourceNote", "Source note", c?.sourceNote ?? "")}
      {field("verifiedOn", "Last verified", c?.verifiedOn ?? "", { type: "date" })}
      <label>
        Status
        <select name="verificationStatus" defaultValue={c?.verificationStatus ?? "unverified"}>
          <option value="verified">Verified (needs source and date)</option>
          <option value="researched">Researched, due a recheck</option>
          <option value="needs_review">Needs review</option>
          <option value="unverified">Unverified</option>
        </select>
      </label>
      <div className="form-actions">
        <button className="btn btn-primary" type="submit">
          {c ? "Save carrier" : "Add carrier"}
        </button>
      </div>
    </form>
  );
}
