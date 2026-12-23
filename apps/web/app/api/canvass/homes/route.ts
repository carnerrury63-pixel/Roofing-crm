import { NextResponse } from "next/server";
import { addressesIn, HOMES_ZOOM, realTile, RoofDataError, tileEdges } from "@reroof/roof";
import { badRequest, mapFetch, mayUseMap, notFound } from "@/lib/canvass";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Listed homes in one map square, from the state's public 911 address list. Addresses only, never who lives there. */
export async function GET(request: Request) {
  if (!(await mayUseMap())) return notFound();
  const q = new URL(request.url).searchParams;
  const tile = { z: HOMES_ZOOM, x: Number(q.get("x") ?? NaN), y: Number(q.get("y") ?? NaN) };
  if (!realTile(tile, HOMES_ZOOM)) return badRequest("Bad request");
  try {
    const homes = await addressesIn(mapFetch, tileEdges(tile));
    return NextResponse.json(
      { listed: homes !== null, homes: homes ?? [] },
      { headers: { "Cache-Control": "public, max-age=86400, s-maxage=604800" } },
    );
  } catch (e) {
    const error = e instanceof RoofDataError ? e.message : "House numbers didn't load.";
    return NextResponse.json({ error }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
