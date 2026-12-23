import { redirect } from "next/navigation";
import { THEME_CHOICE } from "@/lib/product";
import { cookies } from "next/headers";
import { Shell } from "@/components/shell";
import { ThemePicker } from "@/components/theme-picker";
import { requireUser, tenantBranding } from "@/lib/server";
import { isTheme, THEME_COOKIE } from "@/lib/theme-choice";

export const dynamic = "force-dynamic";

/** Each person picks how the app looks on this phone or computer. */
export default async function AppearancePage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (!THEME_CHOICE) redirect("/more");
  const branding = await tenantBranding(user.tenantId);
  const saved = (await cookies()).get(THEME_COOKIE)?.value;
  const current = isTheme(saved) ? saved : "auto";
  const { m } = await searchParams;

  return (
    <Shell user={user} branding={branding} section="more" title="Appearance">
      <section className="panel">
        <p className="muted">Pick how the app looks. This only changes it for you, on this phone or computer.</p>
        {m === "saved" && <p className="notice notice-ok">Saved.</p>}
        <form className="stack" method="post" action="/api/appearance">
          <ThemePicker current={current} />
          <button className="btn btn-primary" type="submit">
            Save
          </button>
        </form>
      </section>
    </Shell>
  );
}
