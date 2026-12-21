"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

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

const MAX_SIDE = 1600;

/** Shrinks a phone photo to at most 1600 pixels on the long side, as a JPEG. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return blob ?? file;
  } catch {
    return file;
  }
}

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
      body.set("photo", await shrink(file), "photo.jpg");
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
      <label className="btn btn-primary crew-upload-btn">
        {labels.add}
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          hidden
          disabled={status?.kind === "busy"}
          onChange={(e) => void upload(e.target.files)}
        />
      </label>
      {status && (
        <p className={`notice ${status.kind === "error" ? "notice-error" : "notice-ok"}`} role="status">
          {status.text}
        </p>
      )}
    </div>
  );
}
