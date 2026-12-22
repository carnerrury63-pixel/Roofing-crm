import { linkPage } from "@/lib/link-page";
import { NextResponse } from "next/server";
import { createPasswordSetupLink } from "@reroof/auth";
import {
  activateOwner,
  createTenant,
  divisionEnabled,
  hasPassword,
  isDivision,
  saveLogo,
  type Division,
} from "@reroof/db";
import { checkBrandColors, isHexColor } from "@reroof/theme";
import { appUrl, currentWorkingUser, db, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

/** Platform staff add a contractor company: its owner, sides, colors and logo. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null || !user.isPlatformAdmin) return new NextResponse("Not found", { status: 404 });

  const form = await request.formData();
  const text = (k: string, max: number) =>
    String(form.get(k) ?? "")
      .trim()
      .slice(0, max);
  const company = text("company", 120);
  const slug = text("slug", 48).toLowerCase();
  const ownerName = text("ownerName", 120);
  const ownerEmail = text("ownerEmail", 320).toLowerCase();
  const primary = text("primary", 7);
  const secondary = text("secondary", 7);
  const divisions = (form.getAll("division").map(String).filter(isDivision) as Division[]).filter(divisionEnabled);
  const logo = form.get("logo");

  const problems: string[] = [];
  if (!company) problems.push("Add the company name.");
  if (!SLUG.test(slug)) problems.push("The short web name can only use lowercase letters, numbers and dashes.");
  if (!ownerName) problems.push("Add the owner's name.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ownerEmail)) problems.push("Add the owner's email.");
  if (!isHexColor(primary) || !isHexColor(secondary)) problems.push("Pick both colors.");
  if (divisions.length === 0) problems.push("Pick at least one side of the business.");
  for (const w of isHexColor(primary) && isHexColor(secondary)
    ? checkBrandColors({ primaryColor: primary, secondaryColor: secondary })
    : []) {
    problems.push(`${w.field === "primaryColor" ? "Main" : "Second"} color: ${w.message}`);
  }
  const back = new URL("/admin", request.url);
  if (problems.length > 0) {
    back.searchParams.set("e", JSON.stringify(problems));
    return NextResponse.redirect(back, 303);
  }

  let created: { tenantId: string; ownerId: string };
  try {
    created = await createTenant(db(), {
      slug,
      companyName: company,
      owner: { email: ownerEmail, name: ownerName },
      divisions,
      createdBy: user.userId,
    });
  } catch {
    back.searchParams.set("e", JSON.stringify(["That short web name is taken. Try another."]));
    return NextResponse.redirect(back, 303);
  }
  const logoProblem = await db().withTenant(created.tenantId, async (tx) => {
    await tx.query(
      "UPDATE tenant_settings SET primary_color = $1, secondary_color = $2, is_sample = false, updated_at = now()",
      [primary.toUpperCase(), secondary.toUpperCase()],
    );
    if (logo instanceof File && logo.size > 0) return saveLogo(tx, new Uint8Array(await logo.arrayBuffer()));
    return null;
  });

  const existing = await hasPassword(db(), ownerEmail);
  back.searchParams.set("m", "created");
  back.searchParams.set("name", company);
  if (logoProblem) back.searchParams.set("e", JSON.stringify([`Logo not saved: ${logoProblem}`]));
  if (existing) {
    await activateOwner(db(), created.tenantId, existing.userId);
    return NextResponse.redirect(back, 303);
  }
  // The password link is shown on a page, never put in a web address (addresses end up in logs).
  const link = await createPasswordSetupLink(db(), { userId: created.ownerId, baseUrl: appUrl(request) });
  return linkPage({
    title: `${company} is set up`,
    body: `Send this link to ${ownerName}. It works once, for 24 hours, and lets them choose their password.${
      logoProblem ? ` The logo wasn't saved: ${logoProblem}` : ""
    }`,
    url: link.url,
    back: { href: "/admin", label: "Back to companies" },
  });
}
