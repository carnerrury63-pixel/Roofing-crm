// The record behind every electronic signature: the signer agreed to sign electronically (and the exact words),
// when, from which device and network address, where the device was when they allowed it, and fingerprints of
// exactly what they signed and of the signature. Written once, never changed.
import { createHash } from "node:crypto";
import type { TenantTx } from "./tenant-db.js";

export const ESIGN_CONSENT_VERSION = "2026-12-23";
export const ESIGN_CONSENT_TEXT =
  "I agree to sign this document electronically. My electronic signature is the legal equivalent of my handwritten " +
  "signature and has the same effect. I can ask for a paper copy at no charge, and I can choose not to sign " +
  "electronically by asking to sign on paper instead.";

export type SignatureSubject = "agreement" | "document" | "certificate";
export type SignerRole = "homeowner" | "company" | "rep";

export type SignatureEvidence = {
  consented: boolean;
  ip: string | null;
  userAgent: string | null;
  timeZone: string | null;
  location: "shared" | "denied" | "unavailable";
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  remote: boolean;
};

export type SignatureRecord = {
  id: string;
  signerRole: SignerRole;
  signerName: string;
  signedAt: Date;
  signedRemotely: boolean;
  consentVersion: string;
  consentText: string;
  ip: string | null;
  userAgent: string | null;
  timeZone: string | null;
  location: "shared" | "denied" | "unavailable";
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  contentSha256: string;
  signatureSha256: string;
};

const TABLE: Record<SignatureSubject, string> = {
  agreement: "job_agreements",
  document: "job_documents",
  certificate: "completion_certificates",
};

/**
 * A fingerprint of exactly what was signed: every field of the agreement, document or certificate except the
 * signatures themselves and their times, so it's the same before and after signing.
 */
export async function contentFingerprint(tx: TenantTx, subject: SignatureSubject, id: string): Promise<string | null> {
  const r = await tx.one<{ h: string | null }>(
    `SELECT encode(sha256(convert_to(coalesce((
              SELECT jsonb_object_agg(k, v ORDER BY k)::text FROM jsonb_each(to_jsonb(t)) AS e(k, v)
               WHERE k !~ '(sign|void|updated|token|sent|seen|opened)'), ''), 'UTF8')), 'hex') AS h
       FROM ${TABLE[subject]} t WHERE t.id = $1`,
    [id],
  );
  return r?.h ?? null;
}

const clip = (v: string | null, n: number) => (v ? v.slice(0, n) : null);
const coord = (v: number | null, lo: number, hi: number) =>
  v !== null && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v * 1e6) / 1e6 : null;

/**
 * Writes the record for a signature that was just saved, in the same transaction. If it can't be written, it
 * throws so the signature is undone too: a signature is never kept without its record.
 */
export async function recordSignature(
  tx: TenantTx,
  input: {
    jobId: string;
    subject: SignatureSubject;
    subjectId: string;
    signerRole: SignerRole;
    signerName: string;
    signature: Uint8Array;
    evidence: SignatureEvidence;
  },
): Promise<string | null> {
  const content = await contentFingerprint(tx, input.subject, input.subjectId);
  if (!content) throw new Error("What was signed couldn't be found for the signature record.");
  const e = input.evidence;
  const lat = coord(e.latitude, -90, 90);
  const lng = coord(e.longitude, -180, 180);
  const shared = e.location === "shared" && lat !== null && lng !== null;
  const row = await tx.one<{ id: string }>(
    `INSERT INTO signature_records (job_id, subject, subject_id, signer_role, signer_name, signed_remotely,
        consent_version, consent_text, ip, user_agent, time_zone, location, latitude, longitude, accuracy_m,
        content_sha256, signature_sha256)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
    [
      input.jobId,
      input.subject,
      input.subjectId,
      input.signerRole,
      input.signerName.trim().slice(0, 160) || "Signer",
      e.remote,
      ESIGN_CONSENT_VERSION,
      ESIGN_CONSENT_TEXT,
      clip(e.ip, 64),
      clip(e.userAgent, 400),
      clip(e.timeZone, 64),
      shared ? "shared" : e.location === "shared" ? "unavailable" : e.location,
      shared ? lat : null,
      shared ? lng : null,
      shared && e.accuracyM !== null && Number.isFinite(e.accuracyM)
        ? Math.max(0, Math.min(100000, Math.round(e.accuracyM)))
        : null,
      content,
      createHash("sha256").update(input.signature).digest("hex"),
    ],
  );
  if (!row) throw new Error("The signature record couldn't be saved.");
  return null;
}

export async function signatureRecords(
  tx: TenantTx,
  subject: SignatureSubject,
  subjectId: string,
): Promise<SignatureRecord[]> {
  const rows = await tx.query<{
    id: string;
    signer_role: SignerRole;
    signer_name: string;
    signed_at: Date;
    signed_remotely: boolean;
    consent_version: string;
    consent_text: string;
    ip: string | null;
    user_agent: string | null;
    time_zone: string | null;
    location: "shared" | "denied" | "unavailable";
    latitude: string | null;
    longitude: string | null;
    accuracy_m: number | null;
    content_sha256: string;
    signature_sha256: string;
  }>(
    `SELECT id, signer_role, signer_name, signed_at, signed_remotely, consent_version, consent_text, ip, user_agent,
            time_zone, location, latitude, longitude, accuracy_m, content_sha256, signature_sha256
       FROM signature_records WHERE subject = $1 AND subject_id = $2 ORDER BY signed_at`,
    [subject, subjectId],
  );
  return rows.map((r) => ({
    id: r.id,
    signerRole: r.signer_role,
    signerName: r.signer_name,
    signedAt: r.signed_at,
    signedRemotely: r.signed_remotely,
    consentVersion: r.consent_version,
    consentText: r.consent_text,
    ip: r.ip,
    userAgent: r.user_agent,
    timeZone: r.time_zone,
    location: r.location,
    latitude: r.latitude === null ? null : Number(r.latitude),
    longitude: r.longitude === null ? null : Number(r.longitude),
    accuracyM: r.accuracy_m,
    contentSha256: r.content_sha256,
    signatureSha256: r.signature_sha256,
  }));
}

/** A short name for the signer's device from its browser string: "iPhone, Safari". */
export function deviceName(ua: string | null): string {
  if (!ua) return "Unknown device";
  const device = /iPad/.test(ua)
    ? "iPad"
    : /iPhone/.test(ua)
      ? "iPhone"
      : /Android/.test(ua)
        ? "Android"
        : /Macintosh|Mac OS X/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows"
            : "Computer";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /CriOS|Chrome\//.test(ua)
      ? "Chrome"
      : /FxiOS|Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "browser";
  return `${device}, ${browser}`;
}

/** The small lines printed under a signature: when, where, and from what. */
export function signatureLines(r: SignatureRecord, fallbackZone: string): string[] {
  const zone = r.timeZone && /^[A-Za-z_]+\/[A-Za-z_]+/.test(r.timeZone) ? r.timeZone : fallbackZone;
  let when: string;
  try {
    when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "long", timeZone: zone }).format(
      r.signedAt,
    );
  } catch {
    when = r.signedAt.toISOString();
  }
  const where =
    r.location === "shared" && r.latitude !== null && r.longitude !== null
      ? `${r.latitude.toFixed(5)}, ${r.longitude.toFixed(5)}${r.accuracyM !== null ? ` (within ${r.accuracyM} m)` : ""}`
      : r.location === "denied"
        ? "Location not shared"
        : "Location unavailable";
  return [
    `Signed electronically ${when}`,
    `${where} · ${deviceName(r.userAgent)}${r.ip ? ` · IP ${r.ip}` : ""}${r.signedRemotely ? " · signed from the homeowner's own link" : ""}`,
  ];
}
