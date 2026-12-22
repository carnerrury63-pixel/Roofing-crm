/**
 * The software's name and mark on screens, browser tabs and home screens. The Generations copy
 * (its own branch) sets its own here; updates merged from main leave this file alone.
 */
export const PRODUCT_NAME = "AllsetIQ";
/** Square mark (public/), or null to use the plain house mark. */
export const PRODUCT_ICON: string | null = "/allsetiq-icon.svg";
export const PRODUCT_APPLE_ICON: string | null = "/allsetiq-icon-180.png";

/**
 * A site that serves one company shows that company's logo on the sign-in page without a link.
 * AllsetIQ serves many companies, so its sign-in looks like AllsetIQ unless opened from a company's own link.
 */
export const SINGLE_COMPANY_SITE = false;
