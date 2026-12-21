import { NextResponse } from "next/server";
import { isLocale } from "@reroof/i18n";
import { currentCrewUser, db, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentCrewUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locale = (await request.formData()).get("locale");
  if (isLocale(locale)) {
    await db().platform((tx) => tx.query("UPDATE users SET locale = $2 WHERE id = $1", [user.userId, locale]));
  }
  return NextResponse.redirect(new URL("/crew", request.url), 303);
}
