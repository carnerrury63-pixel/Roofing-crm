import { AppointmentForm } from "@/components/appointment-form";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { LENGTHS } from "@/lib/appointments";
import { bookablePeople, KIND_OPTIONS } from "@/lib/appointment-page";
import { todayIn, UUID } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<{ job?: string; date?: string; start?: string; user?: string; e?: string }> };

/** Book an appointment, from the calendar or from a job. */
export default async function NewAppointmentPage({ searchParams }: Props) {
  const user = await requireUser();
  const q = await searchParams;
  const data = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const job =
      q.job && UUID.test(q.job)
        ? await tx.one<{ id: string; label: string; rep: string | null; addr: string }>(
            `SELECT j.id, c.name || COALESCE(' · #' || j.job_number, '') || ' · ' || p.street || ', ' || p.city AS label,
                    j.sales_rep_id AS rep, p.street || ', ' || p.city AS addr
               FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
              WHERE j.id = $1`,
            [q.job],
          )
        : null;
    return { today: todayIn(tz), job, people: await bookablePeople(tx, user) };
  });
  const branding = await tenantBranding(user.tenantId);
  const errors = readErrors(q.e);
  const { job, people, today } = data;
  const who =
    (q.user && people.some((p) => p.userId === q.user) ? q.user : null) ??
    (job?.rep && people.some((p) => p.userId === job.rep) ? job.rep : null) ??
    (people.some((p) => p.userId === user.userId) ? user.userId : (people[0]?.userId ?? user.userId));
  const again = `/appointments/new?${new URLSearchParams({ ...(job ? { job: job.id } : {}), ...(q.date ? { date: q.date } : {}) }).toString()}`;

  return (
    <Shell user={user} branding={branding} section="appointments" title="New appointment">
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      <section className="panel appt-panel">
        <AppointmentForm
          values={{
            jobId: job?.id ?? null,
            jobLabel: job?.label ?? null,
            userId: who,
            kind: "inspection",
            title: "",
            date: q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : today,
            start: q.start && /^\d{2}:\d{2}$/.test(q.start) ? q.start : "10:00",
            minutes: 60,
            location: job?.addr ?? "",
            notes: "",
          }}
          people={people}
          kinds={KIND_OPTIONS}
          lengths={LENGTHS}
          back={job ? `/jobs/${job.id}#appointments` : "/appointments"}
          again={again}
          lockJob={Boolean(job)}
        />
      </section>
    </Shell>
  );
}
