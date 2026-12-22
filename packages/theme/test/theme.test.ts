import { describe, expect, it } from "vitest";
import {
  brandCssVariables,
  checkBrandColors,
  contrastRatio,
  DEFAULT_BRANDING,
  readableTextOn,
  resolveBranding,
} from "../src/index.js";

describe("default branding", () => {
  it("is generic: placeholder name, no logo, RooferPrime blue and navy", () => {
    expect(DEFAULT_BRANDING).toEqual({
      companyName: "Your Roofing Company",
      tagline: "",
      logoUrl: null,
      primaryColor: "#2563EB",
      secondaryColor: "#14233B",
    });
  });

  it("passes its own contrast check", () => {
    expect(checkBrandColors(DEFAULT_BRANDING)).toEqual([]);
  });
});

describe("contrast", () => {
  it("matches known WCAG values", () => {
    expect(contrastRatio("#FFFFFF", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
    expect(contrastRatio("#2563EB", "#FFFFFF")).toBeCloseTo(5.17, 1);
  });

  it("picks dark text on light colors and white text on dark colors", () => {
    expect(readableTextOn("#FDE047")).toBe("#0F172A");
    expect(readableTextOn("#1E293B")).toBe("#FFFFFF");
  });

  it("warns when a chosen color is hard to read on", () => {
    const warnings = checkBrandColors({ primaryColor: "#777777", secondaryColor: "#1E293B" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.field).toBe("primaryColor");
    expect(warnings[0]?.ratio).toBeLessThan(4.5);
  });

  it("rejects values that are not colors", () => {
    expect(checkBrandColors({ primaryColor: "blue", secondaryColor: "#1E293B" })[0]?.field).toBe("primaryColor");
  });
});

describe("resolving a tenant's branding", () => {
  it("falls back to defaults and ignores invalid colors", () => {
    expect(resolveBranding({ companyName: "  ", primaryColor: "red", secondaryColor: "#0f766e" })).toEqual({
      ...DEFAULT_BRANDING,
      secondaryColor: "#0F766E",
    });
  });

  it("exposes CSS variables with readable text colors", () => {
    const vars = brandCssVariables(resolveBranding({ primaryColor: "#FDE047" }));
    expect(vars["--brand-primary"]).toBe("#FDE047");
    expect(vars["--brand-primary-text"]).toBe("#0F172A");
  });
});
