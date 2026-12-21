import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  activePriceList,
  expiringPriceLists,
  getSendRules,
  importPriceList,
  parseCents,
  parseCsv,
  parsePriceListCsv,
  setSendRule,
  type Database,
} from "../src/index.js";

const SAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../data/sample-price-list.csv");

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let supplierA: string;
let sampleCsv: string;

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  sampleCsv = await readFile(SAMPLE, "utf8");
  const s = await db.withTenant(a.tenantId, (tx) =>
    tx.one<{ id: string }>("INSERT INTO suppliers (name) VALUES ('Sample Supply') RETURNING id"),
  );
  supplierA = s!.id;
});

afterAll(async () => drop());

describe("reading prices", () => {
  it("turns dollar text into exact cents", () => {
    expect(parseCents("35.00")).toBe(3500);
    expect(parseCents("0.29")).toBe(29);
    expect(parseCents("$1,234.5")).toBe(123_450);
    expect(parseCents("132")).toBe(13_200);
    expect(parseCents("1.005")).toBeNull();
    expect(parseCents("abc")).toBeNull();
    expect(parseCents("-5")).toBeNull();
  });

  it("reads quoted CSV fields with commas and doubled quotes", () => {
    expect(parseCsv('a,b\n14AC,"Alsco 1.5"" Drip, Almond",6.50\r\n')).toEqual([
      ["a", "b"],
      ["14AC", 'Alsco 1.5" Drip, Almond', "6.50"],
    ]);
  });

  it("reads the sample price list: 559 priced items, 6 left out for having no price", () => {
    const parsed = parsePriceListCsv(sampleCsv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.items).toHaveLength(559);
    expect(parsed.unpriced).toHaveLength(6);
    expect(parsed.items.find((i) => i.itemNumber === "50MIOSB716")).toEqual({
      itemNumber: "50MIOSB716",
      description: '7/16" 4 X 8 OSB',
      unitCents: 2200,
      uom: "SH",
      note: "",
    });
  });

  it("reports problems by line instead of guessing", () => {
    const parsed = parsePriceListCsv(
      "item_number,description,unit_price,uom\nA1,Thing,ten dollars,EA\nA2,Other,5.00,EA\nA2,Again,6.00,EA\n",
    );
    expect(parsed.errors).toEqual([
      { line: 2, message: 'Item A1: "ten dollars" isn\'t a price.' },
      { line: 4, message: "Item A2 is listed twice." },
    ]);
    expect(parsePriceListCsv("sku,price\nA,1\n").errors[0]?.message).toMatch(/Missing columns/);
  });
});

describe("price list versions", () => {
  it("imports a version and refuses a file with errors", async () => {
    const result = await db.withTenant(a.tenantId, (tx) =>
      importPriceList(tx, {
        supplierId: supplierA,
        name: "Sample price list (template)",
        effectiveFrom: "2026-11-02",
        effectiveTo: "2026-12-31",
        csv: sampleCsv,
        isSample: true,
      }),
    );
    expect(result.imported).toBe(559);
    expect(result.unpriced).toHaveLength(6);

    await expect(
      db.withTenant(a.tenantId, (tx) =>
        importPriceList(tx, {
          supplierId: supplierA,
          name: "Broken",
          effectiveFrom: "2027-01-01",
          effectiveTo: "2027-06-30",
          csv: "item_number,description,unit_price,uom\nA1,Thing,ten,EA\n",
        }),
      ),
    ).rejects.toThrow(/Fix the price list first. Line 2/);
  });

  it("uses the version in force on the job's date, and a renewal takes over when it starts", async () => {
    await db.withTenant(a.tenantId, (tx) =>
      importPriceList(tx, {
        supplierId: supplierA,
        name: "2027 renewal",
        effectiveFrom: "2026-12-15",
        effectiveTo: "2027-12-31",
        csv: "item_number,description,unit_price,uom\n50MIOSB716,7/16 OSB,23.50,SH\n",
      }),
    );
    const before = await db.withTenant(a.tenantId, (tx) => activePriceList(tx, supplierA, "2026-12-01"));
    const after = await db.withTenant(a.tenantId, (tx) => activePriceList(tx, supplierA, "2026-12-20"));
    expect(before?.name).toBe("Sample price list (template)");
    expect(before?.items.find((i) => i.itemNumber === "50MIOSB716")?.unitCents).toBe(2200);
    expect(after?.name).toBe("2027 renewal");
    expect(after?.items.find((i) => i.itemNumber === "50MIOSB716")?.unitCents).toBe(2350);
    expect(await db.withTenant(a.tenantId, (tx) => activePriceList(tx, supplierA, "2028-01-01"))).toBeNull();
  });

  it("flags lists about to expire that have no renewal loaded", async () => {
    const soon = await db.withTenant(a.tenantId, (tx) => expiringPriceLists(tx, "2027-12-10", 30));
    expect(soon.map((l) => l.name)).toEqual(["2027 renewal"]);
    const sampleRenewed = await db.withTenant(a.tenantId, (tx) => expiringPriceLists(tx, "2026-12-10", 30));
    expect(sampleRenewed).toEqual([]);
  });

  it("another contractor can't see or use these price lists or the supplier", async () => {
    const seen = await db.withTenant(b.tenantId, (tx) =>
      tx.query("SELECT 1 FROM price_lists UNION ALL SELECT 1 FROM price_list_items UNION ALL SELECT 1 FROM suppliers"),
    );
    expect(seen).toEqual([]);
    expect(await db.withTenant(b.tenantId, (tx) => activePriceList(tx, supplierA, "2026-12-01"))).toBeNull();
    await expect(
      db.withTenant(b.tenantId, (tx) =>
        importPriceList(tx, {
          supplierId: supplierA,
          name: "Sneaky",
          effectiveFrom: "2027-01-01",
          effectiveTo: "2027-02-01",
          csv: "item_number,description,unit_price,uom\nX,Y,1.00,EA\n",
        }),
      ),
    ).rejects.toThrow(/foreign key|row-level security/);
  });
});

describe("send switches", () => {
  it("start automatic and can be set to approve-first per message type", async () => {
    expect(await db.withTenant(a.tenantId, getSendRules)).toEqual({
      homeowner_install_dates: "auto",
      supplier_po: "auto",
      supplier_rep_notice: "auto",
      homeowner_invoice: "auto",
      carrier_completion: "auto",
    });
    await db.withTenant(a.tenantId, (tx) => setSendRule(tx, "supplier_po", "approve", a.ownerId));
    expect((await db.withTenant(a.tenantId, getSendRules)).supplier_po).toBe("approve");
    expect((await db.withTenant(b.tenantId, getSendRules)).supplier_po).toBe("auto");
  });
});
