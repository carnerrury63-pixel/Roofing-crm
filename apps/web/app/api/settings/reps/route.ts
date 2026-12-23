import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { addRep, removeRep } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? "").slice(0, 320);
  const url = new URL("/settings/pricing", request.url);
  url.hash = "reps";

  if (form.get("action") === "remove") {
    const id = field("id");
    if (UUID.test(id)) await inDivision(user, (tx) => removeRep(tx, id));
    url.searchParams.set("m", "rep_removed");
    return NextResponse.redirect(url, 303);
  }
  const supplierId = field("supplier");
  const result = await inDivision(user, (tx) =>
    UUID.test(supplierId)
      ? addRep(tx, {
          supplierId,
          name: field("name"),
          branch: field("branch"),
          email: field("email"),
          phone: field("phone"),
        })
      : Promise.resolve({ ok: false as const, errors: { supplierId: "Pick the supplier." } }),
  );
  if (result.ok) url.searchParams.set("m", "rep_added");
  else url.searchParams.set("err", Object.values(result.errors).join(" "));
  return NextResponse.redirect(url, 303);
}
