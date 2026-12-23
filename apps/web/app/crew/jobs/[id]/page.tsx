import Link from "next/link";
import { notFound } from "next/navigation";
import { crewJob } from "@reroof/db";
import { t } from "@reroof/i18n";
import { CrewFrame } from "@/components/crew";
import { CrewPhotoUpload } from "@/components/crew-photos";
import { crewLocale, dayLabel, directionsUrl, notice, stageLabel, stepLabel, timeLabel } from "@/lib/crew";
import { todayIn, UUID } from "@/lib/jobs";
import { inDivision, requireCrew, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> };

export default async function CrewJobPage({ params, searchParams }: Props) {
  const { id } = await params;
  const { m, e } = await searchParams;
  if (!UUID.test(id)) notFound();
  const user = await requireCrew();
  const locale = crewLocale(user.locale);
  const data = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return { job: await crewJob(tx, user.userId, id), tz };
  });
  const job = data.job;
  if (job === null) notFound();
  const branding = await tenantBranding(user.tenantId);
  const today = todayIn(data.tz);
  const address = `${job.street}, ${job.city}, ${job.state} ${job.zip}`;
  const done = new Map(job.steps.map((s) => [s.step, s]));
  const stepName = (id: string) => {
    const item = job.checklist.find((i) => i.id === id);
    return item ? stepLabel(locale, item) : id.replace(/_[0-9a-f]{6}$/, "").replace(/_/g, " ");
  };
  const locked = job.stage === "complete";
  const ok = notice(m);
  const bad = notice(e);

  return (
    <CrewFrame branding={branding}>
      <Link href="/crew" className="crew-back">
        ← {t(locale, "job.back")}
      </Link>
      <header className="crew-head">
        <div>
          <p className="crew-kicker">
            {dayLabel(locale, job.installDate, today)}
            {job.jobNumber !== null ? ` · #${job.jobNumber}` : ""} · {stageLabel(locale, job.stage)}
          </p>
          <h1>{job.street}</h1>
          <p className="crew-muted">
            {job.city}, {job.state} {job.zip} · {job.customerName}
          </p>
        </div>
      </header>

      {ok && (
        <p className="notice notice-ok" role="status">
          {t(locale, ok)}
        </p>
      )}
      {bad && (
        <p className="notice notice-error" role="alert">
          {t(locale, bad)}
        </p>
      )}
      {locked && <p className="notice notice-ok">{t(locale, "job.completeNote")}</p>}

      <div className="crew-actions">
        <a className="btn btn-primary" href={directionsUrl(address)} target="_blank" rel="noreferrer">
          {t(locale, "job.directions")}
        </a>
        {job.customerPhone && (
          <a className="btn btn-quiet" href={`tel:${job.customerPhone}`}>
            {t(locale, "job.call")}
          </a>
        )}
      </div>

      <section className="crew-section">
        <h2>{t(locale, "job.roof")}</h2>
        <ul className="crew-facts">
          {job.shingle && (
            <li>
              <span>{t(locale, "job.shingle")}</span>
              <strong>{job.shingle}</strong>
            </li>
          )}
          {job.squares !== null && <li>{t(locale, "job.squares", { n: job.squares })}</li>}
          {job.pitch && <li>{t(locale, "job.pitch", { p: job.pitch })}</li>}
          {job.layers !== null && <li>{t(locale, "job.layers", { n: job.layers })}</li>}
          {job.deckingSheets !== null && job.deckingSheets > 0 && (
            <li>{t(locale, "job.decking", { n: job.deckingSheets })}</li>
          )}
        </ul>
      </section>

      <section className="crew-section">
        <h2>
          {t(locale, "steps.title")}
          <span className="crew-count">
            {t(locale, "steps.progress", {
              done: job.checklist.filter((i) => done.has(i.id)).length,
              total: job.checklist.length,
            })}
          </span>
        </h2>
        <ul className="crew-steps">
          {job.checklist.map((item) => {
            const step = item.id;
            const mark = done.get(step);
            return (
              <li key={step} id={`step-${step}`} className={mark ? "is-done" : ""}>
                <form method="post" action="/api/crew/step">
                  <input type="hidden" name="job" value={job.id} />
                  <input type="hidden" name="step" value={step} />
                  <input type="hidden" name="done" value={mark ? "0" : "1"} />
                  <button className="crew-step" disabled={locked} aria-pressed={Boolean(mark)}>
                    <span className="crew-check" aria-hidden="true">
                      {mark ? "✓" : ""}
                    </span>
                    <span className="crew-step-text">
                      <strong>{stepLabel(locale, item)}</strong>
                      {mark && (
                        <small>
                          {t(locale, "steps.doneBy", { name: mark.doneBy ?? "—" })} ·{" "}
                          {timeLabel(locale, mark.doneAt, data.tz)}
                        </small>
                      )}
                    </span>
                    <span className="crew-step-action">
                      {mark ? t(locale, "steps.undo") : t(locale, "steps.markDone")}
                    </span>
                  </button>
                </form>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="crew-section">
        <h2>{t(locale, "photos.title")}</h2>
        {!locked && (
          <CrewPhotoUpload
            jobId={job.id}
            labels={{
              add: t(locale, "photos.add"),
              step: t(locale, "photos.step"),
              general: t(locale, "photos.general"),
              uploading: t(locale, "photos.uploading"),
              saved: t(locale, "photos.saved"),
              tooBig: t(locale, "photos.tooBig"),
              notImage: t(locale, "photos.notImage"),
              failed: t(locale, "photos.failed"),
            }}
            steps={job.checklist.map((s) => ({ value: s.id, label: stepLabel(locale, s) }))}
            locale={locale}
          />
        )}
        {job.photos.length === 0 ? (
          <p className="crew-empty">{t(locale, "photos.none")}</p>
        ) : (
          <ul className="crew-photos">
            {job.photos.map((p) => (
              <li key={p.id}>
                <a href={`/api/photos/${p.id}`} target="_blank" rel="noreferrer">
                  <img src={`/api/photos/${p.id}`} alt={p.step ? stepName(p.step) : ""} loading="lazy" />
                </a>
                {p.step && <span>{stepName(p.step)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="crew-section">
        <h2>{t(locale, "issues.title")}</h2>
        <form method="post" action="/api/crew/note" className="crew-form">
          <input type="hidden" name="job" value={job.id} />
          <label>
            {t(locale, "issues.kind")}
            <select name="kind" defaultValue="note">
              <option value="note">{t(locale, "notes.add")}</option>
              <option value="decking">{t(locale, "issues.decking")}</option>
              <option value="extra_sheets">{t(locale, "issues.extraSheets")}</option>
              <option value="other">{t(locale, "issues.other")}</option>
            </select>
          </label>
          <label>
            {t(locale, "issues.sheetCount")}
            <input name="sheets" type="number" inputMode="numeric" min={1} max={500} />
          </label>
          <label>
            {t(locale, "issues.details")}
            <textarea name="body" rows={3} maxLength={1000} placeholder={t(locale, "notes.placeholder")} />
          </label>
          <button className="btn btn-primary">{t(locale, "notes.send")}</button>
        </form>
        {job.notes.length === 0 ? (
          <p className="crew-empty">{t(locale, "notes.none")}</p>
        ) : (
          <ul className="crew-notes">
            {job.notes.map((n) => (
              <li key={n.id}>
                <strong>
                  {n.kind === "note"
                    ? t(locale, "notes.add")
                    : n.kind === "decking"
                      ? t(locale, "issues.decking")
                      : n.kind === "extra_sheets"
                        ? `${t(locale, "issues.extraSheets")}: ${n.sheets ?? ""}`
                        : t(locale, "issues.other")}
                </strong>
                {n.body && <p>{n.body}</p>}
                <small>
                  {n.createdBy ?? ""} · {timeLabel(locale, n.createdAt, data.tz)}
                  {n.seen ? ` · ${t(locale, "notes.seen")}` : ""}
                </small>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="crew-section">
        <h2>{t(locale, "job.materials")}</h2>
        {job.materials.length === 0 ? (
          <p className="crew-empty">{t(locale, "job.noMaterials")}</p>
        ) : (
          <ul className="crew-materials">
            {job.materials.map((l, i) => (
              <li key={i}>
                <span>{l.description}</span>
                <strong>
                  {l.quantity} {l.unit}
                </strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </CrewFrame>
  );
}
