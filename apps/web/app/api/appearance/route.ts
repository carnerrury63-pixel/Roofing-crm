import { NextResponse } from "next/server";
import { safeNext, sameOrigin } from "@/lib/server";
import { applyThemeChoice } from "@/lib/theme-choice";

export const dynamic = "force-dynamic";

/** Saves Light, Gray or Dark on this device ("auto" goes back to matching the phone). */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const theme = String(form.get("theme") ?? "");
  const response = NextResponse.redirect(
    new URL(safeNext(form.get("next") ?? "/settings/appearance?m=saved"), request.url),
    303,
  );
  return applyThemeChoice(response, theme);
}
