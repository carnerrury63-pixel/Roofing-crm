import "server-only";
import { after } from "next/server";
import { failRoofScan } from "@reroof/db";
import { RoofDataError } from "@reroof/roof";
import { inDivision, type WorkingUser } from "@/lib/server";

/** Runs part of a roof measurement after the page has answered, and saves a plain-words reason if it fails. */
export function roofRun(user: WorkingUser, scanId: string, work: () => Promise<void>): void {
  after(async () => {
    try {
      await work();
    } catch (e) {
      // Our own reasons are safe to show; anything else is logged without the address.
      const known = e instanceof RoofDataError;
      // eslint-disable-next-line no-console -- the only trace of an unexpected failure in the background
      if (!known) console.error("roof scan failed", scanId, e);
      const problem = known ? e.message : "Something went wrong while measuring. Try again.";
      await inDivision(user, (tx) => failRoofScan(tx, { id: scanId, problem }));
    }
  });
}
