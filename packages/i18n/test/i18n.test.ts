import { describe, expect, it } from "vitest";
import { allKeys, LOCALES, placeholders, smsSegmentLimit, t } from "../src/index.js";

describe("translations", () => {
  it("every message exists and is filled in, in English and Spanish", () => {
    for (const locale of LOCALES) {
      for (const key of allKeys()) {
        expect(t(locale, key).trim().length, `${locale} ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("Spanish uses the same placeholders as English", () => {
    for (const key of allKeys()) {
      expect(placeholders("es", key), key).toEqual(placeholders("en", key));
    }
  });

  it("fills placeholders and leaves unknown ones visible", () => {
    expect(t("es", "sms.code", { company: "Acme Roofing", code: "482913" })).toBe(
      "Acme Roofing: tu codigo para entrar es 482913. Vence en 10 minutos.",
    );
    expect(t("en", "sms.code", { company: "Acme Roofing" })).toContain("{code}");
  });

  it("the sign-in text fits in one text message in both languages, even with a long company name", () => {
    const company = "Northwest Arkansas Roofing & Exteriors";
    for (const locale of LOCALES) {
      const text = t(locale, "sms.code", { company, code: "482913" });
      expect(text.length, locale).toBeLessThanOrEqual(smsSegmentLimit(text));
    }
  });

  it("knows which letters force the shorter text limit", () => {
    expect(smsSegmentLimit("codigo ñ ¿ é")).toBe(160);
    expect(smsSegmentLimit("código")).toBe(70);
  });
});
