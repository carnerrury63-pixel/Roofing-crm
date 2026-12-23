import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { blockDay, unblockDay } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "schedule.manage")) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const day = String(form.get("day") ?? "").slice(0, 10);
  const action = form.get("action") === "unblock" ? "unblock" : "block";
  const ok = await inDivision(user, async (tx) => {
    if (action === "unblock") {
      await unblockDay(tx, day);
      return true;
    }
    return blockDay(tx, day, String(form.get("reason") ?? ""));
  });
  const url = new URL("/calendar", request.url);
  if (ok) url.searchParams.set("m", action === "block" ? "blocked" : "unblocked");
  else url.searchParams.set("p", JSON.stringify(["Pick a day."]));
  return NextResponse.redirect(url, 303);
}
