import { NextResponse } from "next/server";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A company's logo. Public on purpose: it's on homeowner pages and presentations. */
export async function GET(_request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  if (!UUID.test(tenant)) return new NextResponse("Not found", { status: 404 });
  const row = await db().platform((tx) =>
    tx.one<{ logo: Buffer; logo_type: string }>(
      "SELECT logo, logo_type FROM tenant_settings WHERE tenant_id = $1 AND logo IS NOT NULL",
      [tenant],
    ),
  );
  if (row === null) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(row.logo), {
    headers: {
      "Content-Type": row.logo_type,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
