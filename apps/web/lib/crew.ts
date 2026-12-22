import "server-only";
import { isLocale, t, type Locale, type MessageKey } from "@reroof/i18n";
import { DEFAULT_CHECKLISTS } from "@reroof/db";

export const STEP_KEYS: Record<string, MessageKey> = {
  tear_off: "steps.tearOff",
  dry_in: "steps.dryIn",
  shingles: "steps.shingles",
  flashing: "steps.flashing",
  cleanup: "steps.cleanup",
  final_walk: "steps.finalWalk",
};

export function crewLocale(raw: string): Locale {
  return isLocale(raw) ? raw : "en";
}

/** "Today", "Tomorrow", or a short weekday and date in the person's language. */
export function dayLabel(locale: Locale, date: string, today: string): string {
  if (date === today) return t(locale, "common.today");
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  if (date === next.toISOString().slice(0, 10)) return t(locale, "common.tomorrow");
  return new Intl.DateTimeFormat(locale === "es" ? "es-US" : "en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

export function stageLabel(locale: Locale, stage: string): string {
  if (stage === "scheduled" || stage === "in_progress" || stage === "complete") return t(locale, `stage.${stage}`);
  return stage;
}

export function timeLabel(locale: Locale, iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale === "es" ? "es-US" : "en-US", {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));
}

export function directionsUrl(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
}

/** Message keys a crew screen may show from the address bar; anything else is ignored. */
export const CREW_NOTICES = new Set<MessageKey>([
  "issues.sent",
  "job.started",
  "notes.needText",
  "issues.needSheets",
  "photos.saved",
]);
export function notice(raw: string | undefined): MessageKey | null {
  return raw && CREW_NOTICES.has(raw as MessageKey) ? (raw as MessageKey) : null;
}

/**
 * An install step's name in the crew member's language: the starting six are translated; anything
 * the company wrote itself is shown as written.
 */
export function stepLabel(locale: Locale, item: { id: string; label: string }): string {
  const key = STEP_KEYS[item.id];
  const original = DEFAULT_CHECKLISTS.install.find((d) => d.id === item.id)?.label;
  return key && original === item.label ? t(locale, key) : item.label;
}
