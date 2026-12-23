import { notFound } from "next/navigation";
import { APPOINTMENT_KINDS, APPOINTMENT_STATUSES, getAppointment } from "@reroof/db";
import { AppointmentForm } from "@/components/appointment-form";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { clock, LENGTHS, seesAllAppointments } from "@/lib/appointments";
import { bookablePeople, KIND_OPTIONS } from "@/lib/appointment-page";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; m?: string }> };

/** One appointment: mark it done, no-show or cancelled, or change it. */
export default async function AppointmentPage({ params, searchParams }: Props) {
  const user = await requireUser();
  const { id } = await params;
  const q = await searchParams;
  const data = await inDivision(user, async (tx) => {
    const appt = await getAppointment(tx, id);
    if (!appt || (!seesAllAppointments(user) && appt.userId !== user.userId)) return null;
    return { appt, people: await bookablePeople(tx, user) };
  });
  if (!data) notFound();
  const { appt, people } = data;
  const branding = await tenantBranding(user.tenantId);
  const errors = readErrors(q.e);
  const self = `/appointments/${appt.id}`;
  const label = appt.customerName
    ? `${appt.customerName}${appt.jobNumber ? ` · #${appt.jobNumber}` : ""}${appt.location ? ` · ${appt.location}` : ""}`
    : null;
  const day = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${appt.date}T12:00:00Z`));

  return (
    <Shell user={user} branding={branding} section="appointments" title={APPOINTMENT_KINDS[appt.kind]}>
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {q.m?.startsWith("appt_") && <p className="notice notice-ok">Saved.</p>}
      <section className="panel appt-panel">
        <div className="appt-summary">
          <span className={`appt-status s-${appt.status}`}>{APPOINTMENT_STATUSES[appt.status]}</span>
          <h2 className="section-title">
            {day} · {clock(appt.start)} – {clock(appt.end)}
          </h2>
          <p>
            {appt.customerName ? (
              <a href={`/jobs/${appt.jobId}`}>
                {appt.customerName}
                {appt.jobNumber ? ` · #${appt.jobNumber}` : ""}
              </a>
            ) : (
              appt.title
            )}
            {appt.customerPhone && (
              <>
                {" · "}
                <a href={`tel:${appt.customerPhone}`}>Call</a>
              </>
            )}
          </p>
          {appt.location && (
            <p>
              <a href={`https://maps.apple.com/?q=${encodeURIComponent(appt.location)}`}>{appt.location}</a>
            </p>
          )}
          <p className="muted small">With {appt.repName}</p>
          {appt.notes && <p className="appt-notes">{appt.notes}</p>}
        </div>
        <div className="appt-actions">
          {(["done", "no_show", "cancelled", "scheduled"] as const)
            .filter((s) => s !== appt.status)
            .map((s) => (
              <form key={s} method="post" action="/api/appointments">
                <input type="hidden" name="action" value="status" />
                <input type="hidden" name="id" value={appt.id} />
                <input type="hidden" name="status" value={s} />
                <input type="hidden" name="back" value={self} />
                <button className={`btn btn-sm ${s === "done" ? "btn-primary" : "btn-quiet"}`} type="submit">
                  {s === "done"
                    ? "Mark done"
                    : s === "no_show"
                      ? "No-show"
                      : s === "cancelled"
                        ? "Cancel appointment"
                        : "Back to scheduled"}
                </button>
              </form>
            ))}
        </div>
      </section>
      <section className="panel appt-panel">
        <details>
          <summary className="section-title">Change the appointment</summary>
          <AppointmentForm
            values={{
              id: appt.id,
              jobId: appt.jobId,
              jobLabel: label,
              userId: appt.userId,
              kind: appt.kind,
              title: appt.title ?? "",
              date: appt.date,
              start: appt.start,
              minutes: appt.minutes,
              location: appt.location ?? "",
              notes: appt.notes ?? "",
            }}
            people={people}
            kinds={KIND_OPTIONS}
            lengths={
              LENGTHS.some(([m]) => m === appt.minutes)
                ? LENGTHS
                : [...LENGTHS, [appt.minutes, `${appt.minutes} minutes`] as const]
            }
            back={self}
            again={self}
            lockJob={false}
          />
        </details>
      </section>
    </Shell>
  );
}
