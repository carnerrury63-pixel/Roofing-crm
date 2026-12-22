import { NextResponse } from "next/server";
import { setSessionDivision } from "@reroof/auth";
import { isDivision } from "@reroof/db";
import {
  currentUser,
  db,
  LAST_DIVISION_COOKIE,
  LAST_DIVISION_COOKIE_OPTIONS,
  safeNext,
  sameOrigin,
} from "@/lib/server";

export const dynamic = "force-dynamic";

/** Switches the signed-in session into a division, then goes to `next` (same site only). */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);

  const form = await request.formData();
  const division = String(form.get("division") ?? "");
  const next = safeNext(form.get("next"));
  if (!isDivision(division) || !user.divisions.some((d) => d.division === division)) {
    return NextResponse.redirect(new URL("/divisions?e=denied", request.url), 303);
  }
  await setSessionDivision(db(), user, division);
  const response = NextResponse.redirect(new URL(next, request.url), 303);
  response.cookies.set(LAST_DIVISION_COOKIE, division, LAST_DIVISION_COOKIE_OPTIONS);
  return response;
}
