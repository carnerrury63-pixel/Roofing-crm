import { deviceName, signatureLines, type SignatureRecord } from "@reroof/db";
import type { AuditBlock } from "./signed-pdf";

const ROLE: Record<string, string> = { homeowner: "Homeowner", company: "Company", rep: "Company representative" };

/** The newest record for a signer role, for the small lines under that signature. */
export function linesFor(records: SignatureRecord[], role: string, zone: string): string[] | undefined {
  const r = [...records].reverse().find((x) => x.signerRole === role);
  return r ? signatureLines(r, zone) : undefined;
}

/** The signature record page: one block per signature. */
export function auditBlocks(records: SignatureRecord[], zone: string): AuditBlock[] {
  return records.map((r) => {
    const tz = r.timeZone && /^[A-Za-z_]+\/[A-Za-z_]+/.test(r.timeZone) ? r.timeZone : zone;
    let when = r.signedAt.toISOString();
    try {
      when = `${new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "long", timeZone: tz }).format(r.signedAt)} (${r.signedAt.toISOString()})`;
    } catch {
      // ISO time then
    }
    return {
      heading: `${ROLE[r.signerRole] ?? r.signerRole}: ${r.signerName}`,
      rows: [
        ["Signed", when],
        [
          "How",
          r.signedRemotely
            ? "On the homeowner's own device, from a private link"
            : "On the company's device, in person",
        ],
        [
          "Location",
          r.location === "shared" && r.latitude !== null && r.longitude !== null
            ? `${r.latitude.toFixed(6)}, ${r.longitude.toFixed(6)}${r.accuracyM !== null ? `, within ${r.accuracyM} m` : ""} (from the device, with permission)`
            : r.location === "denied"
              ? "The signer chose not to share it"
              : "The device couldn't give it",
        ],
        ["Device", `${deviceName(r.userAgent)}${r.ip ? `, network address ${r.ip}` : ""}`],
        ["Agreed to sign electronically", `Yes. Words agreed to (version ${r.consentVersion}): "${r.consentText}"`],
        ["Document fingerprint (SHA-256)", r.contentSha256],
        ["Signature fingerprint (SHA-256)", r.signatureSha256],
        ["Record", r.id],
      ],
    };
  });
}
