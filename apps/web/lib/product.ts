import { can, type Role } from "@reroof/auth";

/**
 * The software's name and mark on screens, browser tabs and home screens. The Generations copy
 * (its own branch) sets its own here; updates merged from main leave this file alone.
 */
export const PRODUCT_NAME = "RooferPrime";
export const PRODUCT_TAGLINE: string | null = "Built for roofers. Engineered for growth.";
/** Square mark (public/), or null to use the plain house mark. */
export const PRODUCT_ICON: string | null = "/rooferprime-icon.svg";
export const PRODUCT_APPLE_ICON: string | null = "/rooferprime-icon-180.png";
/** Full wordmark for dark and light screens, or null to show the mark and name. */
export const PRODUCT_LOGO: { dark: string; light: string } | null = {
  dark: "/rooferprime-logo-dark.svg",
  light: "/rooferprime-logo-light.svg",
};

/**
 * A site that serves one company shows that company's logo on the sign-in page without a link.
 * RooferPrime serves many companies, so its sign-in looks like RooferPrime unless opened from a company's own link.
 */
export const SINGLE_COMPANY_SITE = false;

/** Whether people can pick Light, Gray or Dark. A branded copy with one fixed look turns this off. */
export const THEME_CHOICE = true;

/**
 * Automatic roof measurement is in testing. Platform admins see it; companies don't until this
 * server sets ROOF_SCAN_ENABLED=on, which waits for the field checks in docs/roof-engine.md.
 */
export function roofScanOpenTo(user: { isPlatformAdmin: boolean }): boolean {
  return user.isPlatformAdmin || process.env.ROOF_SCAN_ENABLED === "on";
}

/**
 * PrimeCanvas (door knocking) is in testing. Platform admins see it; a company does once platform staff turn it
 * on for them in Platform admin → Companies. Roofing only.
 */
export function canvassOpenTo(user: {
  isPlatformAdmin: boolean;
  features: readonly string[];
  division: string | null;
  role: Role;
}): boolean {
  return (
    user.division === "roofing" &&
    can(user.role, "canvass.use") &&
    (user.isPlatformAdmin || user.features.includes("prime_canvas"))
  );
}
