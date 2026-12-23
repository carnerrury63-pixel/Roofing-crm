import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { archiveTerritory, listTerritories, parseRing, saveTerritory } from "@reroof/db";
import { addressesBetween } from "@reroof/roof";
import { insideRing } from "@reroof/workflow";
import { badRequest, mapFetch, notFound, smallJson } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A manager saves a drawn territory and who works it, or takes one off the map. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return badRequest("Forbidden", 403);
  const user = await currentWorkingUser();
  if (user === null) return badRequest("Sign in again first.", 401);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!canvassOpenTo(user) || !can(user.role, "canvass.manage")) return notFound();
  const body = await smallJson(request);
  if (!body) return badRequest("Bad request");
  const list = () => inDivision(user, (tx) => listTerritories(tx));
  if (body.action === "remove") {
    const problem = await inDivision(user, (tx) => archiveTerritory(tx, String(body.id ?? ""), user.userId));
    return problem ? badRequest(problem, 422) : NextResponse.json({ territories: await list() });
  }
  const ring = parseRing(body.ring);
  if (typeof ring === "string") return badRequest(ring, 422);
  // How many homes are inside, when the public list covers the place and answers. Unknown is saved as unknown.
  const [lons, lats] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
  const homes = await addressesBetween(
    mapFetch,
    Math.min(...lons),
    Math.min(...lats),
    Math.max(...lons),
    Math.max(...lats),
    3,
  ).catch(() => null);
  const result = await inDivision(user, (tx) =>
    saveTerritory(
      tx,
      {
        ...(body.id ? { id: String(body.id) } : {}),
        name: String(body.name ?? ""),
        ring,
        people: Array.isArray(body.people) ? body.people.map(String).slice(0, 200) : [],
        knownDoors: homes ? homes.filter((h) => insideRing(ring, h.lon, h.lat)).length : null,
      },
      user.userId,
    ),
  );
  if (!result.ok) return badRequest(result.problem, 422);
  return NextResponse.json({ id: result.id, overlaps: result.overlaps, territories: await list() });
}
