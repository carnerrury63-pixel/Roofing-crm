import { describe, expect, it } from "vitest";
import { addressesIn, mapSquare, realTile, tileEdges, toMercator, type Fetch } from "../src/index.js";

const tile = { z: 16, x: 17017, y: 25745 };
const edges = tileEdges(tile);
const mid: [number, number] = [(edges[0] + edges[2]) / 2, (edges[1] + edges[3]) / 2];
const row = (n: number, unit = "", dx = 0) => ({
  attributes: { Add_Number: n, AddNo_Full: String(n), StNam_Full: "OAK RIDGE DR", Unit: unit, Post_City: "MOUNT JULIET", State: "TN", Zip_Code: "37122" },
  geometry: { x: mid[0] + dx, y: mid[1] },
}); // prettier-ignore
const answer =
  (features: unknown[]): Fetch =>
  async () =>
    new Response(JSON.stringify({ features }));

describe("listed homes", () => {
  it("gives whole addresses in plain writing", async () => {
    const homes = await addressesIn(answer([row(101)]), edges);
    expect(homes).toHaveLength(1);
    expect(homes?.[0]).toMatchObject({ street: "101 Oak Ridge Dr", city: "Mount Juliet", state: "TN", zip: "37122" });
  });
  it("keeps both halves of a duplex, and shows an apartment building once", async () => {
    const duplex = await addressesIn(answer([row(101, "A"), row(101, "B")]), edges);
    expect(duplex?.map((h) => h.street)).toEqual(["101 Oak Ridge Dr Unit A", "101 Oak Ridge Dr Unit B"]);
    const flats = await addressesIn(answer([..."ABCDEFGH"].map((u) => row(200, u))), edges);
    expect(flats?.map((h) => h.street)).toEqual(["200 Oak Ridge Dr"]);
  });
  it("skips homes past the edge, so squares side by side never show one twice", async () => {
    expect(await addressesIn(answer([row(5, "", edges[2] - mid[0])]), edges)).toEqual([]);
  });
  it("says there's no list, instead of no homes, outside the states it covers", async () => {
    const [x, y] = toMercator({ lon: -98, lat: 32 });
    expect(await addressesIn(answer([]), [x, y, x + 500, y + 500])).toBeNull();
  });
  it("reports a refusal instead of showing an empty street", async () => {
    await expect(addressesIn(async () => new Response('{"error":{"code":400}}'), edges)).rejects.toThrow(/refused/);
  });
});

describe("map squares", () => {
  it("only accepts real squares and real pictures", async () => {
    expect(realTile(tile, 17)).toBe(true);
    for (const bad of [
      { z: 18, x: 1, y: 1 },
      { z: 2, x: 4, y: 0 },
      { z: 3, x: -1, y: 0 },
      { z: 3, x: 0.5, y: 0 },
    ])
      expect(realTile(bad, 17)).toBe(false);
    await expect(mapSquare(async () => new Response("<html>"), "satellite", tile)).rejects.toThrow(/no picture/);
    const jpg = await mapSquare(async () => new Response(new Uint8Array([0xff, 0xd8, 1])), "satellite", tile);
    expect(jpg.type).toBe("image/jpeg");
    let asked = "";
    const spy: Fetch = async (u) => ((asked = u), new Response(new Uint8Array([0xff, 0xd8, 1])));
    await mapSquare(spy, "photo", tile);
    expect(asked).toContain("USGSImageryOnly/MapServer/tile/16/25745/17017");
  });
});
