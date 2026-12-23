"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { badge } from "@/lib/files";
import { fitPicture, shrinkPage } from "@/lib/photo-shrink";

export type FileRow = {
  id: string;
  category: string;
  name: string;
  note: string;
  label: string;
  opens: boolean;
  size: string;
  added: string;
  by: string | null;
  canRemove: boolean;
  removed: { when: string; by: string | null; why: string | null } | null;
};

const MAX = 4 * 1024 * 1024;

async function send(jobId: string, body: FormData): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`/api/jobs/${jobId}/files`, {
        method: "POST",
        body,
        headers: { accept: "application/json" },
      });
      if (res.ok) return null;
      const r = (await res.json().catch(() => ({}))) as { error?: string };
      return r.error ?? "That file couldn't be saved.";
    } catch {
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }
  return "No signal. Try again when you have one.";
}

/**
 * Every file kept on the job — insurance scopes, paper contracts, supplements, permits, checks, anything — with
 * a way to add more from the computer or phone, or photograph paper pages into one PDF.
 */
export function JobFilesPanel({
  jobId,
  files,
  removed,
  categories,
  canAdd,
  message,
  problem,
}: {
  jobId: string;
  files: FileRow[];
  removed: FileRow[];
  categories: [string, string][];
  canAdd: boolean;
  message: string | null;
  problem: string | null;
}) {
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState("insurance_scope");
  const [filter, setFilter] = useState<string>("all");
  const [pages, setPages] = useState<Blob[]>([]);
  const [scanName, setScanName] = useState("");
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState<{ kind: "busy" | "ok" | "error"; text: string } | null>(null);
  const busy = status?.kind === "busy";
  const label = useMemo(() => new Map(categories), [categories]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of files) m.set(f.category, (m.get(f.category) ?? 0) + 1);
    return m;
  }, [files]);
  const shown = filter === "all" ? files : files.filter((f) => f.category === filter);

  async function upload(list: FileList | File[] | null) {
    const all = list ? [...list] : [];
    if (all.length === 0) return;
    let saved = 0;
    const problems: string[] = [];
    for (const [i, file] of all.entries()) {
      setStatus({ kind: "busy", text: `Saving ${i + 1} of ${all.length}…` });
      const blob = await fitPicture(file, MAX);
      if (blob.size > MAX) {
        problems.push(`${file.name}: over 4 MB. Save a smaller copy and try again.`);
        continue;
      }
      const body = new FormData();
      body.set("category", category);
      body.set("file", blob, blob === file ? file.name : file.name.replace(/\.[^.]+$/, "") + ".jpg");
      const p = await send(jobId, body);
      if (p) problems.push(`${file.name}: ${p}`);
      else saved++;
    }
    setStatus(
      problems.length
        ? { kind: "error", text: `${saved} of ${all.length} saved. ${problems.join(" ")}` }
        : { kind: "ok", text: saved === 1 ? "File saved." : `${saved} files saved.` },
    );
    if (picker.current) picker.current.value = "";
    if (saved > 0) router.refresh();
  }

  async function addPages(list: FileList | null) {
    if (!list || list.length === 0) return;
    setStatus({ kind: "busy", text: "Getting the page ready…" });
    const made = await Promise.all([...list].map((f) => shrinkPage(f)));
    setPages((p) => [...p, ...made].slice(0, 20));
    setStatus(null);
    if (camera.current) camera.current.value = "";
  }

  async function saveScan() {
    const total = pages.reduce((n, p) => n + p.size, 0);
    if (total > MAX) {
      setStatus({ kind: "error", text: "Those pages add up to more than 4 MB. Save them in two parts." });
      return;
    }
    setStatus({ kind: "busy", text: `Putting ${pages.length} pages together…` });
    const body = new FormData();
    body.set("category", category);
    body.set("name", scanName.trim() || label.get(category) || "Scanned pages");
    for (const [i, p] of pages.entries()) body.append("page", p, `page-${i + 1}.jpg`);
    const p = await send(jobId, body);
    if (p) {
      setStatus({ kind: "error", text: p });
      return;
    }
    setPages([]);
    setScanName("");
    setStatus({ kind: "ok", text: "Pages saved as one PDF." });
    router.refresh();
  }

  return (
    <section className="panel span-all" id="files" data-jump="Files">
      <h2 className="section-title">
        Files <span className="muted">{files.length > 0 ? `(${files.length})` : ""}</span>
      </h2>
      {message && (
        <p className="notice notice-ok" role="status">
          {message}
        </p>
      )}
      {problem && (
        <p className="notice notice-error" role="alert">
          {problem}
        </p>
      )}

      {canAdd && (
        <div
          className={`files-drop${dragging ? " files-drop-on" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void upload(e.dataTransfer.files);
          }}
        >
          <label className="files-type">
            What is it?
            <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={busy}>
              {categories.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <div className="files-buttons">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => picker.current?.click()}>
              Add files
            </button>
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => camera.current?.click()}>
              Scan paper
            </button>
          </div>
          <p className="muted small files-hint">
            PDFs, photos, Word, Excel, Xactimate and more, up to 4 MB each. Drag files here on a computer. Scan paper
            takes a photo of each page and saves them as one PDF.
          </p>
          <input
            ref={picker}
            className="fc-file"
            type="file"
            multiple
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => void upload(e.target.files)}
          />
          <input
            ref={camera}
            className="fc-file"
            type="file"
            accept="image/*"
            capture="environment"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => void addPages(e.target.files)}
          />
          {pages.length > 0 && (
            <div className="files-scan" role="group" aria-label="Scanned pages">
              <p>
                <strong>
                  {pages.length} {pages.length === 1 ? "page" : "pages"} ready
                </strong>{" "}
                <span className="muted">— take another photo for the next page, or save.</span>
              </p>
              <label>
                Name
                <input
                  value={scanName}
                  maxLength={120}
                  placeholder={label.get(category) ?? "Scanned pages"}
                  onChange={(e) => setScanName(e.target.value)}
                />
              </label>
              <div className="files-buttons">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveScan()}>
                  Save as one PDF
                </button>
                <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => camera.current?.click()}>
                  Add a page
                </button>
                <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setPages([])}>
                  Start over
                </button>
              </div>
            </div>
          )}
          {status && (
            <p className={`notice ${status.kind === "error" ? "notice-error" : "notice-ok"}`} role="status">
              {status.text}
            </p>
          )}
        </div>
      )}

      {files.length > 0 && counts.size > 1 && (
        <div className="files-filter" role="group" aria-label="Show files of one type">
          <button
            type="button"
            className={`chip-toggle${filter === "all" ? " is-on" : ""}`}
            onClick={() => setFilter("all")}
          >
            All {files.length}
          </button>
          {categories
            .filter(([k]) => counts.has(k))
            .map(([k, v]) => (
              <button
                key={k}
                type="button"
                className={`chip-toggle${filter === k ? " is-on" : ""}`}
                onClick={() => setFilter(k)}
              >
                {v} {counts.get(k)}
              </button>
            ))}
        </div>
      )}

      {files.length === 0 ? (
        <p className="muted">No files yet. Insurance scopes, paper contracts, permits and anything else go here.</p>
      ) : (
        <ul className="files-list">
          {shown.map((f) => (
            <FileItem key={f.id} f={f} categories={categories} label={label} canEdit={canAdd} />
          ))}
        </ul>
      )}

      {removed.length > 0 && (
        <details className="files-removed">
          <summary>Removed files ({removed.length})</summary>
          <ul className="files-list">
            {removed.map((f) => (
              <li key={f.id} className="files-item files-item-removed">
                <div className="files-main">
                  <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="files-name">
                    {f.name}
                  </a>
                  <span className="muted small">
                    {label.get(f.category)} · removed {f.removed?.when}
                    {f.removed?.by ? ` by ${f.removed.by}` : ""} · “{f.removed?.why}”
                  </span>
                </div>
                <form method="post" action={`/api/files/${f.id}`}>
                  <input type="hidden" name="action" value="restore" />
                  <button className="btn btn-quiet btn-sm">Put back</button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function FileItem({
  f,
  categories,
  label,
  canEdit,
}: {
  f: FileRow;
  categories: [string, string][];
  label: Map<string, string>;
  canEdit: boolean;
}) {
  return (
    <li className="files-item">
      <span className="files-kind" aria-hidden="true">
        {badge(f.label)}
      </span>
      <div className="files-main">
        <a
          href={`/api/files/${f.id}${f.opens ? "" : "?download=1"}`}
          target={f.opens ? "_blank" : undefined}
          rel="noopener"
          className="files-name"
        >
          {f.name}
        </a>
        <span className="muted small">
          {label.get(f.category)} · {f.label} · {f.size} · {f.added}
          {f.by ? ` · ${f.by}` : ""}
        </span>
        {f.note && <span className="small">{f.note}</span>}
      </div>
      <div className="files-actions">
        <a className="btn btn-quiet btn-sm" href={`/api/files/${f.id}?download=1`}>
          Download
        </a>
        {canEdit && (
          <details className="files-more">
            <summary className="btn btn-quiet btn-sm">Change</summary>
            <form method="post" action={`/api/files/${f.id}`} className="files-form">
              <input type="hidden" name="action" value="update" />
              <label>
                Name
                <input name="name" defaultValue={f.name} maxLength={300} required />
              </label>
              <label>
                What is it?
                <select name="category" defaultValue={f.category}>
                  {categories.map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Note
                <input name="note" defaultValue={f.note} maxLength={600} />
              </label>
              <button className="btn btn-primary btn-sm">Save</button>
            </form>
            {f.canRemove && (
              <form method="post" action={`/api/files/${f.id}`} className="files-form">
                <input type="hidden" name="action" value="remove" />
                <label>
                  Why remove it?
                  <input name="why" maxLength={300} required placeholder="Wrong job, duplicate…" />
                </label>
                <button className="btn btn-danger btn-sm">Remove</button>
              </form>
            )}
          </details>
        )}
      </div>
    </li>
  );
}
