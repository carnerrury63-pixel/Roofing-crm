// Email from the company's own Gmail or Outlook. One mailbox per company, connected by the owner with a
// send-only permission. The key Google or Microsoft gives back is stored locked with a server-side key that
// never touches the database. Messages go out only from the Outbox, and only once someone approved them (or
// the company's own send rule says they go by themselves) after the mailbox was connected.
import { createCipheriv, createHash, createDecipheriv, randomBytes } from "node:crypto";
import type { PlatformTx, TenantTx } from "./tenant-db.js";

export type MailProvider = "google" | "microsoft";
export const MAIL_PROVIDER_NAMES: Record<MailProvider, string> = { google: "Gmail", microsoft: "Outlook" };
export const MAX_SEND_ATTEMPTS = 3;

// ---------- Locking the provider's key ----------

/** The server's 32-byte locking key, from MAIL_TOKEN_KEY (base64 or hex). Null if it isn't set or is wrong. */
export function mailKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const raw = env.MAIL_TOKEN_KEY?.trim();
  if (!raw) return null;
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
  if (/^[A-Za-z0-9+/]{43}=$/.test(raw)) return Buffer.from(raw, "base64");
  // A long password (an iPhone "strong password" is 20 characters) works too: it's turned into a key.
  if (raw.length >= 20) return createHash("sha256").update(`rooferprime-mail-key:${raw}`).digest();
  return null;
}

export function lockToken(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

/** Null if the locked text was changed or the key is different. */
export function unlockToken(locked: string, key: Buffer): string | null {
  const [v, iv, tag, body] = locked.split(".");
  if (v !== "v1" || !iv || !tag || !body) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ---------- The company's mailbox ----------

export type Mailbox = {
  id: string;
  provider: MailProvider;
  email: string;
  displayName: string;
  connectedAt: Date;
  connectedByName: string | null;
  lastSentAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
};

type MailboxRow = {
  id: string;
  provider: MailProvider;
  email: string;
  display_name: string;
  connected_at: Date;
  connected_by_name: string | null;
  last_sent_at: Date | null;
  last_error: string | null;
  last_error_at: Date | null;
};

const audit = (tx: TenantTx, actor: string | null, action: string, entity: string, id: string | null, data: object) =>
  tx.query("INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, $3, $4, $5)", [
    actor,
    action,
    entity,
    id,
    JSON.stringify(data),
  ]);

/** The connected mailbox, without its key. */
export async function currentMailbox(tx: TenantTx): Promise<Mailbox | null> {
  const r = await tx.one<MailboxRow>(
    `SELECT m.id, m.provider, m.email, m.display_name, m.connected_at, u.name AS connected_by_name, m.last_sent_at,
            m.last_error, m.last_error_at
       FROM mail_connections m LEFT JOIN users u ON u.id = m.connected_by
      WHERE m.disconnected_at IS NULL`,
  );
  if (!r) return null;
  return {
    id: r.id,
    provider: r.provider,
    email: r.email,
    displayName: r.display_name,
    connectedAt: r.connected_at,
    connectedByName: r.connected_by_name,
    lastSentAt: r.last_sent_at,
    lastError: r.last_error,
    lastErrorAt: r.last_error_at,
  };
}

/** Connects a mailbox, replacing any earlier one. */
export async function saveMailbox(
  tx: TenantTx,
  input: { provider: MailProvider; email: string; displayName: string; tokenLocked: string; userId: string },
): Promise<string> {
  const email = input.email.trim().toLowerCase().slice(0, 254);
  await tx.query(
    `UPDATE mail_connections SET disconnected_at = now(), disconnected_by = $1, token_locked = NULL
      WHERE disconnected_at IS NULL`,
    [input.userId],
  );
  const row = await tx.one<{ id: string }>(
    `INSERT INTO mail_connections (provider, email, display_name, token_locked, connected_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [input.provider, email, input.displayName.slice(0, 120), input.tokenLocked, input.userId],
  );
  if (!row) throw new Error("The mailbox couldn't be saved.");
  await audit(tx, input.userId, "mail.connected", "settings", null, { provider: input.provider, email });
  return row.id;
}

/** Forgets the mailbox's key. Nothing sends until one is connected again. */
export async function disconnectMailbox(tx: TenantTx, userId: string): Promise<boolean> {
  const rows = await tx.query<{ email: string }>(
    `UPDATE mail_connections SET disconnected_at = now(), disconnected_by = $1, token_locked = NULL
      WHERE disconnected_at IS NULL RETURNING email`,
    [userId],
  );
  if (rows[0]) await audit(tx, userId, "mail.disconnected", "settings", null, { email: rows[0].email });
  return rows.length > 0;
}

/** The mailbox with its locked key, for sending. */
export async function mailboxForSending(tx: TenantTx): Promise<{
  id: string;
  provider: MailProvider;
  email: string;
  displayName: string;
  tokenLocked: string;
  connectedAt: Date;
} | null> {
  const r = await tx.one<{
    id: string;
    provider: MailProvider;
    email: string;
    display_name: string;
    token_locked: string;
    connected_at: Date;
  }>(
    "SELECT id, provider, email, display_name, token_locked, connected_at FROM mail_connections WHERE disconnected_at IS NULL",
  );
  return r
    ? {
        id: r.id,
        provider: r.provider,
        email: r.email,
        displayName: r.display_name,
        tokenLocked: r.token_locked,
        connectedAt: r.connected_at,
      }
    : null;
}

/** A new key from the provider (they sometimes hand out a fresh one). */
export async function replaceMailboxToken(tx: TenantTx, id: string, tokenLocked: string): Promise<void> {
  await tx.query("UPDATE mail_connections SET token_locked = $2 WHERE id = $1 AND disconnected_at IS NULL", [
    id,
    tokenLocked,
  ]);
}

export async function noteMailboxResult(tx: TenantTx, id: string, error: string | null): Promise<void> {
  if (error) {
    await tx.query("UPDATE mail_connections SET last_error = $2, last_error_at = now() WHERE id = $1", [
      id,
      error.slice(0, 500),
    ]);
  } else {
    await tx.query(
      "UPDATE mail_connections SET last_sent_at = now(), last_error = NULL, last_error_at = NULL WHERE id = $1",
      [id],
    );
  }
}

// ---------- Queuing and sending ----------

export type Attachment = { kind: "agreement" | "quote"; id: string };

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
export const isEmail = (v: string) => v.length <= 254 && EMAIL_RE.test(v);

/**
 * Puts an email to the homeowner in the Outbox, ready to go, because a person asked for it just now.
 * The homeowner's address comes from the job; one can be typed in instead.
 */
export async function queueHomeownerEmail(
  tx: TenantTx,
  input: {
    jobId: string;
    kind: "homeowner_quote" | "homeowner_contract" | "homeowner_portal";
    subject: string;
    body: string;
    attachments: Attachment[];
    userId: string;
    toAddress?: string | null;
  },
): Promise<{ id: string } | { problem: string }> {
  const job = await tx.one<{ name: string; email: string | null }>(
    "SELECT c.name, c.email FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = $1",
    [input.jobId],
  );
  if (!job) return { problem: "That job wasn't found." };
  const to = (input.toAddress?.trim() || job.email || "").toLowerCase();
  if (!to) return { problem: "Add the homeowner's email first." };
  if (!isEmail(to)) return { problem: "That email address doesn't look right." };
  const subject = input.subject.replace(/\s+/g, " ").trim().slice(0, 200);
  const body = input.body.trim().slice(0, 20000);
  if (!subject || !body) return { problem: "The email needs a subject and a message." };
  const row = await tx.one<{ id: string }>(
    `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, reason, approved_by,
                         approved_at, attachments, created_by)
     VALUES ($1, $2, 'email', $3, $4, $5, $6, 'ready', 'Sending now.', $7, now(), $8, $7) RETURNING id`,
    [input.jobId, input.kind, job.name, to, subject, body, input.userId, JSON.stringify(input.attachments.slice(0, 5))],
  );
  if (!row) return { problem: "The email couldn't be saved. Try again." };
  await audit(tx, input.userId, "outbox.queued", "outbox", row.id, { kind: input.kind, to });
  return { id: row.id };
}

/** A test email to the mailbox itself. */
export async function queueTestEmail(tx: TenantTx, to: string, companyName: string, userId: string): Promise<string> {
  const row = await tx.one<{ id: string }>(
    `INSERT INTO outbox (kind, channel, to_name, to_address, subject, body, status, reason, approved_by, approved_at)
     VALUES ('mail_test', 'email', $1, $2, $3, $4, 'ready', 'Sending now.', $5, now()) RETURNING id`,
    [
      companyName,
      to,
      `Test email from ${companyName}`,
      `This is a test from your CRM. Quotes, contracts and other emails you approve in the Outbox will come from this address.`,
      userId,
    ],
  );
  if (!row) throw new Error("The test email couldn't be saved.");
  return row.id;
}

export type SendableEmail = {
  id: string;
  jobId: string | null;
  kind: string;
  toName: string;
  toAddress: string;
  subject: string;
  body: string;
  attachments: Attachment[];
  attempts: number;
};

/**
 * Emails ready to go out. Only ones approved (or made) after the mailbox was connected go by themselves, so
 * connecting never sends a backlog nobody looked at; older ones go when someone presses Send on them.
 */
export async function emailsToSend(
  tx: TenantTx,
  opts: { connectedAt: Date; ids?: string[]; limit?: number },
): Promise<SendableEmail[]> {
  const ids = (opts.ids ?? []).slice(0, 50);
  const rows = await tx.query<{
    id: string;
    job_id: string | null;
    kind: string;
    to_name: string;
    to_address: string;
    subject: string;
    body: string;
    attachments: Attachment[];
    attempts: number;
  }>(
    `SELECT id, job_id, kind, to_name, to_address, subject, body, attachments, attempts FROM outbox
      WHERE channel = 'email' AND status = 'ready' AND to_address IS NOT NULL AND attempts < $1
        AND (last_try_at IS NULL OR last_try_at < now() - interval '2 minutes')
        AND (${ids.length ? "id = ANY($4::uuid[]) AND $2::timestamptz IS NOT NULL" : "coalesce(approved_at, created_at) >= $2::timestamptz"})
      ORDER BY created_at LIMIT $3`,
    ids.length
      ? [MAX_SEND_ATTEMPTS, opts.connectedAt, opts.limit ?? 20, ids]
      : [MAX_SEND_ATTEMPTS, opts.connectedAt, opts.limit ?? 20],
  );
  return rows.map((r) => ({
    id: r.id,
    jobId: r.job_id,
    kind: r.kind,
    toName: r.to_name,
    toAddress: r.to_address,
    subject: r.subject,
    body: r.body,
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    attempts: r.attempts,
  }));
}

/** Ready email with who put it in the Outbox, so it can go from their own address. No time gate: the caller decides. */
export async function readyEmails(
  tx: TenantTx,
  opts: { ids?: string[]; limit?: number } = {},
): Promise<(SendableEmail & { createdBy: string | null; since: Date })[]> {
  const ids = (opts.ids ?? []).slice(0, 50);
  const rows = await tx.query<{
    id: string;
    job_id: string | null;
    kind: string;
    to_name: string;
    to_address: string;
    subject: string;
    body: string;
    attachments: Attachment[];
    attempts: number;
    created_by: string | null;
    since: Date;
  }>(
    `SELECT id, job_id, kind, to_name, to_address, subject, body, attachments, attempts, created_by,
            coalesce(approved_at, created_at) AS since FROM outbox
      WHERE channel = 'email' AND status = 'ready' AND to_address IS NOT NULL AND attempts < $1
        AND (last_try_at IS NULL OR last_try_at < now() - interval '2 minutes')
        ${ids.length ? "AND id = ANY($3::uuid[])" : ""}
      ORDER BY created_at LIMIT $2`,
    ids.length ? [MAX_SEND_ATTEMPTS, opts.limit ?? 20, ids] : [MAX_SEND_ATTEMPTS, opts.limit ?? 20],
  );
  return rows.map((r) => ({
    id: r.id,
    jobId: r.job_id,
    kind: r.kind,
    toName: r.to_name,
    toAddress: r.to_address,
    subject: r.subject,
    body: r.body,
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    attempts: r.attempts,
    createdBy: r.created_by,
    since: r.since,
  }));
}

/**
 * Takes one email to send, so two senders (the regular run and a Send button) never both send it. The claim
 * lapses after two minutes in case a sender stops halfway.
 */
export async function claimEmail(tx: TenantTx, id: string): Promise<boolean> {
  const rows = await tx.query(
    `UPDATE outbox SET last_try_at = now() WHERE id = $1 AND status = 'ready'
        AND (last_try_at IS NULL OR last_try_at < now() - interval '2 minutes') RETURNING id`,
    [id],
  );
  return rows.length > 0;
}

export async function markEmailSent(tx: TenantTx, id: string, from: string, messageId: string | null): Promise<void> {
  await tx.query(
    `UPDATE outbox SET status = 'sent', reason = '', sent_at = now(), from_address = $2, provider_message_id = $3,
            attempts = attempts + 1, last_try_at = now() WHERE id = $1`,
    [id, from, messageId?.slice(0, 300) ?? null],
  );
}

/** A failed try. After a few, the message stops and says why, for a person to look at. */
export async function markEmailFailed(tx: TenantTx, id: string, why: string, permanent = false): Promise<void> {
  await tx.query(
    `UPDATE outbox SET attempts = attempts + 1, last_try_at = now(),
            status = CASE WHEN $3 OR attempts + 1 >= $4 THEN 'failed' ELSE status END,
            reason = $2 WHERE id = $1`,
    [id, why.slice(0, 400), permanent, MAX_SEND_ATTEMPTS],
  );
}

/** Which companies (and divisions) have email waiting and a mailbox to send it, for the regular send run. */
export async function companiesWithEmailToSend(tx: PlatformTx): Promise<{ tenantId: string; division: string }[]> {
  // A company mailbox, or the person who wrote the email linked their own (only email after they linked it).
  const rows = await tx.query<{ tenant_id: string; division: string }>(
    `SELECT DISTINCT o.tenant_id, o.division FROM outbox o
      WHERE o.channel = 'email' AND o.status = 'ready' AND o.to_address IS NOT NULL AND o.attempts < $1
        AND (EXISTS (SELECT 1 FROM mail_connections m WHERE m.tenant_id = o.tenant_id AND m.disconnected_at IS NULL
                       AND coalesce(o.approved_at, o.created_at) >= m.connected_at)
          OR EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = o.created_by AND i.unlinked_at IS NULL
                       AND i.blocked_at IS NULL AND i.can_send AND i.token_locked IS NOT NULL
                       AND coalesce(o.approved_at, o.created_at) >= i.linked_at))
      LIMIT 200`,
    [MAX_SEND_ATTEMPTS],
  );
  return rows.map((r) => ({ tenantId: r.tenant_id, division: r.division }));
}
