import { NextResponse } from "next/server";
import { findAddress, RoofDataError } from "@reroof/roof";
import { badRequest, mapFetch, notFound } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Finds an address on the map. The address is sent in the body, so it stays out of web addresses and logs. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return badRequest("Forbidden", 403);
  const user = await currentWorkingUser();
  if (user === null || !canvassOpenTo(user)) return notFound();
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  const address = (await request.text()).trim().slice(0, 200);
  if (address.length < 5) return badRequest("Type a street address with the city or ZIP.");
  try {
    const { lon, lat, matched } = await findAddress(mapFetch, address);
    return NextResponse.json({ lon, lat, matched });
  } catch (e) {
    return badRequest(
      e instanceof RoofDataError && /wasn't found/.test(e.message)
        ? "That address wasn't found. Add the city or ZIP."
        : "The address lookup didn't answer. Try again in a minute.",
      502,
    );
  }
}
