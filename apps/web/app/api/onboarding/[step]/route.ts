import { NextResponse } from "next/server";
import { can, createPasswordSetupLink } from "@reroof/auth";
import {
  composeStory,
  getProfile,
  inviteTeamMember,
  markStep,
  removeLogo,
  saveCompany,
  saveLogo,
  savePresentationContent,
  saveProducts,
  saveStory,
  shingleOptions,
  STORY_QUESTIONS,
  updateTeamMember,
  type CompanyFields,
} from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { appUrl, currentWorkingUser, db, inDivision, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const text = (form: FormData, k: string, max = 2000) => String(form.get(k) ?? "").slice(0, max);
const lines = (raw: string, max: number) =>
  raw
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-•*]\s*/, ""))
    .filter(Boolean)
    .slice(0, max);

export async function POST(request: Request, { params }: { params: Promise<{ step: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const { step } = await params;
  const needed = step === "team" || step === "team-update" ? "users.manage" : "settings.manage";
  if (!can(user.role, needed)) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const page = step === "team-update" ? "team" : step;
  const back = (query: Record<string, string>) => {
    const url = new URL(`/onboarding/${page}`, request.url);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  const thisYear = new Date().getFullYear();

  switch (step) {
    case "company": {
      const fields: CompanyFields = {
        companyName: text(form, "companyName", 120),
        phone: text(form, "phone", 30),
        email: text(form, "email", 320),
        website: text(form, "website", 200),
        street: text(form, "street", 160),
        city: text(form, "city", 80),
        state: text(form, "state", 20),
        zip: text(form, "zip", 10),
        foundedYear: text(form, "foundedYear", 4),
        serviceAreas: text(form, "serviceAreas", 300),
        licenses: text(form, "licenses", 300),
        primaryColor: text(form, "primaryColor", 7),
        secondaryColor: text(form, "secondaryColor", 7),
      };
      const file = form.get("logo");
      const problems = await inDivision(user, async (tx) => {
        const errors = await saveCompany(tx, fields, { thisYear, actorUserId: user.userId });
        const list = Object.values(errors);
        if (form.get("removeLogo") === "1") await removeLogo(tx);
        else if (file instanceof File && file.size > 0) {
          const problem = await saveLogo(tx, new Uint8Array(await file.arrayBuffer()));
          if (problem) list.push(problem);
        }
        return list;
      });
      return problems.length ? back({ e: JSON.stringify(problems) }) : back({ m: "saved" });
    }

    case "story": {
      const answers: Record<string, string> = {};
      for (const q of STORY_QUESTIONS) answers[q.id] = text(form, `q_${q.id}`, 1500);
      const compose = form.get("action") === "compose";
      await inDivision(user, async (tx) => {
        let page1 = text(form, "page1", 4000);
        let page2 = text(form, "page2", 4000);
        if (compose) {
          const profile = await getProfile(tx);
          ({ page1, page2 } = composeStory(answers, {
            companyName: profile.companyName,
            foundedYear: profile.foundedYear,
            serviceAreas: profile.serviceAreas,
            thisYear,
          }));
        }
        await saveStory(tx, { answers, page1, page2 }, user.userId);
        const whyPoints = [0, 1, 2, 3, 4, 5]
          .map((i) => ({
            title: text(form, `why_title_${i}`, 80).trim(),
            body: text(form, `why_body_${i}`, 300).trim(),
          }))
          .filter((p) => p.title && p.body);
        await savePresentationContent(
          tx,
          {
            whyTitle: text(form, "whyTitle", 120),
            promise: text(form, "promise", 400),
            ...(whyPoints.length > 0 ? { whyPoints } : {}),
          },
          user.userId,
        );
      });
      return back({ m: compose ? "composed" : "saved" });
    }

    case "products": {
      const manufacturers = form.getAll("manufacturer").map((m) => String(m).slice(0, 60));
      const other = text(form, "otherManufacturer", 60).trim();
      if (other) manufacturers.push(other);
      await inDivision(user, async (tx) => {
        await saveProducts(tx, { manufacturers, certifications: text(form, "certifications", 300) });
        const options = await shingleOptions(tx);
        const optionDetails: Record<string, { subtitle: string; highlights: string[] }> = {};
        for (const o of options) {
          optionDetails[o.key] = {
            subtitle: text(form, `subtitle_${o.key}`, 120).trim(),
            highlights: lines(text(form, `highlights_${o.key}`, 1200), 6),
          };
        }
        const recommended = text(form, "recommended", 40);
        await savePresentationContent(
          tx,
          {
            optionDetails,
            recommendedOption: options.some((o) => o.key === recommended) ? recommended : "",
            optionsNote: text(form, "optionsNote", 300),
          },
          user.userId,
        );
        await markStep(tx, "products", user.userId);
      });
      return back({ m: "saved" });
    }

    case "warranty": {
      const years = Number(text(form, "years", 3));
      if (!Number.isInteger(years) || years < 0 || years > 100) {
        return back({ e: JSON.stringify(["Enter the workmanship warranty in whole years, like 10."]) });
      }
      await inDivision(user, async (tx) => {
        await savePresentationContent(
          tx,
          {
            workmanshipYears: years,
            workmanshipText: text(form, "workmanshipText", 600),
            manufacturerText: text(form, "manufacturerText", 400),
          },
          user.userId,
        );
        await markStep(tx, "warranty", user.userId);
      });
      return back({ m: "saved" });
    }

    case "financing": {
      const offered = form.get("offered") === "yes";
      const lender = text(form, "lender", 80).trim();
      const otherLender = text(form, "otherLender", 80).trim();
      const apr = Number(text(form, "apr", 6)) / 100;
      const terms = form
        .getAll("term")
        .map((t) => Number(t))
        .filter((t) => Number.isInteger(t) && t > 0 && t <= 360)
        .sort((a, b) => a - b);
      const down = Number(text(form, "down", 5)) / 100;
      const markup = Number(text(form, "markup", 5)) / 100;
      const errors: string[] = [];
      if (offered) {
        if (!(apr >= 0 && apr < 0.4)) errors.push("Enter an example rate from 0 to 39.99%.");
        if (terms.length === 0) errors.push("Pick at least one term.");
        if (!(down >= 0 && down < 1)) errors.push("Down payment must be from 0 to 99%.");
        if (!(markup >= 0 && markup <= 0.5)) errors.push("The finance price increase must be from 0 to 50%.");
      }
      if (errors.length > 0) return back({ e: JSON.stringify(errors) });
      await inDivision(user, async (tx) => {
        await savePresentationContent(
          tx,
          offered
            ? {
                financeOffered: true,
                financeLender:
                  lender === "other" ? otherLender || "our financing partner" : lender || "our financing partner",
                financeExampleApr: apr,
                financeTermsMonths: terms,
                financeDisclosure: text(form, "disclosure", 800),
              }
            : { financeOffered: false },
          user.userId,
        );
        if (offered) {
          // Down payment and the finance price increase are part of every quote's numbers.
          const row = await tx.one<{ pricing: Record<string, unknown> | null }>("SELECT pricing FROM tenant_settings");
          await tx.query("UPDATE tenant_settings SET pricing = $1, updated_at = now()", [
            JSON.stringify({ ...(row?.pricing ?? {}), financeDownRate: down, financeFactor: 1 + markup }),
          ]);
        }
        await markStep(tx, "financing", user.userId);
      });
      return back({ m: "saved" });
    }

    case "team": {
      const divisions = form.getAll("division").map(String);
      const result = await inviteTeamMember(db(), {
        tenantId: user.tenantId,
        name: text(form, "name", 80),
        email: text(form, "email", 320),
        phone: text(form, "phone", 30),
        title: text(form, "title", 60),
        role: text(form, "role", 20),
        divisions: divisions.length > 0 ? divisions : [user.division],
        invitedBy: user.userId,
      });
      if (!result.ok) return back({ e: JSON.stringify(Object.values(result.errors)) });
      const link = await createPasswordSetupLink(db(), { userId: result.userId, baseUrl: appUrl(request) });
      await inDivision(user, (tx) => markStep(tx, "team", user.userId));
      return linkPage(text(form, "name", 80), link.url, "added");
    }

    case "team-update": {
      const target = text(form, "user", 40);
      if (!UUID.test(target)) return back({ e: JSON.stringify(["That person wasn't found."]) });
      const status = form.get("status");
      const problem = await updateTeamMember(db(), {
        tenantId: user.tenantId,
        userId: target,
        ...(form.has("title") ? { title: text(form, "title", 60) } : {}),
        ...(status === "active" || status === "disabled" ? { status } : {}),
        actorUserId: user.userId,
      });
      if (problem) return back({ e: JSON.stringify([problem]) });
      if (form.get("relink") === "1") {
        const link = await createPasswordSetupLink(db(), { userId: target, baseUrl: appUrl(request) });
        return linkPage(text(form, "who", 80), link.url, "relinked");
      }
      return back({ m: "updated" });
    }
  }
  return new NextResponse("Not found", { status: 404 });
}

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/**
 * Shows a person's one-time sign-up link on its own page, so it never sits in an address
 * bar, browser history or server log. Nothing is sent; the owner shares it themselves.
 */
function linkPage(name: string, url: string, kind: "added" | "relinked") {
  const who = escape(name.trim() || "Your new team member");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Sign-up link</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0a0a0b;color:#e2e8f0;display:grid;place-items:center;min-height:100dvh;padding:24px}
main{max-width:520px;width:100%}h1{font-size:22px;margin:0 0 10px;color:#f8fafc}p{color:#94a3b8;line-height:1.5}
input{width:100%;box-sizing:border-box;height:46px;padding:0 12px;border-radius:10px;border:1px solid #34373e;background:#121316;color:#f8fafc;font:14px ui-monospace,Menlo,monospace}
a{display:inline-block;margin-top:18px;color:#93c5fd}</style></head>
<body><main><h1>${kind === "added" ? `${who} is on your team` : `New sign-up link for ${who}`}</h1>
<p>Send them this link by text or email. It works once, for 24 hours, and lets them choose their own password.</p>
<input readonly value="${escape(url)}" aria-label="Sign-up link" onfocus="this.select()">
<p>Texting and email from the app aren't connected yet, so this link isn't sent for you.</p>
<a href="/onboarding/team">Back to your team</a></main></body></html>`;
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
