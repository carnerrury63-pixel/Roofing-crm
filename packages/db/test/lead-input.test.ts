import { describe, expect, it } from "vitest";
import { parseLeadForm } from "../src/index.js";

const good = {
  name: "  Pat   Rivera ",
  phone: "(615) 555-0142",
  email: "Pat@Example.com",
  street: "12 Oak St",
  city: "Nashville",
  state: "tn",
  zip: "37201",
  track: "retail",
  source: "Door knock",
  locale: "es",
  rep: "rep-1",
};

describe("new lead form", () => {
  it("cleans up a good lead", () => {
    const result = parseLeadForm(good, { repIds: ["rep-1"] });
    expect(result).toEqual({
      ok: true,
      lead: {
        customer: { name: "Pat Rivera", locale: "es", email: "pat@example.com", phone: "+16155550142" },
        property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
        track: "retail",
        source: "Door knock",
        salesRepId: "rep-1",
      },
    });
  });

  it("phone, email and salesperson are optional", () => {
    const result = parseLeadForm({ ...good, phone: "", email: "", rep: "" }, { repIds: [] });
    expect(result.ok && result.lead.customer).toEqual({ name: "Pat Rivera", locale: "es" });
  });

  it("says what to fix", () => {
    const result = parseLeadForm(
      { name: " ", phone: "123", email: "nope", street: "", city: "", state: "Tenn", zip: "372", rep: "someone-else" },
      { repIds: ["rep-1"] },
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && Object.keys(result.errors).sort()).toEqual(
      ["city", "email", "name", "phone", "rep", "state", "street", "track", "zip"].sort(),
    );
  });
});
