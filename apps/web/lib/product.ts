import { can, type Role } from "@reroof/auth";

/**
 * The software's name and mark on screens, browser tabs and home screens. The Generations copy
 * (its own branch) sets its own here; updates merged from main leave this file alone.
 */
export const PRODUCT_NAME = "Generations Roofing & Restoration";
export const PRODUCT_TAGLINE: string | null = null;
/** Generations shows the company's own logo, not the RooferPrime icon. */
export const PRODUCT_ICON: string | null = "/generations-icon-192.png";
export const PRODUCT_APPLE_ICON: string | null = "/generations-icon-180.png";
export const PRODUCT_LOGO: { dark: string; light: string } | null = null;

/** A site that serves one company shows that company's logo on the sign-in page without a link. */
export const SINGLE_COMPANY_SITE = true;

/** Generations keeps its own fixed look. */
export const THEME_CHOICE = false;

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
