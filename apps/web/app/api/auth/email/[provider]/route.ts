import { NextResponse } from "next/server";
import { startEmailSignIn } from "@/lib/email-signin";

export const dynamic = "force-dynamic";

/** "Sign in with Google" / "Sign in with Microsoft": off to Google or Microsoft. */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (provider !== "google" && provider !== "microsoft") return new NextResponse("Not found", { status: 404 });
  return startEmailSignIn(request, provider);
}
