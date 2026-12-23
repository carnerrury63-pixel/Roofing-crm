/** A compact "Email it to the homeowner" form: to, subject and message, ready to edit, with the PDF attached. */
export function EmailHomeowner({
  jobId,
  what,
  to,
  subject,
  body,
  connected,
  canConnect,
  attachmentName,
}: {
  jobId: string;
  what: "quote" | "contract";
  to: string;
  subject: string;
  body: string;
  connected: boolean;
  canConnect: boolean;
  attachmentName: string;
}) {
  const label = what === "quote" ? "Email the quote" : "Email the agreement";
  if (!connected) {
    return (
      <p className="muted small email-hint">
        {label}:{" "}
        {canConnect ? (
          <a href="/settings/email">connect Gmail or Outlook</a>
        ) : (
          "ask the owner to connect Gmail or Outlook"
        )}{" "}
        first. It&apos;s free and sends from your own address.
      </p>
    );
  }
  return (
    <details className="email-home">
      <summary className="btn btn-quiet btn-sm">{label}</summary>
      <form method="post" action={`/api/jobs/${jobId}/email`} className="email-form">
        <input type="hidden" name="what" value={what} />
        <label>
          To
          <input name="to" type="email" defaultValue={to} required maxLength={254} placeholder="homeowner@email.com" />
        </label>
        <label>
          Subject
          <input name="subject" defaultValue={subject} required maxLength={200} />
        </label>
        <label>
          Message
          <textarea name="body" defaultValue={body} required rows={9} maxLength={20000} />
        </label>
        <p className="muted small">Attached: {attachmentName}</p>
        <button className="btn btn-primary btn-sm">Send</button>
      </form>
    </details>
  );
}
