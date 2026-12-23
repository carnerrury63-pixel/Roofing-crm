import { NextResponse } from "next/server";
import { doorHistory } from "@reroof/db";
import { notFound } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Every visit to one door. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentWorkingUser();
  if (user === null || !canvassOpenTo(user)) return notFound();
  const { id } = await params;
  const visits = await inDivision(user, (tx) => doorHistory(tx, id));
  return NextResponse.json({ visits }, { headers: { "Cache-Control": "no-store" } });
}
