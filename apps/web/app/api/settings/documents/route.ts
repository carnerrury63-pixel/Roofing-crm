import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import {
  archiveDocumentTemplate,
  createDocumentTemplate,
  DOCUMENT_PDF_MAX_BYTES,
  updateDocumentTemplate,
} from "@reroof/db";
import { pdfPageCount } from "@/lib/signed-pdf";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Add, change or remove one of the company's own signable documents. No limit on how many. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const back = (params: Record<string, string>) => {
    const url = new URL("/settings/documents", request.url);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  if (Number(request.headers.get("content-length") ?? 0) > DOCUMENT_PDF_MAX_BYTES + 200_000) {
    return back({ e: JSON.stringify(["That file is over 4 MB. Save the PDF smaller and upload again."]) });
  }
  const f = await request.formData();
  const action = String(f.get("action") ?? "add");
  const t = (k: string, max: number) => String(f.get(k) ?? "").slice(0, max);
  const flags = { companySigns: f.get("company_signs") === "on", isContract: f.get("is_contract") === "on" };

  if (action === "archive") {
    await inDivision(user, (tx) => archiveDocumentTemplate(tx, t("id", 40), user.userId));
    return back({ m: "archived" });
  }
  if (action === "update") {
    const problem = await inDivision(user, (tx) =>
      updateDocumentTemplate(tx, {
        id: t("id", 40),
        title: t("title", 200),
        body: f.has("body") ? t("body", 60_000) : undefined,
        ...flags,
        actorUserId: user.userId,
      }),
    );
    return problem ? back({ e: JSON.stringify([problem]) }) : back({ m: "updated" });
  }

  const file = f.get("pdf");
  let pdf: { bytes: Uint8Array; name: string; pages: number } | undefined;
  if (file instanceof File && file.size > 0) {
    if (file.size > DOCUMENT_PDF_MAX_BYTES)
      return back({ e: JSON.stringify(["That PDF is over 4 MB. Save it smaller and upload again."]) });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pages = await pdfPageCount(bytes);
    if (pages === null)
      return back({ e: JSON.stringify(["That PDF couldn't be opened. Save it again as a PDF and upload it."]) });
    pdf = { bytes, name: file.name || "document.pdf", pages };
  }
  const r = await inDivision(user, (tx) =>
    createDocumentTemplate(tx, {
      title: t("title", 200),
      body: t("body", 60_000),
      pdf,
      ...flags,
      actorUserId: user.userId,
    }),
  );
  return r.ok ? back({ m: "added" }) : back({ e: JSON.stringify(r.problems) });
}
