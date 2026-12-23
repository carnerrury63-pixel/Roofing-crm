import { NextResponse } from "next/server";
import { setSessionDivision } from "@reroof/auth";
import {
  disableDivision,
  enableDivision,
  grantDivision,
  divisionEnabled,
  isDivision,
  revokeDivision,
  setCrossDivisionSearch,
} from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, db, friendlyError, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Owner only. Each change is written to the history by the division functions themselves. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (user.role !== "owner") return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const action = String(f.get("action") ?? "");
  const division = String(f.get("division") ?? "");
  const target = String(f.get("user") ?? "");
  const back = (q: Record<string, string>) => {
    const url = new URL("/settings/divisions", request.url);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  const base = { tenantId: user.tenantId, actorUserId: user.userId };
  try {
    if (action === "on" && isDivision(division) && !divisionEnabled(division)) {
      return back({ e: JSON.stringify(["That side of the business isn't available yet."]) });
    }
    if (action === "on" && isDivision(division)) {
      await enableDivision(db(), { ...base, division });
      // Stay in the division you were working in, instead of being asked to pick one.
      await setSessionDivision(db(), user, user.division);
      return back({ m: "on" });
    }
    if (action === "off" && isDivision(division)) {
      await disableDivision(db(), { ...base, division });
      return back({ m: "off" });
    }
    if (!UUID.test(target)) return back({ e: JSON.stringify(["Pick a person."]) });
    if (action === "grant" && isDivision(division)) {
      await grantDivision(db(), { ...base, userId: target, division });
      return back({ m: "saved" });
    }
    if (action === "revoke" && isDivision(division)) {
      // Nobody can lock themselves out of every division.
      if (target === user.userId && user.divisions.length <= 1) {
        return back({ e: JSON.stringify(["You need at least one division."]) });
      }
      await revokeDivision(db(), { ...base, userId: target, division });
      return back({ m: "saved" });
    }
    if (action === "search") {
      await setCrossDivisionSearch(db(), { ...base, userId: target, allowed: f.get("allowed") === "1" });
      return back({ m: "saved" });
    }
  } catch (e) {
    return back({ e: JSON.stringify([friendlyError(e, "That change couldn't be saved.")]) });
  }
  return new NextResponse("Bad request", { status: 400 });
}
