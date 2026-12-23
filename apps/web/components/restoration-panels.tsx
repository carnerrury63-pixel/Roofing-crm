import { WORK_TRADES, type Access, type Mitigation, type WorkDay } from "@reroof/db";

const DAY_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
export const dayLabel = (d: string) => DAY_FMT.format(new Date(`${d}T12:00:00Z`));
export function timeLabel(t: string): string {
  const [h = 0, m = 0] = t.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}

function Problems({ list }: { list: string[] }) {
  if (list.length === 0) return null;
  return (
    <div className="notice notice-error" role="alert">
      <ul className="tight">
        {list.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}

/** Who did the dry-out, and when the house was dry. */
export function MitigationPanel({
  jobId,
  mitigation,
  canEdit,
  problems,
  saved,
  today,
}: {
  jobId: string;
  mitigation: Mitigation | null;
  canEdit: boolean;
  problems: string[];
  saved: boolean;
  today: string;
}) {
  const m = mitigation;
  return (
    <section className="panel" id="mitigation" data-jump="Mitigation">
      <div className="panel-head">
        <h2 className="section-title">Mitigation</h2>
        {m?.dryOn ? (
          <span className="pill">Dry {dayLabel(m.dryOn)}</span>
        ) : (
          <span className="muted small">Not dry yet</span>
        )}
      </div>
      {saved && <p className="notice notice-ok">Mitigation saved.</p>}
      <Problems list={problems} />
      {canEdit ? (
        <form method="post" action={`/api/jobs/${jobId}/mitigation`} className="form-grid">
          <label className="span-all">
            Mitigation company
            <input name="company" defaultValue={m?.company ?? ""} maxLength={120} placeholder="Who did the dry-out" />
          </label>
          <label>
            Contact
            <input name="contactName" defaultValue={m?.contactName ?? ""} maxLength={80} />
          </label>
          <label>
            Phone
            <input name="phone" type="tel" defaultValue={m?.phone ?? ""} maxLength={20} />
          </label>
          <label>
            Email
            <input name="email" type="email" defaultValue={m?.email ?? ""} maxLength={320} />
          </label>
          <label>
            Their job #
            <input name="theirJobNumber" defaultValue={m?.theirJobNumber ?? ""} maxLength={60} />
          </label>
          <label>
            Started
            <input name="startedOn" type="date" max={today} defaultValue={m?.startedOn ?? ""} />
          </label>
          <label>
            House dry on
            <input name="dryOn" type="date" max={today} defaultValue={m?.dryOn ?? ""} />
          </label>
          <label className="span-all">
            Notes (what was removed, moisture readings, paperwork)
            <textarea name="notes" rows={3} defaultValue={m?.notes ?? ""} maxLength={2000} />
          </label>
          <div className="form-actions span-all">
            <button className="btn btn-primary" type="submit">
              Save mitigation
            </button>
          </div>
        </form>
      ) : m ? (
        <dl className="facts">
          <dt>Company</dt>
          <dd>{m.company || "—"}</dd>
          <dt>Contact</dt>
          <dd>{[m.contactName, m.phone, m.email].filter(Boolean).join(" · ") || "—"}</dd>
          <dt>Their job #</dt>
          <dd>{m.theirJobNumber || "—"}</dd>
          <dt>Dry on</dt>
          <dd>{m.dryOn ? dayLabel(m.dryOn) : "—"}</dd>
        </dl>
      ) : (
        <p className="muted small">No mitigation details yet.</p>
      )}
    </section>
  );
}

/** How the crew gets in. Shown to the office and crews; the lockbox code is never logged. */
export function AccessPanel({
  jobId,
  access,
  canEdit,
  saved,
}: {
  jobId: string;
  access: Access | null;
  canEdit: boolean;
  saved: boolean;
}) {
  const a = access;
  const occupied = a?.occupied === true ? "yes" : a?.occupied === false ? "no" : "";
  return (
    <section className="panel" id="access" data-jump="Access">
      <div className="panel-head">
        <h2 className="section-title">Getting in</h2>
        {a?.occupied === true && <span className="pill">Family living there</span>}
        {a?.occupied === false && <span className="pill">Empty house</span>}
      </div>
      {saved && <p className="notice notice-ok">Access notes saved.</p>}
      {canEdit ? (
        <form method="post" action={`/api/jobs/${jobId}/access`} className="form-grid">
          <label>
            Living in the house?
            <select name="occupied" defaultValue={occupied}>
              <option value="">Not sure</option>
              <option value="yes">Yes</option>
              <option value="no">No, moved out</option>
            </select>
          </label>
          <label>
            Lockbox / key
            <input name="lockbox" defaultValue={a?.lockbox ?? ""} maxLength={120} autoComplete="off" />
          </label>
          <label>
            Alarm
            <input name="alarm" defaultValue={a?.alarm ?? ""} maxLength={200} autoComplete="off" />
          </label>
          <label>
            Pets
            <input name="pets" defaultValue={a?.pets ?? ""} maxLength={200} />
          </label>
          <label className="span-all">
            Parking
            <input name="parking" defaultValue={a?.parking ?? ""} maxLength={200} />
          </label>
          <label className="span-all">
            Anything else the crew should know
            <textarea name="notes" rows={2} defaultValue={a?.notes ?? ""} maxLength={1000} />
          </label>
          <div className="form-actions span-all">
            <button className="btn btn-primary" type="submit">
              Save access notes
            </button>
          </div>
        </form>
      ) : a ? (
        <dl className="facts">
          <dt>Lockbox</dt>
          <dd>{a.lockbox || "—"}</dd>
          <dt>Alarm</dt>
          <dd>{a.alarm || "—"}</dd>
          <dt>Pets</dt>
          <dd>{a.pets || "—"}</dd>
          <dt>Parking</dt>
          <dd>{a.parking || "—"}</dd>
          {a.notes && (
            <>
              <dt>Notes</dt>
              <dd>{a.notes}</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="muted small">No access notes yet.</p>
      )}
    </section>
  );
}

/** The multi-day put-back schedule, trade by trade, with the homeowner's arrival windows. */
export function WorkSchedulePanel({
  jobId,
  days,
  crews,
  canEdit,
  problems,
  saved,
  today,
}: {
  jobId: string;
  days: WorkDay[];
  crews: { id: string; name: string }[];
  canEdit: boolean;
  problems: string[];
  saved: string | null;
  today: string;
}) {
  const upcoming = days.filter((d) => d.day >= today || d.status === "scheduled");
  const first = days[0];
  const last = days[days.length - 1];
  return (
    <section className="panel span-all" id="schedule" data-jump="Schedule">
      <div className="panel-head">
        <h2 className="section-title">Work schedule</h2>
        <span className="muted small">
          {first === undefined || last === undefined
            ? "Nothing scheduled"
            : `${days.length} day${days.length === 1 ? "" : "s"} · ${dayLabel(first.day)} to ${dayLabel(last.day)}`}
        </span>
      </div>
      {saved && <p className="notice notice-ok">{saved}</p>}
      <Problems list={problems} />
      {upcoming.length > 0 && (
        <ul className="work-days">
          {days.map((d) => (
            <li key={d.id} className={`work-day work-day-${d.status}`}>
              <div className="work-day-when">
                <strong>{dayLabel(d.day)}</strong>
                <span className="muted small">
                  {timeLabel(d.arriveFrom)}–{timeLabel(d.arriveTo)}
                </span>
              </div>
              <div className="work-day-what">
                <span className="tag-plain">{WORK_TRADES[d.trade]}</span>
                {d.crewName && <span className="small">{d.crewName}</span>}
                {d.note && <span className="muted small">{d.note}</span>}
                {d.status === "done" && <span className="pill">Done</span>}
              </div>
              {canEdit && (
                <div className="work-day-actions">
                  {d.status === "scheduled" && (
                    <form method="post" action={`/api/jobs/${jobId}/work-days`}>
                      <input type="hidden" name="action" value="done" />
                      <input type="hidden" name="dayId" value={d.id} />
                      <button className="link-btn" type="submit">
                        Done
                      </button>
                    </form>
                  )}
                  <form method="post" action={`/api/jobs/${jobId}/work-days`}>
                    <input type="hidden" name="action" value="remove" />
                    <input type="hidden" name="dayId" value={d.id} />
                    <button className="link-btn" type="submit">
                      Remove
                    </button>
                  </form>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <details className="add-days" open={days.length === 0}>
          <summary>Add days</summary>
          <form method="post" action={`/api/jobs/${jobId}/work-days`} className="form-grid">
            <input type="hidden" name="action" value="add" />
            <label>
              Trade
              <select name="trade" required defaultValue="">
                <option value="" disabled>
                  Pick one
                </option>
                {Object.entries(WORK_TRADES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              First day
              <input name="day" type="date" min={today} required />
            </label>
            <label>
              How many days
              <input name="days" type="number" min={1} max={30} defaultValue={1} required />
            </label>
            <label>
              Crew
              <select name="crewId" defaultValue="">
                <option value="">Not picked yet</option>
                {crews.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Arrive from
              <input name="arriveFrom" type="time" defaultValue="08:00" required />
            </label>
            <label>
              Arrive by
              <input name="arriveTo" type="time" defaultValue="10:00" required />
            </label>
            <label className="span-all">
              Note for the crew and homeowner
              <input name="note" maxLength={300} placeholder="Kitchen and hall only" />
            </label>
            <label className="check span-all">
              <input type="checkbox" name="weekends" /> Include Saturdays and Sundays
            </label>
            <div className="form-actions span-all">
              <button className="btn btn-primary" type="submit">
                Add to schedule
              </button>
            </div>
          </form>
        </details>
      )}
      <p className="muted small">
        The night before each work day, the homeowner gets a text with who&apos;s coming and the arrival window. It
        waits in the Outbox for your OK.
      </p>
    </section>
  );
}

/** The Restoration "sale": the signed work authorization and the contract price. */
export function AuthorizationPanel({
  jobId,
  signedOn,
  priceCents,
  suggestedCents,
  canEdit,
  saved,
  problems,
  today,
}: {
  jobId: string;
  signedOn: string | null;
  priceCents: number | null;
  /** The estimate's replacement cost, offered as the starting price. */
  suggestedCents: number | null;
  canEdit: boolean;
  saved: boolean;
  problems: string[];
  today: string;
}) {
  const start = priceCents ?? suggestedCents;
  return (
    <section className="panel span-all" id="authorization" data-jump="Authorization">
      <div className="panel-head">
        <h2 className="section-title">Work authorization</h2>
        {signedOn ? (
          <span className="pill">Signed {dayLabel(signedOn)}</span>
        ) : (
          <span className="muted small">Not signed yet</span>
        )}
      </div>
      {saved && <p className="notice notice-ok">Work authorization saved.</p>}
      <Problems list={problems} />
      {canEdit ? (
        <form method="post" action={`/api/jobs/${jobId}/authorization`} className="form-grid">
          <label>
            Homeowner signed on
            <input name="signedOn" type="date" max={today} defaultValue={signedOn ?? ""} required />
          </label>
          <label>
            Contract price
            <input
              name="price"
              inputMode="decimal"
              defaultValue={start !== null ? (start / 100).toFixed(2) : ""}
              placeholder="18,450.00"
              required
            />
          </label>
          <p className="muted small span-all">
            Usually the estimate&apos;s replacement cost or the approved insurance scope. Change orders are added on
            top.
          </p>
          <div className="form-actions span-all">
            <button className="btn btn-primary" type="submit">
              Save authorization
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
