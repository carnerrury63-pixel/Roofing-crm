import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { markFieldNotesSeen } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!UUID.test(id) || !can(user.role, "jobs.progress")) return new NextResponse("Forbidden", { status: 403 });
  await inDivision(user, (tx) => markFieldNotesSeen(tx, id, user.userId));
  return NextResponse.redirect(new URL(`/jobs/${id}#field`, request.url), 303);
}
