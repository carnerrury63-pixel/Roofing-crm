"use client";

import { useState } from "react";
import { SuggestBox } from "@/components/suggest-box";

type Kind = { value: string; label: string };

export type AppointmentFormValues = {
  id?: string;
  jobId: string | null;
  jobLabel: string | null;
  userId: string;
  kind: string;
  title: string;
  date: string;
  start: string;
  minutes: number;
  location: string;
  notes: string;
};

/** Book or change an appointment: who, which customer, what, when, how long, where. */
export function AppointmentForm({
  values,
  people,
  kinds,
  lengths,
  back,
  again,
  lockJob,
}: {
  values: AppointmentFormValues;
  /** Who it can be booked for; one entry means it's always that person. */
  people: { userId: string; name: string }[];
  kinds: Kind[];
  lengths: readonly (readonly [number, string])[];
  back: string;
  again: string;
  lockJob: boolean;
}) {
  const [jobId, setJobId] = useState(values.jobId);
  const [jobLabel, setJobLabel] = useState(values.jobLabel);
  const [location, setLocation] = useState(values.location);

  return (
    <form className="stack appt-form" method="post" action="/api/appointments">
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="again" value={again} />
      <input type="hidden" name="job" value={jobId ?? ""} />

      <div className="appt-field">
        <span className="appt-label">Customer</span>
        {jobId && jobLabel ? (
          <div className="appt-job">
            <strong>{jobLabel}</strong>
            {!lockJob && (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setJobId(null);
                  setJobLabel(null);
                }}
              >
                Change
              </button>
            )}
          </div>
        ) : (
          <SuggestBox
            name="job_search"
            mode="pick"
            placeholder="Type a name, address or phone"
            onPick={(s) => {
              setJobId(s.jobId);
              setJobLabel(`${s.customerName}${s.jobNumber ? ` · #${s.jobNumber}` : ""} · ${s.street}, ${s.city}`);
              if (!location) setLocation(`${s.street}, ${s.city}`);
            }}
          />
        )}
      </div>

      <div className="appt-row">
        <label>
          What
          <select name="kind" defaultValue={values.kind}>
            {kinds.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        {people.length > 1 ? (
          <label>
            With
            <select name="user" defaultValue={values.userId}>
              {people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <input type="hidden" name="user" value={people[0]?.userId ?? values.userId} />
        )}
      </div>

      <div className="appt-row appt-row-3">
        <label>
          Day
          <input name="date" type="date" required defaultValue={values.date} />
        </label>
        <label>
          Start
          <input name="start" type="time" required step={900} defaultValue={values.start} />
        </label>
        <label>
          How long
          <select name="minutes" defaultValue={String(values.minutes)}>
            {lengths.map(([m, label]) => (
              <option key={m} value={m}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label>
        Name <span className="muted small">{jobId ? "optional" : "needed when there's no customer"}</span>
        <input
          name="title"
          maxLength={120}
          defaultValue={values.title}
          placeholder="e.g. Hail inspection, team meeting"
        />
      </label>
      <label>
        Where <span className="muted small">the job's address if left blank</span>
        <input name="location" maxLength={200} value={location} onChange={(e) => setLocation(e.target.value)} />
      </label>
      <label>
        Notes
        <textarea name="notes" rows={3} maxLength={2000} defaultValue={values.notes} />
      </label>
      <label className="check-inline">
        <input type="checkbox" name="overlap" /> Book anyway if they already have something then
      </label>
      <button className="btn btn-primary" type="submit">
        {values.id ? "Save changes" : "Book appointment"}
      </button>
    </form>
  );
}
