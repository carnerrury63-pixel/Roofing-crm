import { NextResponse } from "next/server";
import { safeNext, sameOrigin } from "@/lib/server";
import { isTheme, THEME_COOKIE } from "@/lib/theme-choice";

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
  if (isTheme(theme)) {
    response.cookies.set(THEME_COOKIE, theme, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365 * 5,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      httpOnly: true,
    });
  } else {
    response.cookies.delete(THEME_COOKIE);
  }
  return response;
}
