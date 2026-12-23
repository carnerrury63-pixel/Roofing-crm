"use client";

import { useState } from "react";

/** Shares the page's own link with the phone's share sheet, or copies it on a computer. */
export function ShareButton({ title, url, label = "Share" }: { title: string; url?: string; label?: string }) {
  const [done, setDone] = useState<string | null>(null);
  async function share() {
    const link = url ?? window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title, url: link });
        return;
      }
      await navigator.clipboard.writeText(link);
      setDone("Link copied");
    } catch {
      // closed the share sheet: nothing to do
    }
  }
  return (
    <button type="button" className="ho-button ho-button-quiet" onClick={() => void share()}>
      {done ?? label}
    </button>
  );
}
