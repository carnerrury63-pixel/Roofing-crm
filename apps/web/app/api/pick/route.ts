import { NextResponse } from "next/server";
import { pickInstallDate } from "@reroof/db";
import { withOffer } from "@/lib/pick";
import { sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const token = String(form.get("token") ?? "").slice(0, 80);
  const day = String(form.get("day") ?? "").slice(0, 10);
  const result = await withOffer(token, (tx) => pickInstallDate(tx, { token, day }));
  const url = new URL(`/pick/${encodeURIComponent(token)}`, request.url);
  if (result !== null && !result.ok) url.searchParams.set("e", result.problem);
  return NextResponse.redirect(url, 303);
}
