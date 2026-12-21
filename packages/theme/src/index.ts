/** Brand settings a contractor can set. Anything missing falls back to the generic defaults. */
export type Branding = {
  companyName: string;
  tagline: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
};

export const DEFAULT_BRANDING: Branding = {
  companyName: "Your Roofing Company",
  tagline: "",
  logoUrl: null,
  primaryColor: "#2563EB",
  secondaryColor: "#1E293B",
};

/** Neutral slate UI palette used around the contractor's brand colors. */
export const NEUTRALS = {
  background: "#F8FAFC",
  surface: "#FFFFFF",
  border: "#E2E8F0",
  muted: "#64748B",
  text: "#334155",
  heading: "#0F172A",
} as const;

const HEX = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: string): boolean {
  return HEX.test(value);
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a #RRGGBB color. */
export function luminance(hex: string): number {
  if (!isHexColor(hex)) throw new Error(`Not a #RRGGBB color: ${hex}`);
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG contrast ratio between two colors, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Text color (white or near-black) that reads best on the given background. */
export function readableTextOn(background: string): "#FFFFFF" | "#0F172A" {
  return contrastRatio(background, "#FFFFFF") >= contrastRatio(background, "#0F172A") ? "#FFFFFF" : "#0F172A";
}

export type ColorWarning = { field: "primaryColor" | "secondaryColor"; message: string; ratio: number };

/**
 * Warnings to show when a contractor picks brand colors. Buttons and headers put
 * text on these colors, so each needs 4.5:1 against its best text color (WCAG AA).
 */
export function checkBrandColors(branding: Pick<Branding, "primaryColor" | "secondaryColor">): ColorWarning[] {
  const warnings: ColorWarning[] = [];
  for (const field of ["primaryColor", "secondaryColor"] as const) {
    const color = branding[field];
    if (!isHexColor(color)) {
      warnings.push({ field, message: "Use a color like #2563EB.", ratio: 0 });
      continue;
    }
    const ratio = contrastRatio(color, readableTextOn(color));
    if (ratio < 4.5) {
      warnings.push({
        field,
        ratio: Math.round(ratio * 100) / 100,
        message: "Text on this color will be hard to read. Pick a darker or lighter shade.",
      });
    }
  }
  return warnings;
}

/** Merge stored settings over the defaults, ignoring invalid colors. */
export function resolveBranding(stored: Partial<Branding> | null | undefined): Branding {
  const merged = { ...DEFAULT_BRANDING };
  if (!stored) return merged;
  if (stored.companyName?.trim()) merged.companyName = stored.companyName.trim();
  if (stored.tagline !== undefined) merged.tagline = stored.tagline.trim();
  if (stored.logoUrl !== undefined) merged.logoUrl = stored.logoUrl;
  if (stored.primaryColor && isHexColor(stored.primaryColor)) merged.primaryColor = stored.primaryColor.toUpperCase();
  if (stored.secondaryColor && isHexColor(stored.secondaryColor))
    merged.secondaryColor = stored.secondaryColor.toUpperCase();
  return merged;
}

/** CSS custom properties for the app shell, PDFs and email templates. */
export function brandCssVariables(branding: Branding): Record<string, string> {
  return {
    "--brand-primary": branding.primaryColor,
    "--brand-primary-text": readableTextOn(branding.primaryColor),
    "--brand-secondary": branding.secondaryColor,
    "--brand-secondary-text": readableTextOn(branding.secondaryColor),
    "--ui-background": NEUTRALS.background,
    "--ui-surface": NEUTRALS.surface,
    "--ui-border": NEUTRALS.border,
    "--ui-muted": NEUTRALS.muted,
    "--ui-text": NEUTRALS.text,
    "--ui-heading": NEUTRALS.heading,
  };
}
