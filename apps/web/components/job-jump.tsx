"use client";

import { useEffect, useState } from "react";

/**
 * A row of chips that jump to each part of the job page. Built from the sections actually
 * on the page, so it never links to something this person can't see. Highlights where you are.
 */
export function JobJump() {
  const [items, setItems] = useState<{ id: string; label: string }[]>([]);
  const [here, setHere] = useState<string | null>(null);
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
  if (items.length < 3) return null;
  return (
    <nav className="job-jump" aria-label="Parts of this job">
      {items.map((i) => (
        <a key={i.id} href={`#${i.id}`} aria-current={here === i.id ? "true" : undefined}>
          {i.label}
        </a>
      ))}
    </nav>
  );
}
