import { brandStyle } from "@/lib/brand";
import type { CompanyBranding } from "@/lib/server";

/** The phone-first frame for crew screens: company colors, logo, nothing else. */
export function CrewFrame({ branding, children }: { branding: CompanyBranding; children: React.ReactNode }) {
  return (
    <main className="crew-app" style={brandStyle(branding)}>
      {branding.logoUrl && <img className="crew-logo" src={branding.logoUrl} alt={branding.companyName} />}
      {children}
    </main>
  );
}
