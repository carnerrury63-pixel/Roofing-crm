import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { saveSalesGoals } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** "$45,000" or "45000" to cents; blank to null; anything else to NaN (refused). */
function cents(v: FormDataEntryValue | null): number | null {
  const t = String(v ?? "").replace(/[$,\s]/g, "");
  if (t === "") return null;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : Number.NaN;
}

/** The owner sets the monthly sales goal for the company and each salesperson. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const reps: Record<string, number | null> = {};
  for (const [k, v] of f.entries()) {
    const m = /^rep_([0-9a-f-]{36})$/.exec(k);
    if (m?.[1]) reps[m[1]] = cents(v);
  }
  const problems = await inDivision(user, (tx) =>
    saveSalesGoals(tx, { companyCents: cents(f.get("company")), reps }, user.userId),
  );
  const url = new URL("/settings/goals", request.url);
  if (problems.length) url.searchParams.set("e", JSON.stringify(problems));
  else url.searchParams.set("m", "saved");
  return NextResponse.redirect(url, 303);
}
