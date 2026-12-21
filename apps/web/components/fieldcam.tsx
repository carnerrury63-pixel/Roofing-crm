"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { shrinkPhoto } from "@/lib/photo-shrink";

const TAGS = {
  front: "Front of house",
  before: "Before",
  damage: "Damage",
  progress: "Progress",
  after: "After",
  other: "Other",
} as const;

/** Take or pick photos for a job from the office app. Each is shrunk on the phone first. */
export function FieldCamUpload({ jobId, defaultTag }: { jobId: string; defaultTag: keyof typeof TAGS }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [tag, setTag] = useState<string>(defaultTag);
  const [status, setStatus] = useState<{ kind: "busy" | "ok" | "error"; text: string } | null>(null);

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    let saved = 0;
    for (const [i, file] of [...files].entries()) {
      setStatus({ kind: "busy", text: `Uploading ${i + 1} of ${files.length}…` });
      const { full, thumb } = await shrinkPhoto(file);
      const body = new FormData();
      body.set("tag", tag);
      body.set("photo", full, "photo.jpg");
      if (thumb) body.set("thumb", thumb, "thumb.jpg");
      try {
        const res = await fetch(`/api/jobs/${jobId}/photos`, { method: "POST", body });
        if (!res.ok) {
          const r = (await res.json().catch(() => ({}))) as { error?: string };
          setStatus({
            kind: "error",
            text:
              r.error === "large"
                ? "That photo is too big. Try again."
                : r.error === "type"
                  ? "That file isn't a photo."
                  : "The photo didn't upload. Check your connection and try again.",
          });
          break;
        }
        saved++;
      } catch {
        setStatus({ kind: "error", text: "No connection. The photo didn't upload." });
        break;
      }
    }
    if (saved === files.length)
      setStatus({ kind: "ok", text: saved === 1 ? "Photo saved." : `${saved} photos saved.` });
    if (input.current) input.current.value = "";
    if (saved > 0) router.refresh();
  }

  return (
    <div className="fc-upload">
      <label>
        Tag
        <select value={tag} onChange={(e) => setTag(e.target.value)}>
          {Object.entries(TAGS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label className="btn btn-primary fc-upload-btn">
        Take or add photos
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
