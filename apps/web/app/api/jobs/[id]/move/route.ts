import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { STAGE_LABELS, type Stage } from "@reroof/workflow";
import { UUID } from "@/lib/jobs";
import { moveJob } from "@/lib/move";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Moves a job to its next stage, only if the stage's gate allows it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });

  const form = await request.formData();
  const to = String(form.get("to") ?? "") as Stage;
  const from = String(form.get("from") ?? "");
  const back = (query: string) => NextResponse.redirect(new URL(`/jobs/${id}?${query}`, request.url), 303);
  if (!(to in STAGE_LABELS)) return back("m=unknown");

  const override = form.has("override") ? String(form.get("override") ?? "").slice(0, 300) : undefined;
  const outcome = await inDivision(user, (tx) =>
    moveJob(tx, user, {
      jobId: id,
      from,
      to,
      appUrl: appUrl(request),
      ...(override === undefined ? {} : { override }),
    }),
  );
  switch (outcome.kind) {
    case "missing":
      return new NextResponse("Not found", { status: 404 });
    case "stale":
      return back("m=stale");
    case "blocked":
      return back(`m=blocked&to=${to}&p=${encodeURIComponent(JSON.stringify(outcome.problems))}`);
    case "moved":
      return back(`m=${outcome.overridden ? "overridden" : "moved"}&to=${to}`);
  }
}
