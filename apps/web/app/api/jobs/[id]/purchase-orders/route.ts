import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { cancelPurchaseOrder, revisePurchaseOrder, type PoLineInput } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Revise the open material order (a new revision goes to the supplier) or cancel it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "orders.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const f = await request.formData();
  const t = (k: string, max: number) => String(f.get(k) ?? "").slice(0, max);
  const all = (k: string, max: number) =>
    f
      .getAll(k)
      .slice(0, 120)
      .map((v) => String(v).slice(0, max));
  const action = t("action", 10) === "cancel" ? "cancel" : "revise";
  const po = t("po", 40);
  const problems = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return ["That job wasn't found."];
    }
    if (action === "cancel") {
      const r = await cancelPurchaseOrder(tx, {
        jobId: id,
        poId: po,
        reason: t("reason", 300),
        actorUserId: user.userId,
      });
      return r.ok ? [] : r.problems;
    }
    const roles = all("role", 20);
    const items = all("item", 30);
    const descs = all("desc", 120);
    const qtys = all("qty", 12);
    const uoms = all("uom", 10);
    const prices = all("price", 14);
    const lines: PoLineInput[] = descs.map((d, i) => ({
      role: roles[i] ?? "extra",
      itemNumber: items[i] ?? "",
      description: d,
      quantity: qtys[i] ?? "",
      uom: uoms[i] ?? "",
      unitPrice: prices[i] ?? "",
    }));
    // Blank extra rows the person didn't fill in are just ignored.
    const filled = lines.filter((l) => l.description.trim() || l.quantity.trim() || l.itemNumber.trim());
    const r = await revisePurchaseOrder(tx, {
      jobId: id,
      poId: po,
      lines: filled,
      note: t("note", 500),
      actorUserId: user.userId,
    });
    return r.ok ? [] : r.problems;
  });
  const url = new URL(`/jobs/${id}`, request.url);
  if (problems.length) url.searchParams.set("pop", JSON.stringify(problems));
  else url.searchParams.set("m", action === "cancel" ? "po_cancelled" : "po_revised");
  url.hash = "orders";
  return NextResponse.redirect(url, 303);
}
