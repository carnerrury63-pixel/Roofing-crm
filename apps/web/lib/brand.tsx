import { PRODUCT_ICON } from "@/lib/product";
import { brandCssVariables, DEFAULT_BRANDING, type Branding } from "@reroof/theme";

/** Inline CSS variables so every screen picks up the contractor's colors. */
export function brandStyle(branding: Branding = DEFAULT_BRANDING): React.CSSProperties {
  return brandCssVariables(branding) as React.CSSProperties;
}

export function BrandMark() {
  if (PRODUCT_ICON) {
    return (
      <span className="brand-mark brand-mark-img" aria-hidden="true">
        <img src={PRODUCT_ICON} alt="" width={32} height={32} />
      </span>
    );
  }
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ color: "var(--brand-primary-text)" }}
      >
        <path d="M3 11l9-7 9 7" />
        <path d="M5 10v10h14V10" />
      </svg>
    </span>
  );
}
