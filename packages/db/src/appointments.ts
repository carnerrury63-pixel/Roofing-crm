import type { TenantTx } from "./tenant-db.js";

export const APPOINTMENT_KINDS = {
  inspection: "Inspection",
  estimate: "Estimate",
  presentation: "Presentation",
  adjuster: "Adjuster meeting",
  follow_up: "Follow-up",
  walkthrough: "Final walkthrough",
  other: "Other",
} as const;
export type AppointmentKind = keyof typeof APPOINTMENT_KINDS;

export const APPOINTMENT_STATUSES = {
  scheduled: "Scheduled",
  done: "Done",
  no_show: "No-show",
  cancelled: "Cancelled",
} as const;
export type AppointmentStatus = keyof typeof APPOINTMENT_STATUSES;

export type Appointment = {
  id: string;
  jobId: string | null;
  jobNumber: number | null;
  customerName: string | null;
  customerPhone: string | null;
  userId: string;
  repName: string;
  kind: AppointmentKind;
  title: string | null;
  /** Local date and times in the company's time zone. */
  date: string;
  start: string;
  end: string;
  minutes: number;
  location: string | null;
  notes: string | null;
  status: AppointmentStatus;
};

export type AppointmentInput = {
  id?: string;
  jobId?: string | null;
  userId: string;
  kind: string;
  title?: string;
  date: string;
  start: string;
  minutes: number;
  location?: string;
  notes?: string;
  /** Book even when the person already has something at that time. */
  allowOverlap?: boolean;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isKind(v: string): v is AppointmentKind {
  return Object.hasOwn(APPOINTMENT_KINDS, v);
}

const SELECT = `
  SELECT a.id, a.job_id, j.job_number, c.name AS customer_name, c.phone AS customer_phone, a.user_id, u.name AS rep_name,
         a.kind, a.title,
         to_char(a.starts_at AT TIME ZONE s.time_zone, 'YYYY-MM-DD') AS date,
         to_char(a.starts_at AT TIME ZONE s.time_zone, 'HH24:MI') AS start,
         to_char(a.ends_at AT TIME ZONE s.time_zone, 'HH24:MI') AS "end",
         (extract(epoch FROM a.ends_at - a.starts_at) / 60)::int AS minutes,
         a.location, a.notes, a.status
    FROM appointments a
    CROSS JOIN tenant_settings s
    JOIN users u ON u.id = a.user_id
    LEFT JOIN jobs j ON j.id = a.job_id
    LEFT JOIN customers c ON c.id = j.customer_id`;

type Row = {
  id: string;
  job_id: string | null;
  job_number: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  user_id: string;
  rep_name: string;
  kind: AppointmentKind;
  title: string | null;
  date: string;
  start: string;
  end: string;
  minutes: number;
  location: string | null;
  notes: string | null;
  status: AppointmentStatus;
};

const toAppointment = (r: Row): Appointment => ({
  id: r.id,
  jobId: r.job_id,
  jobNumber: r.job_number,
  customerName: r.customer_name,
  customerPhone: r.customer_phone,
  userId: r.user_id,
  repName: r.rep_name,
  kind: r.kind,
  title: r.title,
  date: r.date,
  start: r.start,
  end: r.end,
  minutes: Number(r.minutes),
  location: r.location,
  notes: r.notes,
  status: r.status,
});

/** Appointments between two dates (inclusive, company time), for one person, one job, or everyone. */
export async function listAppointments(
  tx: TenantTx,
  filter: { from?: string; to?: string; userId?: string; jobId?: string; includeCancelled?: boolean },
): Promise<Appointment[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (filter.from) add("(a.starts_at AT TIME ZONE s.time_zone)::date >= ?::date", filter.from);
  if (filter.to) add("(a.starts_at AT TIME ZONE s.time_zone)::date <= ?::date", filter.to);
  if (filter.userId) add("a.user_id = ?", filter.userId);
  if (filter.jobId) add("a.job_id = ?", filter.jobId);
  if (!filter.includeCancelled) where.push("a.status <> 'cancelled'");
  const rows = await tx.query<Row>(
    `${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY a.starts_at, u.name LIMIT 2000`,
    params,
  );
  return rows.map(toAppointment);
}

export async function getAppointment(tx: TenantTx, id: string): Promise<Appointment | null> {
  if (!UUID.test(id)) return null;
  const row = await tx.one<Row>(`${SELECT} WHERE a.id = $1`, [id]);
  return row ? toAppointment(row) : null;
}

/** Adds or changes an appointment. Returns the problems to show, or the saved id. */
export async function saveAppointment(
  tx: TenantTx,
  input: AppointmentInput,
  actorUserId: string,
): Promise<{ ok: true; id: string } | { ok: false; problems: string[] }> {
  const problems: string[] = [];
  if (!isKind(input.kind)) problems.push("Pick what kind of appointment it is.");
  if (!DATE.test(input.date)) problems.push("Pick the day.");
  if (!TIME.test(input.start)) problems.push("Pick the start time.");
  if (!(Number.isInteger(input.minutes) && input.minutes >= 15 && input.minutes <= 720)) {
    problems.push("Pick how long it takes (15 minutes to 12 hours).");
  }
  const title = (input.title ?? "").trim().slice(0, 120) || null;
  const notes = (input.notes ?? "").trim().slice(0, 2000) || null;
  let location = (input.location ?? "").trim().slice(0, 200) || null;
  if (!UUID.test(input.userId)) problems.push("Pick who the appointment is for.");
  if (problems.length) return { ok: false, problems };

  const person = await tx.one<{ name: string }>(
    `SELECT u.name FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.user_id = $1 AND m.role <> 'crew' AND m.status <> 'disabled'`,
    [input.userId],
  );
  if (person === null) return { ok: false, problems: ["That person can't take appointments."] };

  const jobId = input.jobId && UUID.test(input.jobId) ? input.jobId : null;
  if (input.jobId && !jobId) return { ok: false, problems: ["That job wasn't found."] };
  if (jobId) {
    const job = await tx.one<{ street: string; city: string }>(
      `SELECT p.street, p.city FROM jobs j JOIN properties p ON p.id = j.property_id WHERE j.id = $1`,
      [jobId],
    );
    if (job === null) return { ok: false, problems: ["That job wasn't found."] };
    if (!location) location = [job.street, job.city].filter(Boolean).join(", ").slice(0, 200) || null;
  }
  if (!jobId && !title) return { ok: false, problems: ["Pick a customer, or give the appointment a name."] };

  let existing: { id: string } | null = null;
  if (input.id) {
    existing = UUID.test(input.id)
      ? await tx.one<{ id: string }>("SELECT id FROM appointments WHERE id = $1 FOR UPDATE", [input.id])
      : null;
    if (existing === null) return { ok: false, problems: ["That appointment wasn't found."] };
  }

  // Lock the person's calendar so two bookings at the same moment can't both pass the overlap check.
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('appt:' || $1))", [input.userId]);
  if (!input.allowOverlap) {
    const clash = await tx.one<{ start: string; end: string; who: string | null }>(
      `SELECT to_char(a.starts_at AT TIME ZONE s.time_zone, 'FMHH12:MI am') AS start,
              to_char(a.ends_at AT TIME ZONE s.time_zone, 'FMHH12:MI am') AS "end",
              COALESCE(c.name, a.title) AS who
         FROM appointments a CROSS JOIN tenant_settings s
         LEFT JOIN jobs j ON j.id = a.job_id LEFT JOIN customers c ON c.id = j.customer_id
        WHERE a.user_id = $1 AND a.status = 'scheduled' AND ($5::uuid IS NULL OR a.id <> $5)
          AND a.starts_at < (($2::date + $3::time) AT TIME ZONE s.time_zone) + make_interval(mins => $4)
          AND a.ends_at > (($2::date + $3::time) AT TIME ZONE s.time_zone)
        ORDER BY a.starts_at LIMIT 1`,
      [input.userId, input.date, input.start, input.minutes, existing?.id ?? null],
    );
    if (clash) {
      return {
        ok: false,
        problems: [
          `${person.name} already has ${clash.who ?? "an appointment"} from ${clash.start} to ${clash.end}. Pick another time, or check "Book anyway".`,
        ],
      };
    }
  }

  const values = [
    jobId,
    input.userId,
    input.kind,
    title,
    input.date,
    input.start,
    input.minutes,
    location,
    notes,
    actorUserId,
  ];
  if (existing) {
    await tx.query(
      `UPDATE appointments a SET job_id = $1, user_id = $2, kind = $3, title = $4,
              starts_at = ($5::date + $6::time) AT TIME ZONE s.time_zone,
              ends_at = (($5::date + $6::time) AT TIME ZONE s.time_zone) + make_interval(mins => $7),
              location = $8, notes = $9, updated_by = $10, updated_at = now()
         FROM tenant_settings s WHERE a.id = $11`,
      [...values, existing.id],
    );
    return { ok: true, id: existing.id };
  }
  const row = await tx.one<{ id: string }>(
    `INSERT INTO appointments (job_id, user_id, kind, title, starts_at, ends_at, location, notes, created_by, updated_by)
     SELECT $1, $2, $3, $4, ($5::date + $6::time) AT TIME ZONE s.time_zone,
            (($5::date + $6::time) AT TIME ZONE s.time_zone) + make_interval(mins => $7), $8, $9, $10, $10
       FROM tenant_settings s RETURNING id`,
    values,
  );
  return { ok: true, id: row?.id ?? "" };
}

/** Marks an appointment done, no-show, cancelled, or back to scheduled. */
export async function setAppointmentStatus(
  tx: TenantTx,
  input: { id: string; status: string },
  actorUserId: string,
): Promise<string | null> {
  if (!Object.hasOwn(APPOINTMENT_STATUSES, input.status)) return "Pick a status.";
  if (!UUID.test(input.id)) return "That appointment wasn't found.";
  const done = await tx.query(
    "UPDATE appointments SET status = $2, updated_by = $3, updated_at = now() WHERE id = $1 RETURNING id",
    [input.id, input.status, actorUserId],
  );
  return done.length ? null : "That appointment wasn't found.";
}
