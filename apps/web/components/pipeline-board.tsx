"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export type BoardCard = {
  id: string;
  name: string;
  address: string;
  age: string;
  stageLabel: string;
  statusLabel: string | null;
  checklist: string | null;
  track: "retail" | "insurance";
  jobNumber: number | null;
  price: string | null;
};
export type BoardColumn = { key: string; label: string; total: string | null; cards: BoardCard[] };

type Toast = { kind: "ok" | "error"; text: string } | null;

/**
 * The pipeline. Drag a card to the next column to move the job; the same gates as the job page
 * decide, and if it can't move the card goes back with the reason. Clicking a card opens the job.
 */
export function PipelineBoard({ columns: initial, canDrag }: { columns: BoardColumn[]; canDrag: boolean }) {
  const router = useRouter();
  const [columns, setColumns] = useState(initial);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  /** On a phone only one column shows at a time: jump to a stage's column. */
  function showColumn(key: string, smooth = true) {
    const board = boardRef.current;
    const el = board?.querySelector<HTMLElement>(`[data-col="${key}"]`);
    if (board && el) board.scrollTo({ left: el.offsetLeft - board.offsetLeft, behavior: smooth ? "smooth" : "auto" });
  }

  // Open on the first stage that has jobs, so a phone never lands on an empty column.
  useEffect(() => {
    const first = initial.find((c) => c.cards.length > 0);
    if (first) showColumn(first.key, false);
  }, [initial]);

  function moveCard(cardId: string, to: string, patch: Partial<BoardCard> = {}) {
    setColumns((cols) => {
      const card = cols.flatMap((c) => c.cards).find((c) => c.id === cardId);
      if (!card) return cols;
      return cols.map((c) => ({
        ...c,
        cards:
          c.key === to
            ? [{ ...card, ...patch }, ...c.cards.filter((x) => x.id !== cardId)]
            : c.cards.filter((x) => x.id !== cardId),
      }));
    });
  }

  async function drop(to: string, fromEvent: string) {
    const cardId = dragging ?? (fromEvent || null);
    setDragging(null);
    setOver(null);
    if (!cardId) return;
    const from = columns.find((c) => c.cards.some((x) => x.id === cardId));
    if (!from || from.key === to) return;
    if (to === "cancelled" && !window.confirm("Mark this job as lost? You can't undo this from the board.")) return;
    moveCard(cardId, to);
    setBusy(cardId);
    try {
      const res = await fetch(`/api/jobs/${cardId}/drag`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; label?: string; warnings?: string[] };
      if (!res.ok) {
        moveCard(cardId, from.key);
        setToast({ kind: "error", text: data.error ?? "The job couldn't be moved." });
        return;
      }
      if (data.label)
        moveCard(cardId, to, { stageLabel: data.label, statusLabel: null, checklist: null, age: "just now" });
      setToast({
        kind: "ok",
        text: `Moved to ${data.label ?? "the next stage"}.${data.warnings?.length ? ` Note: ${data.warnings.join(" ")}` : ""}`,
      });
      router.refresh();
    } catch {
      moveCard(cardId, from.key);
      setToast({ kind: "error", text: "No connection. The job wasn't moved." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {toast && (
        <div className={`board-toast notice ${toast.kind === "ok" ? "notice-ok" : "notice-error"}`} role="status">
          <span>{toast.text}</span>
          <button type="button" className="link-btn" onClick={() => setToast(null)} aria-label="Close">
            ✕
          </button>
        </div>
      )}
      <nav className="board-jump" aria-label="Jump to a stage">
        {columns.map((col) => (
          <button
            key={col.key}
            type="button"
            className={col.cards.length > 0 ? "has-jobs" : ""}
            onClick={() => showColumn(col.key)}
          >
            {col.label} <span className="count">{col.cards.length}</span>
          </button>
        ))}
      </nav>
      <div className="board" ref={boardRef}>
        {columns.map((col) => (
          <section
            key={col.key}
            data-col={col.key}
            className={`col ${over === col.key ? "is-over" : ""}`}
            aria-label={col.label}
            onDragOver={(e) => {
              if (!canDrag) return;
              e.preventDefault();
              setOver(col.key);
            }}
            onDragLeave={() => setOver((o) => (o === col.key ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              void drop(col.key, e.dataTransfer.getData("text/plain"));
            }}
          >
            <header className="col-head">
              <span>{col.label}</span>
              <span className="count">{col.cards.length}</span>
              {col.total && <span className="col-total">{col.total}</span>}
            </header>
            <div className="col-body">
              {col.cards.map((job) => (
                <a
                  key={job.id}
                  className={`card ${dragging === job.id ? "is-dragging" : ""} ${busy === job.id ? "is-busy" : ""}`}
                  href={`/jobs/${job.id}`}
                  draggable={canDrag}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", job.id);
                    setDragging(job.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                >
                  <div className="card-top">
                    <span className="card-name">{job.name}</span>
                    <span className="card-age" title="Time in this stage">
                      {job.age}
                    </span>
                  </div>
                  <div className="card-addr">{job.address}</div>
                  <div className="card-meta">
                    <span className="pill">{job.statusLabel ?? job.stageLabel}</span>
                    {job.checklist && <span className="card-check">{job.checklist}</span>}
                    <span className={`tag tag-${job.track}`}>{job.track === "retail" ? "Retail" : "Insurance"}</span>
                    {job.jobNumber !== null && <span className="mono">#{job.jobNumber}</span>}
                    {job.price && <span className="mono card-price">{job.price}</span>}
                  </div>
                </a>
              ))}
              {col.cards.length === 0 && <p className="col-empty">{dragging ? "Drop here" : "Nothing here"}</p>}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
