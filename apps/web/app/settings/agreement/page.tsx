import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getAgreementTerms } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

/** The terms printed on every agreement the homeowner signs. */
export default async function AgreementSettingsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/more");
  const query = await searchParams;
  const { terms, isDefault } = await inDivision(user, (tx) => getAgreementTerms(tx));
  const branding = await tenantBranding(user.tenantId);
  const errors = readErrors(query.e);
  return (
    <Shell user={user} branding={branding} section="company" title="Agreement terms">
      <p className="muted">
        These terms go on every agreement your homeowners sign in the CRM, under the work and price. An agreement keeps
        the terms it was written up with, so changing them here never changes a signed one.
      </p>
      <p className="notice notice-warn">
        {isDefault ? "These are plain starter terms. " : ""}Have your lawyer read and approve your terms before you use
        them with customers. Cancellation rights and warranty wording differ by state.
      </p>
      {query.m === "saved" && <p className="notice notice-ok">Terms saved. New agreements use them.</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.join(" ")}
        </div>
      )}
      <form className="stack" method="post" action="/api/settings/agreement">
        <label>
          Terms (a blank line starts a new paragraph)
          <textarea name="terms" rows={24} maxLength={20000} defaultValue={terms} className="terms-box" />
        </label>
        <div className="form-actions">
          <button className="btn btn-primary" type="submit">
            Save terms
          </button>
        </div>
      </form>
    </Shell>
  );
}
