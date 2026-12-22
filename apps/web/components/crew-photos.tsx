"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { shrinkPhoto } from "@/lib/photo-shrink";

type Labels = {
  add: string;
  step: string;
  general: string;
  uploading: string;
  saved: string;
  tooBig: string;
  notImage: string;
  failed: string;
};

/** Take or pick photos; each is shrunk on the phone and uploaded one at a time. */
export function CrewPhotoUpload({
  jobId,
  labels,
  steps,
}: {
  jobId: string;
  labels: Labels;
  steps: { value: string; label: string }[];
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState("");
  const [status, setStatus] = useState<{ kind: "busy" | "ok" | "error"; text: string } | null>(null);

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    for (const [i, file] of [...files].entries()) {
      setStatus({ kind: "busy", text: `${labels.uploading} ${i + 1}/${files.length}` });
      const body = new FormData();
      body.set("job", jobId);
      body.set("step", step);
      const { full, thumb } = await shrinkPhoto(file);
      body.set("photo", full, "photo.jpg");
      if (thumb) body.set("thumb", thumb, "thumb.jpg");
      try {
        const res = await fetch("/api/crew/photo", { method: "POST", body });
        if (!res.ok) {
          const reason = (await res.json().catch(() => ({}))) as { error?: string };
          setStatus({
            kind: "error",
            text: reason.error === "large" ? labels.tooBig : reason.error === "type" ? labels.notImage : labels.failed,
          });
          return;
        }
      } catch {
        setStatus({ kind: "error", text: labels.failed });
        return;
      }
    }
    setStatus({ kind: "ok", text: labels.saved });
    if (input.current) input.current.value = "";
    router.refresh();
  }

  return (
    <div className="crew-upload">
      <label>
        {labels.step}
        <select value={step} onChange={(e) => setStep(e.target.value)}>
          <option value="">{labels.general}</option>
          {steps.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn btn-primary crew-upload-btn"
        disabled={status?.kind === "busy"}
        onClick={() => input.current?.click()}
      >
        {labels.add}
      </button>
      <input
        ref={input}
        className="fc-file"
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void upload(e.target.files)}
      />
      {status && (
        <p className={`notice ${status.kind === "error" ? "notice-error" : "notice-ok"}`} role="status">
          {status.text}
        </p>
      )}
    </div>
  );
}
