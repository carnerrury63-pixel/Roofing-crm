import { NextResponse } from "next/server";
import {
  adminArchiveCarrier,
  adminMergeCarriers,
  adminResolveReport,
  adminSaveCarrier,
  checkCarrierLinks,
  CSV_COLUMNS,
  importCarriersCsv,
  type CarrierFields,
} from "@reroof/db";
import { platformAdmin } from "@/lib/admin";
import { UUID } from "@/lib/jobs";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const FIELD_NAMES: (keyof CarrierFields)[] = [
  "slug",
  "displayName",
  "legalName",
  "parentCompany",
  "altNames",
  "legacyNames",
  "subsidiaries",
  "naicCode",
  "claimsPhone",
  "claimsPhoneNote",
  "existingClaimsPhone",
  "customerServicePhone",
  "claimsFax",
  "newClaimEmail",
  "existingClaimEmail",
  "documentationEmail",
  "supplementEmail",
  "cocEmail",
  "claimsUrl",
  "portalUrl",
  "mailingAddress",
  "states",
  "hours",
  "instructions",
  "sourceUrl",
  "sourceNote",
  "verifiedOn",
  "verificationStatus",
];

/** Platform staff manage the shared carrier directory: add, edit, verify, archive, merge, import, review reports, check links. */
export async function POST(request: Request) {
  const { error, user } = await platformAdmin(request);
  if (error) return error;
  const f = await request.formData();
  const action = String(f.get("action") ?? "");
  const id = String(f.get("id") ?? "");
  const to = (path: string, q: Record<string, string>) => {
    const url = new URL(path, request.url);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  const list = "/admin?tab=carriers";
  if (action === "save") {
    const fields: Partial<CarrierFields> = {};
    for (const k of FIELD_NAMES) if (f.has(k)) fields[k] = String(f.get(k) ?? "").slice(0, 2000);
    const r = await adminSaveCarrier(db(), { ...(UUID.test(id) ? { id } : {}), fields }, user.userId);
    if (!r.ok) return to(UUID.test(id) ? `/admin/carriers/${id}` : list, { e: JSON.stringify(r.problems) });
    return to(`/admin/carriers/${r.id}`, { m: "saved" });
  }
  if (action === "archive" || action === "restore") {
    const p = UUID.test(id) ? await adminArchiveCarrier(db(), id, action === "archive", user.userId) : "Not found.";
    return to(`/admin/carriers/${id}`, p ? { e: JSON.stringify([p]) } : { m: action });
  }
  if (action === "merge") {
    const into = String(f.get("into") ?? "");
    const p =
      UUID.test(id) && UUID.test(into)
        ? await adminMergeCarriers(db(), id, into, user.userId)
        : "Pick the carrier to keep.";
    return p ? to(`/admin/carriers/${id}`, { e: JSON.stringify([p]) }) : to(`/admin/carriers/${into}`, { m: "merged" });
  }
  if (action === "report") {
    const p = await adminResolveReport(db(), id, f.get("approve") === "1", user.userId);
    return to(list, p ? { e: JSON.stringify([p]) } : { m: "report" });
  }
  if (action === "import") {
    const file = f.get("csv");
    const text = file instanceof File ? (file.size > 2_000_000 ? "" : await file.text()) : "";
    if (!text)
      return to(list, {
        e: JSON.stringify([`Choose a CSV file (under 2 MB) with these columns: ${CSV_COLUMNS.join(", ")}.`]),
      });
    const r = await importCarriersCsv(db(), text, user.userId);
    return to(list, {
      m: "imported",
      added: String(r.added),
      updated: String(r.updated),
      flagged: String(r.flagged),
      ...(r.problems.length ? { e: JSON.stringify(r.problems.slice(0, 20)) } : {}),
    });
  }
  if (action === "check") {
    const results = await checkCarrierLinks(db(), user.userId);
    const bad = results.filter((r) => !r.ok);
    return to(list, { m: "checked", links: String(results.length), bad: String(bad.length) });
  }
  return to(list, { e: JSON.stringify(["Unknown action."]) });
}
