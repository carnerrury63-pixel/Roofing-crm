import { InstallSteps } from "@/components/install-hint";
import { Shell } from "@/components/shell";
import { requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

/** How to put the app on a phone's home screen, for iPhone and Android. */
export default async function InstallPage() {
  const user = await requireUser();
  const branding = await tenantBranding(user.tenantId);
  return (
    <Shell user={user} branding={branding} section="more" title="Put the app on your phone">
      <section className="panel">
        <p className="muted">
          There&apos;s nothing to download or buy. Add the icon once and it opens full screen, like any other app.
          Everyone on your team can do this on their own phone.
        </p>
        <h2 className="section-title">iPhone or iPad</h2>
        <InstallSteps phone="iphone" />
        <h2 className="section-title">Android</h2>
        <InstallSteps phone="android" />
      </section>
    </Shell>
  );
}
