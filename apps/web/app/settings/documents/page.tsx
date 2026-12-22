import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { listDocumentTemplates, MERGE_FIELDS } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const DONE: Record<string, string> = {
  added: "Document added. It's ready to use on any job.",
  updated: "Saved. Copies already written up or signed don't change.",
  archived: "Removed from the list. Signed copies on jobs are kept.",
};

/** The company's own contract and signable documents. As many as they want. */
export default async function DocumentsSettingsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/more");
  const query = await searchParams;
  const docs = await inDivision(user, (tx) => listDocumentTemplates(tx));
  const branding = await tenantBranding(user.tenantId);
  const errors = readErrors(query.e);
  return (
    <Shell user={user} branding={branding} section="company" title="Contracts and documents">
      <p className="muted">
        Add your own contract and any other papers your homeowners sign: work authorizations, warranties, insurance
        forms, change forms. There&apos;s no limit. Upload a PDF to keep your exact layout, or paste the text.
      </p>
      {query.m && DONE[query.m] && <p className="notice notice-ok">{DONE[query.m]}</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="panel">
        <h2 className="section-title">Your documents ({docs.length})</h2>
        {docs.length === 0 ? (
          <p className="muted">None yet. Add your contract below.</p>
        ) : (
          <ul className="doc-list">
            {docs.map((d) => (
              <li key={d.id}>
                <details>
                  <summary>
                    <strong>{d.title}</strong>
                    {d.isContract && <span className="pill">Contract</span>}
                    <span className="muted small">
                      {d.kind === "pdf" ? `PDF · ${d.pdfPages} page${d.pdfPages === 1 ? "" : "s"}` : "Text"}
                      {d.companySigns ? " · homeowner and company sign" : " · homeowner signs"}
                    </span>
                  </summary>
                  <form className="stack doc-edit" method="post" action="/api/settings/documents">
                    <input type="hidden" name="action" value="update" />
                    <input type="hidden" name="id" value={d.id} />
                    <label>
                      Name
                      <input name="title" defaultValue={d.title} maxLength={120} required />
                    </label>
                    {d.kind === "pdf" ? (
                      <p className="small">
                        <a href={`/api/documents/${d.id}/pdf`} target="_blank" rel="noopener">
                          View the PDF
                        </a>{" "}
                        · To change the file, add the new version and remove this one.
                      </p>
                    ) : (
                      <label>
                        Text
                        <textarea name="body" rows={12} defaultValue={d.body ?? ""} className="terms-box" />
                      </label>
                    )}
                    <label className="check-line">
                      <input type="checkbox" name="company_signs" defaultChecked={d.companySigns} /> Someone from the
                      company signs too
                    </label>
                    <label className="check-line">
                      <input type="checkbox" name="is_contract" defaultChecked={d.isContract} /> This is our contract
                      (used for the agreement on every sale)
                    </label>
                    <div className="form-actions">
                      <button className="btn btn-primary btn-sm" type="submit">
                        Save
                      </button>
                    </div>
                  </form>
                  <form method="post" action="/api/settings/documents">
                    <input type="hidden" name="action" value="archive" />
                    <input type="hidden" name="id" value={d.id} />
                    <button className="btn btn-quiet btn-sm" type="submit">
                      Remove from the list
                    </button>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel" id="add">
        <h2 className="section-title">Add a document</h2>
        <form className="stack" method="post" action="/api/settings/documents" encType="multipart/form-data">
          <input type="hidden" name="action" value="add" />
          <label>
            Name
            <input name="title" required maxLength={120} placeholder="e.g. Roofing contract, Work authorization" />
          </label>
          <label>
            Upload a PDF (4 MB at most)
            <input type="file" name="pdf" accept="application/pdf,.pdf" />
          </label>
          <p className="small muted">Or paste the text instead of uploading:</p>
          <label>
            Text
            <textarea name="body" rows={10} className="terms-box" placeholder="Paste your document here" />
          </label>
          <details className="small">
            <summary>Fill-in fields you can type into the text</summary>
            <ul className="tight">
              {MERGE_FIELDS.map((m) => (
                <li key={m.key}>
                  <code>{`{{${m.key}}}`}</code> {m.about}
                </li>
              ))}
            </ul>
          </details>
          <label className="check-line">
            <input type="checkbox" name="company_signs" /> Someone from the company signs too
          </label>
          <label className="check-line">
            <input type="checkbox" name="is_contract" /> This is our contract (it replaces the starter terms on the
            agreement)
          </label>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit">
              Add document
            </button>
          </div>
        </form>
        <p className="small muted">
          Have your lawyer approve any contract before customers sign it. A signed copy always keeps exactly what was
          signed, even if you change or remove the document later.
        </p>
      </section>
    </Shell>
  );
}
