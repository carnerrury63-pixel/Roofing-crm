import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { saveCustomField, setCustomFieldActive } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;

/** The owner adds, renames, reorders, or turns off the company's own job fields. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const action = String(f.get("action") ?? "save");
  const id = String(f.get("id") ?? "");
  const problem = await inDivision(user, (tx) => {
    if (action === "off" || action === "on") {
      if (!UUID.test(id)) return Promise.resolve("That field wasn't found.");
      return setCustomFieldActive(tx, id, action === "on", user.userId);
    }
    return saveCustomField(
      tx,
      {
        id: UUID.test(id) ? id : null,
        label: String(f.get("label") ?? ""),
        kind: String(f.get("kind") ?? ""),
        choices: String(f.get("choices") ?? "").slice(0, 3000),
        sort: Number(f.get("sort") ?? 0),
      },
      user.userId,
    );
  });
  const url = new URL("/settings/fields", request.url);
  if (problem) url.searchParams.set("e", JSON.stringify([problem]));
  else url.searchParams.set("m", action);
  return NextResponse.redirect(url, 303);
}
