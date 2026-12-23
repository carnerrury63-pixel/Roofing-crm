import { PRODUCT_ICON, PRODUCT_LOGO, PRODUCT_NAME } from "@/lib/product";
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

/** The full product wordmark (dark or light to match the screen), or the mark and name when there's none. */
export function ProductLogo({ className = "product-logo" }: { className?: string }) {
  if (!PRODUCT_LOGO) {
    return (
      <div className="brand">
        <BrandMark />
        {PRODUCT_NAME}
      </div>
    );
  }
  return (
    <span className={className}>
      <img className="logo-on-dark" src={PRODUCT_LOGO.dark} alt={PRODUCT_NAME} height={36} />
      <img className="logo-on-light" src={PRODUCT_LOGO.light} alt="" height={36} />
    </span>
  );
}
