import { NextResponse } from "next/server";
import { MAP_LAYERS, mapSquare, realTile, SHARP_FROM, type MapLayer } from "@reroof/roof";
import { mapFetch } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { layer: string; z: string; x: string; y: string };

/** One square of the government aerial photo or street map. Public pictures, so the hosting network keeps copies. */
export async function GET(_request: Request, { params }: { params: Promise<Params> }) {
  const user = await currentWorkingUser();
  if (user === null || !canvassOpenTo(user)) return new NextResponse("Not found", { status: 404 });
  const { layer, z, x, y } = await params;
  const tile = { z: Number(z), x: Number(x), y: Number(y) };
  if (
    !Object.hasOwn(MAP_LAYERS, layer) ||
    !realTile(tile, MAP_LAYERS[layer as MapLayer]) ||
    (layer === "satellite" && tile.z < SHARP_FROM)
  )
    return new NextResponse("Bad request", { status: 400 });
  try {
    const { bytes, type } = await mapSquare(mapFetch, layer as MapLayer, tile);
    return new NextResponse(new Uint8Array(bytes), {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=604800, s-maxage=2592000" },
    });
  } catch (e) {
    // eslint-disable-next-line no-console -- the only trace of why a square is missing
    console.error("canvass map square failed", layer, z, x, y, e instanceof Error ? e.message : e);
    return new NextResponse("Picture unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
