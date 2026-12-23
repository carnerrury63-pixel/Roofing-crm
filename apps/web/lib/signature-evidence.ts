import type { SignatureEvidence } from "@reroof/db";

const num = (v: FormDataEntryValue | null) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** What the signing device sent and what the request shows: agreement, location, time zone, address, browser. */
export function signatureEvidence(request: Request, f: FormData, remote = false): SignatureEvidence {
  const loc = String(f.get("loc") ?? "");
  const fwd = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null;
  return {
    consented: f.get("consent") === "yes",
    ip: fwd && /^[0-9a-fA-F:.]{3,64}$/.test(fwd) ? fwd : null,
    userAgent: request.headers.get("user-agent"),
    timeZone: String(f.get("tz") ?? "").slice(0, 64) || null,
    location: loc === "shared" ? "shared" : loc === "denied" ? "denied" : "unavailable",
    latitude: num(f.get("lat")),
    longitude: num(f.get("lng")),
    accuracyM: num(f.get("acc")),
    remote,
  };
}

export const CONSENT_NEEDED = "Check the box agreeing to sign electronically first.";
