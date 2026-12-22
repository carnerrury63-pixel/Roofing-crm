"use server";

import { revalidatePath } from "next/cache";
import { can } from "@reroof/auth";
import { createScannerKey } from "@reroof/db";
import { currentWorkingUser, friendlyError, inDivision } from "@/lib/server";

export type NewKeyState = { key?: string; name?: string; error?: string };

/** Makes a scanner key and hands it back once, to this page only. It's never stored readable. */
export async function makeScannerKey(_prev: NewKeyState, form: FormData): Promise<NewKeyState> {
  const user = await currentWorkingUser();
  if (user === null || !can(user.role, "settings.manage")) return { error: "Only an owner can make scanner keys." };
  if (user.division !== "restoration") return { error: "Switch to Restoration first." };
  const name = String(form.get("name") ?? "").slice(0, 60);
  try {
    const { key } = await inDivision(user, (tx) => createScannerKey(tx, { name, actorUserId: user.userId }));
    revalidatePath("/settings/scanner");
    return { key, name: name.trim() };
  } catch (e) {
    return { error: friendlyError(e, "The key couldn't be made. Try again.") };
  }
}
