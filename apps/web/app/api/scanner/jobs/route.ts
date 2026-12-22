import { listScannerJobs } from "@reroof/db";
import { inRestoration, NOT_SIGNED_IN, scannerAuth, scannerJson } from "@/lib/scanner";

export const dynamic = "force-dynamic";

/** The scanner app's job list: open Restoration jobs, newest first. ?q= searches. */
export async function GET(request: Request) {
  const auth = await scannerAuth(request);
  if (auth === null) return NOT_SIGNED_IN();
  const search = new URL(request.url).searchParams.get("q") ?? "";
  const jobs = await inRestoration(auth, (tx) => listScannerJobs(tx, { search }));
  return scannerJson({ jobs });
}
