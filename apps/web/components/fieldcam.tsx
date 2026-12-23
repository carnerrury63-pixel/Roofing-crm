"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { LiveCamera } from "@/components/live-camera";
import { SuggestBox, type Suggestion } from "@/components/suggest-box";
import { shrinkPhoto } from "@/lib/photo-shrink";

const TAGS = {
  front: "Front of house",
  before: "Before",
  damage: "Damage",
  progress: "Progress",
  after: "After",
  other: "Other",
} as const;
type Tag = keyof typeof TAGS;

/** One photo to the job, trying twice so a weak signal doesn't lose it. */
async function send(
  jobId: string,
  tag: string,
  full: Blob,
  thumb: Blob | null,
): Promise<"ok" | "large" | "type" | "failed"> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const body = new FormData();
    body.set("tag", tag);
    body.set("photo", full, "photo.jpg");
    if (thumb) body.set("thumb", thumb, "thumb.jpg");
    try {
      const res = await fetch(`/api/jobs/${jobId}/photos`, { method: "POST", body });
      if (res.ok) return "ok";
      const r = (await res.json().catch(() => ({}))) as { error?: string };
      if (r.error === "large" || r.error === "type") return r.error;
    } catch {
      // no signal: wait a moment and try once more
    }
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  return "failed";
}

/**
 * Take photos with the phone's camera, or upload ones already on the phone, for one job.
 * Each is shrunk on the phone first so it goes up fast on a job-site signal.
 */
export function FieldCamUpload({ jobId, defaultTag }: { jobId: string; defaultTag: Tag }) {
  const router = useRouter();
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [tag, setTag] = useState<string>(defaultTag);
  const [cameraOpen, setCameraOpen] = useState(false);
  // The in-app camera couldn't open (no permission or an older phone): use the phone's own camera instead.
  const fallBack = useCallback(() => {
    setCameraOpen(false);
    camera.current?.click();
  }, []);
  const sendOne = useCallback(
    async (full: Blob, thumb: Blob | null, t: string) => {
      const r = await send(jobId, t, full, thumb);
      return r === "ok" ? ("ok" as const) : r === "failed" ? ("retry" as const) : ("stop" as const);
    },
    [jobId],
  );
  const [status, setStatus] = useState<{ kind: "busy" | "ok" | "error"; text: string } | null>(null);
  const busy = status?.kind === "busy";

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    let saved = 0;
    let problem: string | null = null;
    for (const [i, file] of [...files].entries()) {
      setStatus({ kind: "busy", text: `Uploading ${i + 1} of ${files.length}…` });
      const { full, thumb } = await shrinkPhoto(file);
      const r = await send(jobId, tag, full, thumb);
      if (r === "ok") saved++;
      else
        problem =
          r === "large"
            ? "One photo is too big."
            : r === "type"
              ? "One file isn't a photo."
              : "No signal. Photos that didn't go up are still on your phone; try them again.";
    }
    setStatus(
      problem
        ? { kind: "error", text: `${saved} of ${files.length} saved. ${problem}` }
        : { kind: "ok", text: saved === 1 ? "Photo saved." : `${saved} photos saved.` },
    );
    for (const el of [camera.current, library.current]) if (el) el.value = "";
    if (saved > 0) router.refresh();
  }

  return (
    <div className="fc-upload">
      <label>
        What is it?
        <select value={tag} onChange={(e) => setTag(e.target.value)}>
          {Object.entries(TAGS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <div className="fc-buttons">
        <button
          type="button"
          className="btn btn-primary fc-upload-btn"
          disabled={busy}
          onClick={() => setCameraOpen(true)}
        >
          Take photos
        </button>
        <button
          type="button"
          className="btn btn-quiet fc-upload-btn"
          disabled={busy}
          onClick={() => library.current?.click()}
        >
          Upload photos
        </button>
        {/* Kept on the page (not display:none) so every phone's browser will open the camera from them. */}
        <input
          ref={camera}
          className="fc-file"
          type="file"
          accept="image/*"
          capture="environment"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => void upload(e.target.files)}
        />
        <input
          ref={library}
          className="fc-file"
          type="file"
          accept="image/*"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => void upload(e.target.files)}
        />
      </div>
      {status && (
        <p className={`notice ${status.kind === "error" ? "notice-error" : "notice-ok"}`} role="status">
          {status.text}
        </p>
      )}
      {cameraOpen && (
        <LiveCamera
          title="FieldCam"
          tags={Object.entries(TAGS).map(([value, label]) => ({ value, label }))}
          initialTag={tag}
          upload={sendOne}
          onUnavailable={fallBack}
          onClose={(n) => {
            setCameraOpen(false);
            if (n > 0) {
              setStatus({ kind: "ok", text: n === 1 ? "Photo saved." : `${n} photos saved.` });
              router.refresh();
            }
          }}
        />
      )}
    </div>
  );
}

/** FieldCam's top: find the job, then take or upload photos for it right there. */
export function FieldCamPicker({ initial }: { initial?: Suggestion | null }) {
  const [job, setJob] = useState<Suggestion | null>(initial ?? null);
  return (
    <section className="panel fc-picker">
      <h2 className="section-title">Take photos for a job</h2>
      {job === null ? (
        <SuggestBox
          name="job"
          mode="pick"
          placeholder="Start typing a name, address or job #"
          onPick={setJob}
          inputProps={{ "aria-label": "Find the job" }}
        />
      ) : (
        <>
          <div className="fc-job">
            <div>
              <strong>{job.customerName}</strong>
              {job.jobNumber ? <span className="muted"> · #{job.jobNumber}</span> : null}
              <div className="muted small">
                {job.street}, {job.city} · {job.stageLabel}
              </div>
            </div>
            <button className="btn btn-sm btn-quiet" type="button" onClick={() => setJob(null)}>
              Change job
            </button>
          </div>
          <FieldCamUpload jobId={job.jobId} defaultTag="progress" />
          <p className="small">
            <a href={`/jobs/${job.jobId}#photos`}>Open this job&apos;s photos</a>
          </p>
        </>
      )}
    </section>
  );
}
