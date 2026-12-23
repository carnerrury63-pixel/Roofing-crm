import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { CHECKLIST_KINDS, saveChecklist, type ChecklistKind } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The owner writes the company's inspection or install checklist, one item per line. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const kind = String(f.get("kind") ?? "") as ChecklistKind;
  const url = new URL("/settings/checklists", request.url);
  if (!CHECKLIST_KINDS.includes(kind)) return NextResponse.redirect(url, 303);
  const lines = String(f.get("items") ?? "")
    .slice(0, 10_000)
    .split(/\r?\n/);
  const problem = await inDivision(user, (tx) => saveChecklist(tx, { kind, lines, actorUserId: user.userId }));
  url.searchParams.set(problem ? "e" : "m", problem ? JSON.stringify([problem]) : kind);
  url.hash = kind;
  return NextResponse.redirect(url, 303);
}
