import type { Branding } from "@reroof/theme";
import { brandStyle } from "@/lib/brand";

const TABS = [
  ["map", "/canvass", "Map"],
  ["leads", "/canvass/leads", "My leads"],
  ["follow-ups", "/canvass/follow-ups", "Follow-ups"],
  ["board", "/canvass/board", "Leaderboard"],
  ["me", "/canvass/me", "My stats"],
] as const;

/** Field mode: the whole screen for the map, five tabs in thumb reach, and one way back to the rest of the app. */
export function CanvassFrame({
  tab,
  branding,
  children,
}: {
  tab: (typeof TABS)[number][0];
  branding: Branding;
  children: React.ReactNode;
}) {
  return (
    <div className="cv" style={brandStyle(branding)}>
      <header className="cv-bar">
        <a href="/">‹ {branding.companyName}</a>
        <strong>PrimeCanvas</strong>
      </header>
      <main className={tab === "map" ? "cv-main" : "cv-main cv-page"}>{children}</main>
      <nav className="cv-tabs" aria-label="PrimeCanvas">
        {TABS.map(([key, href, label]) => (
          <a key={key} href={href} aria-current={key === tab ? "page" : undefined}>
            {label}
          </a>
        ))}
      </nav>
    </div>
  );
}
