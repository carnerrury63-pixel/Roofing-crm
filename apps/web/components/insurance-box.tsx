"use client";

import { useEffect, useRef, useState } from "react";

type Card = {
  name: string;
  directoryId: string | null;
  claimsPhone: string | null;
  claimsPhoneNote: string | null;
  existingClaimsPhone: string | null;
  customerServicePhone: string | null;
  claimsFax: string | null;
  newClaimEmail: string | null;
  existingClaimEmail: string | null;
  documentationEmail: string | null;
  supplementEmail: string | null;
  cocEmail: string | null;
  portalUrl: string | null;
  mailingAddress: string | null;
  hours: string | null;
  instructions: string | null;
  companyNotes: string | null;
  localOffice: string | null;
  verificationStatus: string;
  verifiedOn: string | null;
  sourceNote: string | null;
  contacts: {
    id: string;
    name: string;
    role: string;
    phone: string | null;
    email: string | null;
    area: string | null;
  }[];
};

export type InsuranceBoxProps = {
  jobId: string;
  customerName: string;
  canEdit: boolean;
  desk: {
    carrier: Card | null;
    claimNumber: string;
    policyNumber: string;
    dateOfLoss: string | null;
    causeOfLoss: string;
    underwriter: string;
    fieldAdjuster: { name: string; phone: string; email: string };
    deskAdjuster: { name: string; phone: string; email: string };
    supplementContact: string;
    docsTo: string;
    assignedUserId: string | null;
    assignedName: string | null;
    adjusterMeetingOn: string | null;
    status: string;
    notes: string;
    nextFollowUp: string | null;
    log: {
      id: string;
      kind: string;
      withWhom: string | null;
      outcome: string | null;
      notes: string | null;
      followUpOn: string | null;
      by: string | null;
      at: string;
    }[];
  };
  team: { userId: string; name: string }[];
  statuses: Record<string, string>;
  causes: Record<string, string>;
  kinds: Record<string, string>;
  outcomes: Record<string, string>;
  problems: string[];
  saved: string | null;
  today: string;
  docs: Record<string, string>;
  hasCertificate: boolean;
  hasInvoice: boolean;
};

type Hit = {
  key: string;
  name: string;
  parent: string | null;
  claimsPhone: string | null;
  favorite: boolean;
  local: boolean;
  alsoKnownAs: string[];
};

const fmt = (d: string) => (/^\d{10}$/.test(d) ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d);
const digits = (s: string) => {
  const d = s.replace(/\D/g, "");
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
};
const tel = (s: string) => `tel:+1${digits(s)}`;
const prettyDate = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
        new Date(`${iso}T12:00:00Z`),
      )
    : "—";

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  if (!text) return null;
  return (
    <button
      type="button"
      className="btn btn-quiet ins-action"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          const el = document.createElement("textarea");
          el.value = text;
          document.body.appendChild(el);
          el.select();
          document.execCommand("copy");
          el.remove();
        }
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

function CarrierPicker({ jobId, current }: { jobId: string; current: string | null }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(!current);
  const form = useRef<HTMLFormElement>(null);
  const chosen = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/carriers?q=${encodeURIComponent(q)}`, { signal: ctl.signal });
        if (r.ok) setHits(((await r.json()) as { hits: Hit[] }).hits);
      } catch {
        // typing again cancels the last search
      }
    }, 160);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, open]);
  if (!open) {
    return (
      <button type="button" className="link-btn" onClick={() => setOpen(true)}>
        Change carrier
      </button>
    );
  }
  return (
    <form ref={form} className="ins-picker" method="post" action={`/api/jobs/${jobId}/insurance`}>
      <input type="hidden" name="action" value="carrier" />
      <input ref={chosen} type="hidden" name="carrier" value="" />
      <input
        className="ins-search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search carriers: State Farm, SF, USAA, NatGen…"
        aria-label="Search insurance carriers"
        autoComplete="off"
      />
      <ul className="ins-hits" role="listbox">
        {hits.map((h) => (
          <li key={h.key}>
            <button
              type="button"
              role="option"
              aria-selected="false"
              onClick={() => {
                if (chosen.current) chosen.current.value = h.key;
                form.current?.requestSubmit();
              }}
            >
              <strong>
                {h.favorite ? "★ " : ""}
                {h.name}
              </strong>
              <span>
                {h.local ? "Your company's carrier" : h.parent ? `Part of ${h.parent}` : ""}
                {h.alsoKnownAs.length > 0 && ` · also ${h.alsoKnownAs.slice(0, 2).join(", ")}`}
                {h.claimsPhone ? ` · ${fmt(h.claimsPhone)}` : " · no verified number"}
              </span>
            </button>
          </li>
        ))}
        {hits.length === 0 && q && (
          <li className="muted small">No match. Add a local carrier in Settings, Insurance carriers.</li>
        )}
      </ul>
      {current && (
        <button type="button" className="link-btn" onClick={() => setOpen(false)}>
          Keep {current}
        </button>
      )}
    </form>
  );
}

/** The Insurance box at the top of an insurance job: one tap to call, copy, email or log. */
export function InsuranceBox(p: InsuranceBoxProps) {
  const { desk, jobId } = p;
  const c = desk.carrier;
  const [justCalled, setJustCalled] = useState<string | null>(null);
  const subject = `Claim #${desk.claimNumber || "[claim number]"} — ${p.customerName}`;
  const adjuster =
    desk.fieldAdjuster.name || desk.fieldAdjuster.phone || desk.fieldAdjuster.email
      ? desk.fieldAdjuster
      : desk.deskAdjuster;
  const adjusterLabel = adjuster === desk.fieldAdjuster ? "field adjuster" : "desk adjuster";
  // Job-specific adjusters come first; the carrier's general addresses only where published for documents.
  const claimsEmail = c?.documentationEmail ?? c?.existingClaimEmail ?? null;

  const noteDialer = (withWhom: string) => {
    const body = new FormData();
    body.set("action", "dialer");
    body.set("with", withWhom);
    void fetch(`/api/jobs/${jobId}/insurance`, { method: "POST", body, keepalive: true }).catch(() => undefined);
    setJustCalled(withWhom);
  };

  return (
    <section className="panel span-all ins-box" id="insurance" data-jump="Insurance">
      <div className="panel-head">
        <h2 className="section-title">Insurance{c ? <span className="ins-carrier"> · {c.name}</span> : null}</h2>
        <span className={`ins-status st-${desk.status}`}>{p.statuses[desk.status] ?? desk.status}</span>
      </div>
      {p.saved && <p className="notice notice-ok">{p.saved}</p>}
      {p.problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          {p.problems.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </div>
      )}

      {p.canEdit && <CarrierPicker jobId={jobId} current={c?.name ?? null} />}

      {c && (
        <>
          <div className="ins-call">
            {c.claimsPhone ? (
              <a
                className="btn btn-primary ins-call-btn"
                href={tel(c.claimsPhone)}
                onClick={() => noteDialer(`${c.name} claims`)}
              >
                Call claims department
                <span>{fmt(c.claimsPhone)}</span>
              </a>
            ) : (
              <p className="ins-nophone">
                No verified claims number for {c.name}. Use the number on the homeowner&apos;s policy.
              </p>
            )}
            {c.claimsPhoneNote && <p className="ins-menu">{c.claimsPhoneNote}</p>}
          </div>
          <div className="ins-actions">
            {c.claimsPhone && <CopyButton text={fmt(c.claimsPhone)} label="Copy number" />}
            {adjuster.phone && (
              <a
                className="btn btn-quiet ins-action"
                href={tel(adjuster.phone)}
                onClick={() => noteDialer(adjuster.name || "Adjuster")}
              >
                Call adjuster
              </a>
            )}
            {adjuster.email && (
              <a
                className="btn btn-quiet ins-action"
                href={`mailto:${adjuster.email}?subject=${encodeURIComponent(subject)}`}
              >
                Email adjuster
              </a>
            )}
            {claimsEmail && (
              <a
                className="btn btn-quiet ins-action"
                href={`mailto:${claimsEmail}?subject=${encodeURIComponent(subject)}`}
              >
                Email claims
              </a>
            )}
            {c.portalUrl && (
              <a className="btn btn-quiet ins-action" href={c.portalUrl} target="_blank" rel="noopener noreferrer">
                Claims portal
              </a>
            )}
            <CopyButton text={desk.claimNumber} label="Copy claim #" />
            <CopyButton text={desk.policyNumber} label="Copy policy #" />
            <a className="btn btn-quiet ins-action" href="#ins-log">
              Log a call
            </a>
            <a className="btn btn-quiet ins-action" href="#ins-log">
              Follow-up
            </a>
          </div>
        </>
      )}

      {justCalled && (
        <form className="ins-after-call" method="post" action={`/api/jobs/${jobId}/insurance`}>
          <input type="hidden" name="action" value="log" />
          <input type="hidden" name="kind" value={justCalled.endsWith("claims") ? "call_carrier" : "call_adjuster"} />
          <input type="hidden" name="with" value={justCalled} />
          <strong>How did the call with {justCalled} go?</strong>
          <div className="ins-outcomes">
            {(["reached", "voicemail", "no_answer", "wrong_number"] as const).map((o) => (
              <label key={o} className="check-inline">
                <input type="radio" name="outcome" value={o} /> {p.outcomes[o]}
              </label>
            ))}
          </div>
          <input name="notes" placeholder="Notes (optional)" maxLength={4000} />
          <label className="ins-inline">
            Follow up on <input name="follow_up" type="date" min={p.today} />
          </label>
          <div className="ins-row-btns">
            <button className="btn btn-primary btn-sm" type="submit">
              Save
            </button>
            <button className="btn btn-quiet btn-sm" type="button" onClick={() => setJustCalled(null)}>
              Skip
            </button>
          </div>
        </form>
      )}

      <dl className="ins-facts">
        <div>
          <dt>Claim #</dt>
          <dd className="mono">{desk.claimNumber || "—"}</dd>
        </div>
        <div>
          <dt>Policy #</dt>
          <dd className="mono">{desk.policyNumber || "—"}</dd>
        </div>
        <div>
          <dt>Date of loss</dt>
          <dd>
            {prettyDate(desk.dateOfLoss)}
            {desk.causeOfLoss ? ` · ${p.causes[desk.causeOfLoss] ?? ""}` : ""}
          </dd>
        </div>
        <div>
          <dt>Adjuster</dt>
          <dd>
            {adjuster.name || "—"}
            {adjuster.name && <small className="muted"> ({adjusterLabel})</small>}
          </dd>
        </div>
        <div>
          <dt>Adjuster phone</dt>
          <dd>{adjuster.phone ? <a href={tel(adjuster.phone)}>{fmt(adjuster.phone)}</a> : "—"}</dd>
        </div>
        <div>
          <dt>Adjuster email</dt>
          <dd className="ins-break">
            {adjuster.email ? <a href={`mailto:${adjuster.email}`}>{adjuster.email}</a> : "—"}
          </dd>
        </div>
        <div>
          <dt>Adjuster appointment</dt>
          <dd>{prettyDate(desk.adjusterMeetingOn)}</dd>
        </div>
        <div>
          <dt>Next follow-up</dt>
          <dd className={desk.nextFollowUp && desk.nextFollowUp <= p.today ? "ins-due" : undefined}>
            {prettyDate(desk.nextFollowUp)}
          </dd>
        </div>
      </dl>

      {p.canEdit && (
        <details className="ins-section">
          <summary>Claim details</summary>
          <form className="form-grid ins-form" method="post" action={`/api/jobs/${jobId}/insurance`}>
            <input type="hidden" name="action" value="details" />
            <label>
              Claim number
              <input name="claim" maxLength={60} defaultValue={desk.claimNumber} />
            </label>
            <label>
              Policy number
              <input name="policy" maxLength={60} defaultValue={desk.policyNumber} />
            </label>
            <label>
              Date of loss
              <input name="loss" type="date" max={p.today} defaultValue={desk.dateOfLoss ?? ""} />
            </label>
            <label>
              Cause of loss
              <select name="cause" defaultValue={desk.causeOfLoss}>
                <option value="">Not set</option>
                {Object.entries(p.causes).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Claim status
              <select name="status" defaultValue={desk.status}>
                {Object.entries(p.statuses).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Actual underwriting company <small className="muted">from the policy</small>
              <input name="underwriter" maxLength={120} defaultValue={desk.underwriter} />
            </label>
            <label>
              Field adjuster
              <input name="field_name" maxLength={80} defaultValue={desk.fieldAdjuster.name} />
            </label>
            <label>
              Field adjuster phone
              <input name="field_phone" inputMode="tel" maxLength={30} defaultValue={desk.fieldAdjuster.phone} />
            </label>
            <label>
              Field adjuster email
              <input name="field_email" type="email" maxLength={320} defaultValue={desk.fieldAdjuster.email} />
            </label>
            <label>
              Desk adjuster
              <input name="desk_name" maxLength={80} defaultValue={desk.deskAdjuster.name} />
            </label>
            <label>
              Desk adjuster phone
              <input name="desk_phone" inputMode="tel" maxLength={30} defaultValue={desk.deskAdjuster.phone} />
            </label>
            <label>
              Desk adjuster email
              <input name="desk_email" type="email" maxLength={320} defaultValue={desk.deskAdjuster.email} />
            </label>
            <label>
              Supplement contact
              <input name="supplement_contact" maxLength={200} defaultValue={desk.supplementContact} />
            </label>
            <label>
              Send claim documents to <small className="muted">a verified address</small>
              <input name="docs_to" type="email" maxLength={320} defaultValue={desk.docsTo} />
            </label>
            <label>
              Handled by
              <select name="assigned" defaultValue={desk.assignedUserId ?? ""}>
                <option value="">Nobody yet</option>
                {p.team.map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Adjuster appointment
              <input name="meeting" type="date" defaultValue={desk.adjusterMeetingOn ?? ""} />
            </label>
            <label>
              Next follow-up
              <input name="follow_up" type="date" defaultValue={desk.nextFollowUp ?? ""} />
            </label>
            <label className="span-2">
              Claim notes
              <textarea name="notes" rows={3} maxLength={4000} defaultValue={desk.notes} />
            </label>
            <div className="form-actions">
              <button className="btn btn-primary" type="submit">
                Save claim details
              </button>
            </div>
          </form>
        </details>
      )}

      {c && (
        <details className="ins-section">
          <summary>{c.name} contact details</summary>
          <dl className="ins-contact">
            {c.existingClaimsPhone && (
              <>
                <dt>Existing claims</dt>
                <dd>
                  <a href={tel(c.existingClaimsPhone)}>{fmt(c.existingClaimsPhone)}</a>
                </dd>
              </>
            )}
            {c.customerServicePhone && (
              <>
                <dt>General / customer service</dt>
                <dd>
                  <a href={tel(c.customerServicePhone)}>{fmt(c.customerServicePhone)}</a>
                </dd>
              </>
            )}
            {c.claimsFax && (
              <>
                <dt>Claims fax</dt>
                <dd>{fmt(c.claimsFax)}</dd>
              </>
            )}
            {c.documentationEmail && (
              <>
                <dt>Claim documents email</dt>
                <dd className="ins-break">{c.documentationEmail}</dd>
              </>
            )}
            {c.existingClaimEmail && c.existingClaimEmail !== c.documentationEmail && (
              <>
                <dt>Existing claim email</dt>
                <dd className="ins-break">{c.existingClaimEmail}</dd>
              </>
            )}
            {c.supplementEmail && (
              <>
                <dt>Supplements email</dt>
                <dd className="ins-break">{c.supplementEmail}</dd>
              </>
            )}
            {c.newClaimEmail && (
              <>
                <dt>New claims only (not for documents)</dt>
                <dd className="ins-break">{c.newClaimEmail}</dd>
              </>
            )}
            {c.mailingAddress && (
              <>
                <dt>Claims mail</dt>
                <dd>{c.mailingAddress}</dd>
              </>
            )}
            {c.hours && (
              <>
                <dt>Hours</dt>
                <dd>{c.hours}</dd>
              </>
            )}
            {c.localOffice && (
              <>
                <dt>Your local office</dt>
                <dd>{c.localOffice}</dd>
              </>
            )}
          </dl>
          {c.instructions && <p className="ins-instructions">{c.instructions}</p>}
          {c.companyNotes && <p className="ins-instructions">Your notes: {c.companyNotes}</p>}
          {c.contacts.length > 0 && (
            <ul className="ins-contacts">
              {c.contacts.map((x) => (
                <li key={x.id}>
                  <strong>{x.name}</strong> <span className="muted small">{x.area}</span>
                  {x.phone && (
                    <a href={tel(x.phone)} onClick={() => noteDialer(x.name)}>
                      {fmt(x.phone)}
                    </a>
                  )}
                  {x.email && <a href={`mailto:${x.email}?subject=${encodeURIComponent(subject)}`}>{x.email}</a>}
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">
            {c.verificationStatus === "verified"
              ? `Verified ${c.verifiedOn ?? ""}`
              : c.verificationStatus === "researched"
                ? "From RooferPrime's carrier research; due a recheck."
                : c.verificationStatus === "company"
                  ? "Your company's own carrier."
                  : "Not yet verified."}
          </p>
          {c.directoryId && (
            <details>
              <summary className="small">Report wrong or out-of-date details</summary>
              <form className="ins-report" method="post" action={`/api/jobs/${jobId}/insurance`}>
                <input type="hidden" name="action" value="report" />
                <input type="hidden" name="carrier" value={c.directoryId} />
                <select name="field" defaultValue="claims_phone">
                  <option value="claims_phone">Claims phone</option>
                  <option value="email">Email</option>
                  <option value="website">Website</option>
                  <option value="address">Mailing address</option>
                  <option value="name">Name</option>
                  <option value="other">Something else</option>
                </select>
                <input
                  name="note"
                  required
                  maxLength={1000}
                  placeholder="What's wrong, and the right details if you know them"
                />
                <button className="btn btn-quiet btn-sm" type="submit">
                  Send report
                </button>
              </form>
            </details>
          )}
        </details>
      )}

      {p.canEdit && <ClaimEmail {...p} />}

      <details className="ins-section" id="ins-log" open>
        <summary>Calls, emails and notes ({desk.log.length})</summary>
        <form className="ins-log-form" method="post" action={`/api/jobs/${jobId}/insurance`}>
          <input type="hidden" name="action" value="log" />
          <select name="kind" defaultValue="call_carrier" aria-label="What happened">
            {Object.entries(p.kinds)
              .filter(([k]) => k !== "dialer_opened")
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
          <input name="with" maxLength={120} placeholder="With whom (optional)" />
          <select name="outcome" defaultValue="" aria-label="Outcome">
            <option value="">No outcome</option>
            {Object.entries(p.outcomes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input name="notes" maxLength={4000} placeholder="Notes" />
          <label className="ins-inline">
            Follow up on <input name="follow_up" type="date" min={p.today} />
          </label>
          <button className="btn btn-quiet btn-sm" type="submit">
            Add
          </button>
        </form>
        <ol className="ins-log">
          {desk.log.map((l) => (
            <li key={l.id}>
              <span className="ins-log-when">{l.at}</span>
              <span>
                <strong>{p.kinds[l.kind] ?? l.kind}</strong>
                {l.withWhom ? ` · ${l.withWhom}` : ""}
                {l.outcome ? ` · ${p.outcomes[l.outcome] ?? l.outcome}` : ""}
                {l.followUpOn ? ` · follow up ${prettyDate(l.followUpOn)}` : ""}
                {l.notes && <span className="ins-log-notes">{l.notes}</span>}
                {l.by && <small className="muted"> — {l.by}</small>}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

/** Prepare a claim email: pick what it is and a verified address; it waits in the Outbox for approval. */
function ClaimEmail(p: InsuranceBoxProps) {
  const [doc, setDoc] = useState("inspection_report");
  const { desk } = p;
  const c = desk.carrier;
  const options: { address: string; label: string; confirm: boolean }[] = [];
  const add = (address: string | null | undefined, label: string, confirm = false) => {
    const a = (address ?? "").trim().toLowerCase();
    if (a && !options.some((o) => o.address === a)) options.push({ address: a, label, confirm });
  };
  add(desk.docsTo, "Documents address on this claim");
  add(desk.fieldAdjuster.email, `Field adjuster${desk.fieldAdjuster.name ? ` (${desk.fieldAdjuster.name})` : ""}`);
  add(desk.deskAdjuster.email, `Desk adjuster${desk.deskAdjuster.name ? ` (${desk.deskAdjuster.name})` : ""}`);
  if (c) {
    if (doc === "certificate") add(c.cocEmail, `${c.name} certificates`);
    if (doc === "supplement") add(c.supplementEmail, `${c.name} supplements`);
    add(c.documentationEmail, `${c.name} claim documents`);
    add(c.existingClaimEmail, `${c.name} existing claims`, true);
  }
  const [to, setTo] = useState("");
  const chosen = options.find((o) => o.address === to) ?? options[0];
  const attachments = [
    ...((doc === "certificate" || doc === "proof_of_completion" || doc === "depreciation") && p.hasCertificate
      ? ["Link to the signed certificate of completion"]
      : []),
    ...((doc === "final_invoice" || doc === "depreciation") && p.hasInvoice ? ["Link to the invoice"] : []),
  ];
  return (
    <details className="ins-section">
      <summary>Prepare a claim email</summary>
      {options.length === 0 ? (
        <p className="small muted">
          No verified address yet. Add the adjuster&apos;s email in Claim details, or a confirmed documents email for
          this carrier in Settings, Insurance carriers.
        </p>
      ) : (
        <form className="ins-form form-grid" method="post" action={`/api/jobs/${p.jobId}/insurance`}>
          <input type="hidden" name="action" value="email" />
          <label>
            What you&apos;re sending
            <select name="doc" value={doc} onChange={(e) => setDoc(e.target.value)}>
              {Object.entries(p.docs).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Send to
            <select name="to" value={chosen?.address ?? ""} onChange={(e) => setTo(e.target.value)}>
              {options.map((o) => (
                <option key={o.address} value={o.address}>
                  {o.label}: {o.address}
                </option>
              ))}
            </select>
          </label>
          <label className="span-2">
            Message{" "}
            <small className="muted">optional; claim number, insured, address and your signature are added</small>
            <textarea name="note" rows={3} maxLength={4000} />
          </label>
          <div className="span-2 ins-preview">
            <strong>
              Subject: Claim #{desk.claimNumber || "[claim number]"} — {p.customerName} — {p.docs[doc]}
            </strong>
            <span>To: {chosen?.address}</span>
            <span>
              Included:{" "}
              {attachments.length
                ? attachments.join(", ")
                : "no links (attach files when you approve it, or add them to the message)"}
            </span>
          </div>
          {chosen?.confirm && (
            <label className="check-inline span-2">
              <input type="checkbox" name="confirm" /> I&apos;ve confirmed {chosen.address} accepts this document
            </label>
          )}
          <div className="form-actions">
            <button className="btn btn-quiet" type="submit">
              Put in the Outbox for approval
            </button>
          </div>
        </form>
      )}
    </details>
  );
}
