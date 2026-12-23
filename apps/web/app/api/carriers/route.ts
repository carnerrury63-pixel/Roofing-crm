import { NextResponse } from "next/server";
import { searchCarriers } from "@reroof/db";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Carrier search for the Insurance box: the shared directory plus the company's own carriers. */
export async function GET(request: Request) {
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ hits: [] }, { status: 401 });
  const term = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 80);
  const hits = await inDivision(user, (tx) => searchCarriers(tx, term, term ? 12 : 30));
  return NextResponse.json({ hits }, { headers: { "Cache-Control": "no-store" } });
}
