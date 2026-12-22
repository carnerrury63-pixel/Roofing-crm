/** A missing page or a job from another company: same plain answer either way. */
export default function NotFound() {
  return (
    <main className="auth">
      <div className="auth-card">
        <div>
          <h1>Page not found</h1>
          <p className="sub">
            That page doesn&apos;t exist, or it isn&apos;t yours to see. Check the link and try again.
          </p>
        </div>
        <a className="btn btn-primary" href="/">
          Back to the pipeline
        </a>
      </div>
    </main>
  );
}
