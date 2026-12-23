import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { isRestorable, restoreDefaults } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Puts one settings section back to the defaults a new company starts with (owners only). */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const section = String(form.get("section") ?? "");
  const url = new URL("/settings/company", request.url);
  if (!isRestorable(section) || form.get("confirm") !== "yes") {
    url.searchParams.set("e", JSON.stringify(["Tick the box to confirm, then restore."]));
    return NextResponse.redirect(url, 303);
  }
  const problems = await inDivision(user, (tx) => restoreDefaults(tx, section, user.userId));
  if (problems.length) url.searchParams.set("e", JSON.stringify(problems));
  else url.searchParams.set("m", `restored-${section}`);
  return NextResponse.redirect(url, 303);
}
