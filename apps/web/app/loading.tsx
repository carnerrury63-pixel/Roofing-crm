/** Shown while a page loads: a quiet placeholder in the page's shape instead of a blank screen. */
export default function Loading() {
  return (
    <main className="page-loading" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <div className="skel skel-title" />
      <div className="skel-row">
        <div className="skel skel-tile" />
        <div className="skel skel-tile" />
        <div className="skel skel-tile" />
      </div>
      <div className="skel skel-panel" />
      <div className="skel skel-panel" />
    </main>
  );
}
