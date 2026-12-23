import type { Role } from "@reroof/auth";
import type { JobFile } from "@reroof/db";

/** Owners, managers and the office can remove any file; anyone else only the ones they put up. */
export function mayRemoveFile(user: { role: Role; userId: string }, file: Pick<JobFile, "uploadedBy">): boolean {
  return user.role === "owner" || user.role === "manager" || user.role === "office" || file.uploadedBy === user.userId;
}

/** Putting a removed file back, or opening one, is for owners and managers. */
export const maySeeRemovedFiles = (role: Role) => role === "owner" || role === "manager";

/** A download name that every browser accepts, with the real name for those that read it. */
export function dispositionHeader(kind: "inline" | "attachment", name: string): string {
  const plain = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** A three-letter badge for the list. */
export function badge(label: string): string {
  const map: Record<string, string> = {
    Photo: "IMG",
    Picture: "IMG",
    "iPhone photo": "IMG",
    Word: "DOC",
    Excel: "XLS",
    PowerPoint: "PPT",
    Text: "TXT",
    CSV: "CSV",
    Zip: "ZIP",
    Xactimate: "ESX",
    PDF: "PDF",
  };
  return map[label] ?? label.slice(0, 3).toUpperCase();
}
