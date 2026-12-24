import "server-only";
import {
  claimEmail,
  isDivision,
  lockToken,
  mailboxForSending,
  mailKey,
  markEmailFailed,
  markEmailSent,
  noteMailboxResult,
  noteSenderRevoked,
  readyEmails,
  replaceMailboxToken,
  replaceSenderToken,
  sendersFor,
  unlockToken,
  type MailProvider,
  type SendableEmail,
  type TenantTx,
} from "@reroof/db";
import { agreementPdf } from "./agreement-pdf";
import { accessToken, providerConfig, sendEmail, type OutgoingFile } from "./mail-providers";
import { quotePdf } from "./quote-email";
import { db } from "./server";

type Fetch = typeof fetch;

/** The files an email carries, made fresh so they're always current. */
async function filesFor(tx: TenantTx, m: SendableEmail): Promise<OutgoingFile[] | null> {
  const out: OutgoingFile[] = [];
  for (const a of m.attachments) {
    if (!m.jobId) return null;
    const made = a.kind === "agreement" ? await agreementPdf(tx, m.jobId, a.id) : await quotePdf(tx, m.jobId);
    if (!made) return null;
    out.push({ name: made.name, type: "application/pdf", bytes: made.bytes });
  }
  return out;
}

export type SendRun = { sent: number; failed: number; problem: string | null };

type From = {
  kind: "company" | "person";
  id: string;
  provider: MailProvider;
  email: string;
  displayName: string;
  tokenLocked: string;
  since: Date;
};

/**
 * Sends a company's ready email. Each email goes from the person who wrote it when they sign in with their own
 * Gmail or Outlook and allowed sending; otherwise from the company's connected mailbox. With ids, only those (a
 * Send button); without, everything approved since that address was connected (the regular run).
 */
export async function sendCompanyEmail(
  tenantId: string,
  division: string,
  opts: { ids?: string[]; f?: Fetch } = {},
): Promise<SendRun> {
  if (!isDivision(division)) return { sent: 0, failed: 0, problem: "Unknown division." };
  const run = <T>(fn: (tx: TenantTx) => Promise<T>) => db().withTenant(tenantId, fn, { division });
  const box = await run((tx) => mailboxForSending(tx));
  const list = await run((tx) => readyEmails(tx, { ...(opts.ids ? { ids: opts.ids } : {}), limit: 20 }));
  if (list.length === 0) {
    return { sent: 0, failed: 0, problem: box ? null : opts.ids ? NOT_CONNECTED : null };
  }
  const people = await db().platform((tx) =>
    sendersFor(
      tx,
      tenantId,
      list.map((m) => m.createdBy).filter((x): x is string => x !== null),
    ),
  );
  const company: From | null = box
    ? {
        kind: "company",
        id: box.id,
        provider: box.provider,
        email: box.email,
        displayName: box.displayName,
        tokenLocked: box.tokenLocked,
        since: box.connectedAt,
      }
    : null;
  const key = mailKey();

  // One short-lived key per address, fetched once.
  const tokens = new Map<string, { token: string } | { problem: string; revoked: boolean }>();
  async function tokenFor(from: From) {
    const k = `${from.kind}:${from.id}`;
    const have = tokens.get(k);
    if (have) return have;
    const cfg = providerConfig(from.provider);
    const refresh = key ? unlockToken(from.tokenLocked, key) : null;
    let got: { token: string } | { problem: string; revoked: boolean };
    if (!key || !cfg || !refresh) {
      got = { problem: "Email sending isn't set up on the server yet.", revoked: false };
    } else {
      const a = await accessToken(from.provider, cfg, refresh, opts.f);
      if ("problem" in a) got = a;
      else {
        got = { token: a.token };
        if (a.newRefresh && key) {
          const fresh = lockToken(a.newRefresh, key);
          if (from.kind === "company") await run((tx) => replaceMailboxToken(tx, from.id, fresh));
          else await db().platform((tx) => replaceSenderToken(tx, from.id, fresh));
        }
      }
    }
    if ("problem" in got) {
      if (from.kind === "company") await run((tx) => noteMailboxResult(tx, from.id, got.problem));
      else if (got.revoked) await db().platform((tx) => noteSenderRevoked(tx, from.id, got.problem));
    }
    tokens.set(k, got);
    return got;
  }

  let sent = 0;
  let failed = 0;
  let companySent = 0;
  let lastProblem: string | null = null;
  for (const m of list) {
    const p = m.createdBy ? people.get(m.createdBy) : undefined;
    const person: From | null = p
      ? {
          kind: "person",
          id: p.identityId,
          provider: p.provider,
          email: p.email,
          displayName: p.displayName,
          tokenLocked: p.tokenLocked,
          since: p.linkedAt,
        }
      : null;
    // A Send button sends now; the regular run only sends email approved after that address was connected.
    const fits = (f: From | null) => f !== null && (opts.ids !== undefined || m.since >= f.since);
    const choices = [person, company].filter((f): f is From => fits(f));
    if (choices.length === 0) {
      if (opts.ids) lastProblem = NOT_CONNECTED;
      continue;
    }
    let from: From | null = null;
    let token = "";
    for (const c of choices) {
      const t = await tokenFor(c);
      if ("token" in t) {
        from = c;
        token = t.token;
        break;
      }
      lastProblem = t.problem;
    }
    if (!from) continue;
    const claimed = await run((tx) => claimEmail(tx, m.id));
    if (!claimed) continue;
    const files = await run((tx) => filesFor(tx, m));
    if (files === null) {
      await run((tx) =>
        markEmailFailed(tx, m.id, "The attachment couldn't be made. Check the quote or agreement.", true),
      );
      failed++;
      continue;
    }
    const result = await sendEmail(
      from.provider,
      token,
      {
        fromEmail: from.email,
        fromName: from.displayName,
        to: m.toAddress,
        toName: m.toName,
        subject: m.subject,
        text: m.body,
        files,
      },
      opts.f,
    );
    if ("problem" in result) {
      lastProblem = result.problem;
      await run((tx) => markEmailFailed(tx, m.id, result.problem, result.permanent));
      failed++;
    } else {
      await run((tx) => markEmailSent(tx, m.id, from.email, result.id));
      sent++;
      if (from.kind === "company") companySent++;
    }
  }
  if (box && (companySent > 0 || (sent === 0 && failed > 0))) {
    await run((tx) => noteMailboxResult(tx, box.id, sent === 0 && failed > 0 ? lastProblem : null));
  }
  return { sent, failed, problem: sent === 0 ? lastProblem : null };
}

const NOT_CONNECTED =
  "Connect Gmail or Outlook in Settings, Email, or sign in with your work email under More, Your sign-in, to send.";
