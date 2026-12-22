import Link from "next/link";
import { InstallHint } from "@/components/install-hint";
import { crewJobs, type CrewJobCard } from "@reroof/db";
import { LOCALE_NAMES, LOCALES, t, type Locale } from "@reroof/i18n";
import { CrewFrame } from "@/components/crew";
import { crewLocale, dayLabel, stageLabel } from "@/lib/crew";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireCrew, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function CrewHome() {
  const user = await requireCrew();
  const locale = crewLocale(user.locale);
  const { jobs, today } = await inDivision(user, async (tx) => {
    const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
    const today = todayIn(tz?.time_zone ?? "America/Chicago");
    return { jobs: await crewJobs(tx, user.userId, today), today };
  });
  const branding = await tenantBranding(user.tenantId);

  const active = jobs.filter((j) => j.stage === "in_progress" || (j.stage === "scheduled" && j.installDate <= today));
  const upcoming = jobs.filter((j) => j.stage === "scheduled" && j.installDate > today);
  const recent = jobs.filter((j) => j.stage === "complete");

  return (
    <CrewFrame branding={branding}>
      <InstallHint />
      <header className="crew-head">
        <div>
          <p className="crew-kicker">{branding.companyName}</p>
          <h1>{t(locale, "crew.hello", { name: user.name.split(" ")[0] ?? user.name })}</h1>
        </div>
      </header>

      <Section title={t(locale, "jobs.today")} jobs={active} locale={locale} today={today} />
      {active.length === 0 && <p className="crew-empty">{t(locale, "jobs.none")}</p>}
      {upcoming.length > 0 && (
        <Section title={t(locale, "jobs.upcoming")} jobs={upcoming} locale={locale} today={today} />
      )}
      {recent.length > 0 && <Section title={t(locale, "jobs.recent")} jobs={recent} locale={locale} today={today} />}

      <footer className="crew-foot">
        <form method="post" action="/api/crew/locale" className="crew-lang">
          <span>{t(locale, "settings.language")}</span>
          {LOCALES.map((l: Locale) => (
            <button
              key={l}
              name="locale"
              value={l}
              className={`btn btn-sm ${l === locale ? "btn-primary" : "btn-quiet"}`}
              aria-pressed={l === locale}
            >
              {LOCALE_NAMES[l]}
            </button>
          ))}
        </form>
        <form method="post" action="/api/auth/logout">
          <button className="btn btn-quiet btn-sm">{t(locale, "crew.signOut")}</button>
        </form>
      </footer>
    </CrewFrame>
  );
}

function Section({
  title,
  jobs,
  locale,
  today,
}: {
  title: string;
  jobs: CrewJobCard[];
  locale: Locale;
  today: string;
}) {
  if (jobs.length === 0) return null;
  return (
    <section className="crew-section">
      <h2>{title}</h2>
      <ul className="crew-list">
        {jobs.map((j) => (
          <li key={j.id}>
            <Link href={`/crew/jobs/${j.id}`} className="crew-card">
              <div className="crew-card-top">
                <span className="crew-day">{dayLabel(locale, j.installDate, today)}</span>
                <span className={`crew-stage crew-stage-${j.stage}`}>{stageLabel(locale, j.stage)}</span>
              </div>
              <strong>{j.street}</strong>
              <span className="crew-muted">
                {j.city} · {j.customerName}
                {j.jobNumber !== null ? ` · #${j.jobNumber}` : ""}
              </span>
              <span className="crew-progress">
                <span style={{ width: `${Math.round((j.stepsDone / 6) * 100)}%` }} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
