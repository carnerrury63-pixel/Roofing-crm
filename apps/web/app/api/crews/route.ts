import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import {
  createCrewSigninLink,
  CREW_LINK_HOURS,
  inviteCrewMember,
  removeCrewMember,
  retireCrew,
  saveCrew,
} from "@reroof/db";
import { linkPage } from "@/lib/link-page";
import { UUID } from "@/lib/jobs";
import { appUrl, currentWorkingUser, db, friendlyError, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "crew.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const t = (k: string, max = 200) => String(f.get(k) ?? "").slice(0, max);
  const back = (q: Record<string, string>) => {
    const url = new URL("/crews", request.url);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  const crewId = t("crew", 40);

  switch (t("action", 20)) {
    case "save": {
      const result = await inDivision(user, (tx) =>
        saveCrew(
          tx,
          {
            ...(UUID.test(crewId) ? { id: crewId } : {}),
            name: t("name", 80),
            isSubcontractor: f.get("sub") !== "no",
            phone: t("phone", 30),
            coiExpiresOn: t("coi", 10),
            notes: t("notes", 500),
          },
          user.userId,
        ),
      );
      return result.ok ? back({ m: "saved" }) : back({ e: JSON.stringify(result.problems) });
    }
    case "retire":
      if (UUID.test(crewId)) await inDivision(user, (tx) => retireCrew(tx, crewId));
      return back({ m: "retired" });
    case "member": {
      if (!UUID.test(crewId)) return back({ e: JSON.stringify(["Pick the crew."]) });
      try {
        // A crew can only be one of this division's: inDivision checks it exists here first.
        const ok = await inDivision(user, (tx) => tx.one("SELECT 1 FROM crews WHERE id = $1 AND active", [crewId]));
        if (ok === null) return back({ e: JSON.stringify(["That crew wasn't found."]) });
        await inviteCrewMember(db(), {
          tenantId: user.tenantId,
          crewId,
          name: t("name", 80),
          phone: t("phone", 30),
          isLead: f.get("lead") === "1",
          locale: f.get("locale") === "es" ? "es" : "en",
          invitedBy: user.userId,
        });
        return back({ m: "member" });
      } catch (e) {
        return back({ e: JSON.stringify([friendlyError(e, "That person couldn't be added.")]) });
      }
    }
    case "link": {
      const member = t("user", 40);
      if (!UUID.test(crewId) || !UUID.test(member)) return back({ e: JSON.stringify(["Pick the crew member."]) });
      // Only someone on one of this division's crews.
      const onCrew = await inDivision(user, (tx) =>
        tx.one("SELECT 1 FROM crew_members WHERE crew_id = $1 AND user_id = $2", [crewId, member]),
      );
      if (onCrew === null) return back({ e: JSON.stringify(["That crew member wasn't found."]) });
      try {
        const link = await createCrewSigninLink(db(), {
          tenantId: user.tenantId,
          userId: member,
          createdBy: user.userId,
          baseUrl: appUrl(request),
        });
        return linkPage({
          title: `Sign-in link for ${link.name}`,
          body: `Text this link to ${link.name}. It works once, for ${CREW_LINK_HOURS / 24} days, and keeps their phone signed in for 30 days. It opens in English and Spanish. Making a new link stops any older one.`,
          url: link.url,
          back: { href: "/crews", label: "Back to crews" },
        });
      } catch (e) {
        return back({ e: JSON.stringify([friendlyError(e, "The link couldn't be made.")]) });
      }
    }
    case "remove-member": {
      const member = t("user", 40);
      if (UUID.test(crewId) && UUID.test(member)) await inDivision(user, (tx) => removeCrewMember(tx, crewId, member));
      return back({ m: "removed" });
    }
  }
  return new NextResponse("Bad request", { status: 400 });
}
