import type { NextResponse } from "next/server";

/** Each person's Light / Gray / Dark choice, kept in a cookie on that phone or computer. */
export const THEME_COOKIE = "theme";
export const THEMES = ["light", "gray", "dark"] as const;
export type ThemeChoice = (typeof THEMES)[number];

export function isTheme(value: unknown): value is ThemeChoice {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

/** Saves the choice on the response; anything else ("auto") goes back to matching the phone. */
export function applyThemeChoice(response: NextResponse, theme: unknown): NextResponse {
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
