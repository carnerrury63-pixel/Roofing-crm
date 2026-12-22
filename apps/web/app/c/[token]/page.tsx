import type { Metadata } from "next";
import { PRODUCT_NAME } from "@/lib/product";
import { t } from "@reroof/i18n";
import { BrandMark, brandStyle } from "@/lib/brand";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false }, referrer: "same-origin" };

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
};

/**
 * A crew member's sign-in link. Opening it does nothing by itself (text-message previews
 * open links too); the button does the sign-in. Shown in English and Spanish.
 */
export default async function CrewLinkPage({ params, searchParams }: Props) {
  const { token } = await params;
  const { e } = await searchParams;
  return (
    <main className="auth" style={brandStyle()}>
      <div className="auth-card">
        <div className="brand">
          <BrandMark />
          {PRODUCT_NAME}
        </div>
        <div>
          <h1>{t("en", "crew.signinTitle")}</h1>
          <p className="sub">{t("en", "crew.signinBody")}</p>
          <h1 lang="es" style={{ marginTop: 14 }}>
            {t("es", "crew.signinTitle")}
          </h1>
          <p className="sub" lang="es">
            {t("es", "crew.signinBody")}
          </p>
        </div>
        {e && (
          <p className="notice notice-error" role="alert">
            {t("en", "crew.linkExpired")}
            <br />
            <span lang="es">{t("es", "crew.linkExpired")}</span>
          </p>
        )}
        {!e && (
          <form className="stack" method="post" action="/api/auth/crew-link">
            <input type="hidden" name="token" value={token} />
            <button className="btn btn-primary" type="submit">
              {t("en", "crew.signinButton")} · {t("es", "crew.signinButton")}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
