/** Each person's Light / Gray / Dark choice, kept in a cookie on that phone or computer. */
export const THEME_COOKIE = "theme";
export const THEMES = ["light", "gray", "dark"] as const;
export type ThemeChoice = (typeof THEMES)[number];

export function isTheme(value: unknown): value is ThemeChoice {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}
