import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { saveCalendar } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "schedule.manage")) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const workDays = form.getAll("day").map((d) => Number(d));
  const problems = await inDivision(user, (tx) =>
    saveCalendar(
      tx,
      {
        workDays,
        jobsPerDay: Number(String(form.get("per_day") ?? "").trim()),
        leadDays: Number(String(form.get("lead") ?? "").trim()),
      },
      user.userId,
    ),
  );
  const url = new URL("/calendar", request.url);
  if (problems.length > 0) url.searchParams.set("p", JSON.stringify(problems));
  else url.searchParams.set("m", "saved");
  return NextResponse.redirect(url, 303);
}
