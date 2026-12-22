import "server-only";
import { NextResponse } from "next/server";
import { divisionEnabled, verifyScannerKey, type TenantTx } from "@reroof/db";
import { db } from "@/lib/server";

export type ScannerAuth = { tenantId: string; keyId: string };

/** The scanner app sends its key as "Authorization: Bearer rsk_..." (or x-api-key). */
export async function scannerAuth(request: Request): Promise<ScannerAuth | null> {
  // The scanner belongs to Restoration, which is paused for the roofing launch.
  if (!divisionEnabled("restoration")) return null;
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7) : null;
  return verifyScannerKey(db(), bearer ?? request.headers.get("x-api-key"));
}

/** Scanner requests always work inside the company's Restoration division. */
export function inRestoration<T>(auth: ScannerAuth, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
  return db().withTenant(auth.tenantId, fn, { division: "restoration" });
}

export function scannerJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export const NOT_SIGNED_IN = () =>
  scannerJson({ error: "This scanner key doesn't work. Make a new one in the CRM under Scanner app." }, 401);
