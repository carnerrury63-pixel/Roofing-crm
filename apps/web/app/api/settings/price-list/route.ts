import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { importPriceList } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, friendlyError, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const MAX_BYTES = 2_000_000;

/** Loads a new price list version for a supplier from a CSV file. A file with errors is refused whole. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const back = (query: string) => NextResponse.redirect(new URL(`/settings/pricing?${query}#upload`, request.url), 303);

  const form = await request.formData();
  const file = form.get("file");
  const supplierId = String(form.get("supplier") ?? "");
  const newSupplier = String(form.get("new_supplier") ?? "")
    .trim()
    .slice(0, 80);
  const from = String(form.get("from") ?? "");
  const to = String(form.get("to") ?? "");
  if (!(file instanceof File) || file.size === 0) return back(`err=${encodeURIComponent("Choose the CSV file.")}`);
  if (file.size > MAX_BYTES)
    return back(`err=${encodeURIComponent("That file is too big. Price lists are under 2 MB.")}`);
  if (!UUID.test(supplierId) && newSupplier === "") {
    return back(`err=${encodeURIComponent("Pick the supplier, or type a new supplier's name.")}`);
  }
  const csv = await file.text();
  try {
    const result = await inDivision(user, async (tx) => {
      let id = supplierId;
      if (!UUID.test(id)) {
        const row = await tx.one<{ id: string }>(
          `INSERT INTO suppliers (name) VALUES ($1)
           ON CONFLICT (tenant_id, division, name) DO UPDATE SET active = true RETURNING id`,
          [newSupplier],
        );
        if (row === null) throw new Error("Couldn't add the supplier.");
        id = row.id;
      }
      return importPriceList(tx, {
        supplierId: id,
        name: file.name.replace(/\.csv$/i, "").slice(0, 80) || "Price list",
        effectiveFrom: from,
        effectiveTo: to,
        csv,
        actorUserId: user.userId,
      });
    });
    return back(`m=loaded&n=${result.imported}&u=${result.unpriced.length}`);
  } catch (e) {
    return back(`err=${encodeURIComponent(friendlyError(e, "That file couldn't be loaded."))}`);
  }
}
