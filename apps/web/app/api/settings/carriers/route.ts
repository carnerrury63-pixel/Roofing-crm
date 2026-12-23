import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import {
  retireCarrier,
  retireCarrierContact,
  saveCarrier,
  saveCarrierContact,
  saveCarrierOverride,
  starCarrier,
} from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, safeNext, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * The company's carriers: star a directory carrier, add its own private numbers, emails, office and
 * notes, add preferred adjusters, or add and remove local carriers. The shared directory isn't changed here.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const t = (k: string, max = 320) => String(f.get(k) ?? "").slice(0, max);
  const id = t("id", 40);
  const action = t("action", 20);
  const next = f.get("next") ? safeNext(f.get("next")) : "/settings/carriers";
  const back = (q: Record<string, string>) => {
    const url = new URL(next, request.url);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  const done = (problems: string[], m: string) =>
    problems.length ? back({ e: JSON.stringify(problems) }) : back({ m });

  if (action === "retire") {
    if (UUID.test(id)) await inDivision(user, (tx) => retireCarrier(tx, id));
    return back({ m: "removed" });
  }
  if (action === "star" || action === "unstar") {
    const p = UUID.test(id)
      ? await inDivision(user, (tx) => starCarrier(tx, id, action === "star"))
      : "That carrier wasn't found.";
    return done(p ? [p] : [], action === "star" ? "starred" : "unstarred");
  }
  if (action === "override") {
    if (!UUID.test(id)) return done(["That carrier wasn't found."], "");
    const p = await inDivision(user, (tx) =>
      saveCarrierOverride(tx, id, {
        claimsPhone: t("phone", 30),
        claimsPhoneNote: t("phone_note", 200),
        documentationEmail: t("docs_email"),
        supplementEmail: t("supplement_email"),
        claimsUrl: t("url", 300),
        localOffice: t("office", 300),
        notes: t("notes", 2000),
        favorite: f.get("favorite") === "on",
      }),
    );
    return done(p, "saved");
  }
  if (action === "contact") {
    const p = await inDivision(user, (tx) =>
      saveCarrierContact(tx, {
        carrierId: id,
        name: t("name", 80),
        role: t("role", 20),
        phone: t("phone", 30),
        email: t("email"),
        area: t("area", 120),
      }),
    );
    return done(p, "contact");
  }
  if (action === "contact_retire") {
    await inDivision(user, (tx) => retireCarrierContact(tx, id));
    return back({ m: "saved" });
  }
  // A local carrier (not in the nationwide directory).
  const r = await inDivision(user, async (tx) => {
    const saved = await saveCarrier(tx, {
      ...(UUID.test(id) ? { id } : {}),
      name: t("name", 100),
      claimsEmail: t("email"),
    });
    if (saved.ok && t("phone", 30)) {
      const p = await saveCarrierOverride(tx, saved.id, { claimsPhone: t("phone", 30), favorite: true });
      if (p.length) return { ok: false as const, problems: p };
    }
    return saved;
  });
  return r.ok ? back({ m: "saved" }) : back({ e: JSON.stringify(r.problems) });
}
