import { APPOINTMENT_KINDS, listTeam, type TenantTx } from "@reroof/db";
import { seesAllAppointments } from "@/lib/appointments";
import type { WorkingUser } from "@/lib/server";

export const KIND_OPTIONS = Object.entries(APPOINTMENT_KINDS).map(([value, label]) => ({ value, label }));

/** Who the form can book for: everyone (office, managers) or just the salesperson. */
export async function bookablePeople(tx: TenantTx, user: WorkingUser) {
  if (!seesAllAppointments(user)) return [{ userId: user.userId, name: user.name }];
  return (await listTeam(tx)).filter((t) => t.status !== "disabled").map((t) => ({ userId: t.userId, name: t.name }));
}
