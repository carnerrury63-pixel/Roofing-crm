import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { suggestJobs } from "@reroof/db";
import { STAGE_LABELS, type Stage } from "@reroof/workflow";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The drop-down under search boxes: matching customers and their jobs, only ones this person may open. */
export async function GET(request: Request) {
  const user = await currentWorkingUser();
  if (user === null || user.role === "crew") return NextResponse.json({ items: [] }, { status: 401 });
  const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 100);
  const items = await inDivision(user, (tx) =>
    suggestJobs(tx, { term: q, ...(can(user.role, "jobs.view_all") ? {} : { onlyRepId: user.userId }) }),
  );
  return NextResponse.json(
    {
      items: items.map((i) => ({
        ...i,
        stageLabel: STAGE_LABELS[i.stage as Stage] ?? i.stage,
        phone: i.phone ? i.phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3") : null,
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
