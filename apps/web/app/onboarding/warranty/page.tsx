import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getPresentationContent } from "@reroof/db";
import { readErrors, SetupFrame } from "@/components/onboarding";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function WarrantyStep({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const [branding, content] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => getPresentationContent(tx)),
  ]);
  return (
    <SetupFrame
      user={user}
      branding={branding}
      step="warranty"
      title="Warranty"
      intro="What you stand behind. This shows on the Guarantees page of your presentation."
      notice={query.m === "saved" ? "Saved." : null}
      errors={readErrors(query.e)}
    >
      <form className="panel form-grid" method="post" action="/api/onboarding/warranty">
        <label>
          Workmanship warranty, in years
          <input name="years" inputMode="numeric" maxLength={3} required defaultValue={content.workmanshipYears} />
        </label>
        <span />
        <label className="span-2">
          What it covers and how to use it
          <textarea name="workmanshipText" rows={4} maxLength={600} defaultValue={content.workmanshipText} />
        </label>
        <label className="span-2">
          How you explain the two layers (manufacturer and you)
          <textarea name="manufacturerText" rows={3} maxLength={400} defaultValue={content.manufacturerText} />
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
