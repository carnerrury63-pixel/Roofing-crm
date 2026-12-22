"use client";

import { useState } from "react";
import { SuggestBox, type Suggestion } from "@/components/suggest-box";

/** Fills a field in the same form by name, so the person doesn't retype what we already have. */
function fill(el: HTMLElement, values: Record<string, string>) {
  const form = el.closest("form");
  if (!form) return;
  for (const [name, value] of Object.entries(values)) {
    const input = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`);
    if (input && value) {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
}
const phoneText = (p: string | null) => p ?? "";

/** The Name box on a new lead: a drop-down of customers you already have. Picking one fills in their details. */
export function LeadNameLookup({ defaultValue, invalid }: { defaultValue: string; invalid?: boolean }) {
  const [match, setMatch] = useState<Suggestion | null>(null);
  return (
    <>
      <SuggestBox
        name="name"
        mode="pick"
        defaultValue={defaultValue}
        valueOnPick={(s) => s.customerName}
        onPick={(s) => {
          setMatch(s);
          const box = document.querySelector<HTMLInputElement>('input[name="name"]');
          if (box)
            fill(box, {
              phone: phoneText(s.phone),
              email: s.email ?? "",
              street: s.street,
              city: s.city,
              state: s.state,
              zip: s.zip,
            });
        }}
        inputProps={{ required: true, maxLength: 120, "aria-invalid": invalid || undefined }}
      />
      {match && (
        <span className="hint lead-match">
          Filled in from {match.customerName}&apos;s job at {match.street}. Change anything that&apos;s different, or{" "}
          <a href={`/jobs/${match.jobId}`}>open that job</a>.
        </span>
      )}
    </>
  );
}

/** The Street box on a new lead: shows addresses you already have, so the same house doesn't become two leads. */
export function LeadStreetLookup({ defaultValue, invalid }: { defaultValue: string; invalid?: boolean }) {
  const [match, setMatch] = useState<Suggestion | null>(null);
  return (
    <>
      <SuggestBox
        name="street"
        mode="pick"
        defaultValue={defaultValue}
        valueOnPick={(s) => s.street}
        onPick={(s) => {
          setMatch(s);
          const box = document.querySelector<HTMLInputElement>('input[name="street"]');
          if (!box) return;
          const nameBox = box.closest("form")?.querySelector<HTMLInputElement>('input[name="name"]');
          fill(box, {
            city: s.city,
            state: s.state,
            zip: s.zip,
            ...(nameBox && nameBox.value.trim() === ""
              ? { name: s.customerName, phone: phoneText(s.phone), email: s.email ?? "" }
              : {}),
          });
        }}
        inputProps={{ required: true, maxLength: 160, "aria-invalid": invalid || undefined }}
      />
      {match && (
        <span className="hint lead-match">
          This address already has a job ({match.customerName}, {match.stageLabel}).{" "}
          <a href={`/jobs/${match.jobId}`}>Open it</a> instead, or keep going for a new job here.
        </span>
      )}
    </>
  );
}
