import { can } from "@reroof/auth";
import type { TenantTx } from "@reroof/db";
import type { WorkingUser } from "@/lib/server";

/** Who can see and book everyone's appointments (owners, managers, office, production). Sales: their own. */
export function seesAllAppointments(user: WorkingUser): boolean {
  return can(user.role, "jobs.view_all");
}

/** A salesperson may only book for themselves, on their own jobs. Returns a problem, or null if allowed. */
export async function appointmentAllowed(
  tx: TenantTx,
  user: WorkingUser,
  input: { userId: string; jobId: string | null; appointmentId?: string },
): Promise<string | null> {
  if (seesAllAppointments(user)) return null;
  if (input.userId !== user.userId) return "You can only book appointments for yourself.";
  if (input.jobId) {
    const own = await tx.one("SELECT 1 FROM jobs WHERE id = $1 AND sales_rep_id = $2", [input.jobId, user.userId]);
    if (!own) return "That job isn't yours.";
  }
  if (input.appointmentId) {
    const mine = await tx.one("SELECT 1 FROM appointments WHERE id = $1 AND user_id = $2", [
      input.appointmentId,
      user.userId,
    ]);
    if (!mine) return "That appointment isn't yours.";
  }
  return null;
}

export const LENGTHS = [
  [30, "30 minutes"],
  [45, "45 minutes"],
  [60, "1 hour"],
  [90, "1½ hours"],
  [120, "2 hours"],
  [180, "3 hours"],
  [240, "4 hours"],
] as const;

/** "14:30" → "2:30 pm". */
export function clock(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
