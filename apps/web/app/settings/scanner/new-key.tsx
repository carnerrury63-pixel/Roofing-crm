"use client";

import { useActionState, useState } from "react";
import { makeScannerKey, type NewKeyState } from "./actions";

/** Make a key, then show it once with a Copy button to paste into the scanner app. */
export function NewKeyForm() {
  const [state, action, pending] = useActionState<NewKeyState, FormData>(makeScannerKey, {});
  const [copied, setCopied] = useState(false);

  if (state.key) {
    return (
      <div className="new-key">
        <p className="notice notice-ok">Key made for {state.name}. Copy it now. It won&apos;t be shown again.</p>
        <code className="key-box">{state.key}</code>
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(state.key ?? "").then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy key"}
        </button>
        <p className="muted small">In the scanner app, tap the gear and paste it into Scanner key.</p>
      </div>
    );
  }

  return (
    <form action={action} className="stack">
      {state.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <label>
        Name it after the phone
        <input name="name" required maxLength={60} placeholder="Dad's iPhone" autoComplete="off" />
      </label>
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? "Making…" : "Make a scanner key"}
      </button>
    </form>
  );
}
