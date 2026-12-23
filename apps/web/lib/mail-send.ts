import "server-only";
import {
  claimEmail,
  emailsToSend,
  isDivision,
  lockToken,
  mailboxForSending,
  mailKey,
  markEmailFailed,
  markEmailSent,
  noteMailboxResult,
  replaceMailboxToken,
  unlockToken,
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

/**
 * Sends a company's ready email through its connected mailbox. With ids, only those (a Send button); without,
 * everything approved since the mailbox was connected (the regular run).
 */
export async function sendCompanyEmail(
  tenantId: string,
  division: string,
  opts: { ids?: string[]; f?: Fetch } = {},
): Promise<SendRun> {
  if (!isDivision(division)) return { sent: 0, failed: 0, problem: "Unknown division." };
  const run = <T>(fn: (tx: TenantTx) => Promise<T>) => db().withTenant(tenantId, fn, { division });
  const box = await run((tx) => mailboxForSending(tx));
  if (!box) return { sent: 0, failed: 0, problem: "Connect Gmail or Outlook in Settings, Email, to send." };
  const key = mailKey();
  const cfg = providerConfig(box.provider);
  const refresh = key ? unlockToken(box.tokenLocked, key) : null;
  if (!key || !cfg || !refresh) {
    const problem = "Email sending isn't set up on the server yet.";
    await run((tx) => noteMailboxResult(tx, box.id, problem));
    return { sent: 0, failed: 0, problem };
  }
  const list = await run((tx) =>
    emailsToSend(tx, { connectedAt: box.connectedAt, ...(opts.ids ? { ids: opts.ids } : {}), limit: 20 }),
  );
  if (list.length === 0) return { sent: 0, failed: 0, problem: null };
  const access = await accessToken(box.provider, cfg, refresh, opts.f);
  if ("problem" in access) {
    await run((tx) => noteMailboxResult(tx, box.id, access.problem));
    return { sent: 0, failed: 0, problem: access.problem };
  }
  if (access.newRefresh) {
    const fresh = lockToken(access.newRefresh, key);
    await run((tx) => replaceMailboxToken(tx, box.id, fresh));
  }
  let sent = 0;
  let failed = 0;
  let lastProblem: string | null = null;
  for (const m of list) {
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
      box.provider,
      access.token,
      {
        fromEmail: box.email,
        fromName: box.displayName,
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
      await run((tx) => markEmailSent(tx, m.id, box.email, result.id));
      sent++;
    }
  }
  await run((tx) => noteMailboxResult(tx, box.id, sent === 0 && failed > 0 ? lastProblem : null));
  return { sent, failed, problem: sent === 0 && failed > 0 ? lastProblem : null };
}
