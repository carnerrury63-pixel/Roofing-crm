"use client";

import { useEffect, useState } from "react";

/**
 * The parts of the job page, top to bottom: a list down the left side on a computer or tablet, and a
 * "Sections" button on a phone that opens the same list. Built from the sections actually on the page, so it
 * never links to something this person can't see. Highlights where you are.
 */
export function JobJump() {
  const [items, setItems] = useState<{ id: string; label: string }[]>([]);
  const [here, setHere] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const sections = [...document.querySelectorAll<HTMLElement>(".job-grid > section[id]")];
    setItems(
      sections.map((s) => ({
        id: s.id,
        label: s.dataset.jump ?? s.querySelector("h2")?.firstChild?.textContent?.trim() ?? s.id,
      })),
    );
    const seen = new IntersectionObserver(
      (entries) => {
        const top = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setHere(top.target.id);
      },
      { rootMargin: "-80px 0px -60% 0px" },
    );
    sections.forEach((s) => seen.observe(s));
    return () => seen.disconnect();
  }, []);
  if (items.length < 3) return <div className="job-jump-space" />;
  const current = items.find((i) => i.id === here)?.label ?? items[0]?.label ?? "";
  return (
    <nav className={`job-jump${open ? " is-open" : ""}`} aria-label="Parts of this job">
      <button type="button" className="job-jump-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="muted small">Sections</span>
        <span>{current}</span>
        <span aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      <ol className="job-jump-list">
        {items.map((i) => (
          <li key={i.id}>
            <a href={`#${i.id}`} aria-current={here === i.id ? "true" : undefined} onClick={() => setOpen(false)}>
              {i.label}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
