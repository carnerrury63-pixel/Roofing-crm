import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { saveAgreementTerms } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The owner's agreement terms. Agreements already written up keep the terms they were made with. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const problem = await inDivision(user, (tx) =>
    saveAgreementTerms(tx, String(f.get("terms") ?? "").slice(0, 21000), user.userId),
  );
  const url = new URL("/settings/agreement", request.url);
  if (problem) url.searchParams.set("e", JSON.stringify([problem]));
  else url.searchParams.set("m", "saved");
  return NextResponse.redirect(url, 303);
}
