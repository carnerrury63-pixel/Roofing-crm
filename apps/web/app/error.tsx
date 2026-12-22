"use client";

/** A friendly stop when a page fails, with a way to try again. Nothing technical is shown. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <div>
          <h1>Something went wrong</h1>
          <p className="sub">
            This page didn&apos;t load. Your work is saved. Try again, and if it keeps happening, send us the code
            below.
          </p>
        </div>
        {error.digest && <p className="mono small muted">Code: {error.digest}</p>}
        <div className="stack">
          <button className="btn btn-primary" type="button" onClick={() => reset()}>
            Try again
          </button>
          <a className="btn btn-quiet" href="/">
            Back to the pipeline
          </a>
        </div>
      </div>
    </main>
  );
}
