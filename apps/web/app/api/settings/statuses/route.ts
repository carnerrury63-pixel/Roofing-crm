import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { moveStatus, retireStatus, saveStatus } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const t = (k: string, max: number) => String(f.get(k) ?? "").slice(0, max);
  const id = t("id", 40);
  const back = (q: Record<string, string>) => {
    const url = new URL("/settings/statuses", request.url);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  switch (t("action", 10)) {
    case "save": {
      const result = await inDivision(user, (tx) =>
        saveStatus(
          tx,
          {
            ...(UUID.test(id) ? { id } : {}),
            label: t("label", 80),
            stage: t("stage", 40),
            checklist: t("checklist", 3000),
          },
          user.userId,
        ),
      );
      return result.ok ? back({ m: "saved" }) : back({ e: JSON.stringify(result.problems) });
    }
    case "retire":
      if (UUID.test(id)) await inDivision(user, (tx) => retireStatus(tx, id, user.userId));
      return back({ m: "retired" });
    case "up":
    case "down": {
      const dir = t("action", 10) === "up" ? "up" : "down";
      if (UUID.test(id)) await inDivision(user, (tx) => moveStatus(tx, id, dir));
      return back({});
    }
  }
  return new NextResponse("Bad request", { status: 400 });
}
