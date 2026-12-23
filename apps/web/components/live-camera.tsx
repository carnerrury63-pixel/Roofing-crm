"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type CameraTag = { value: string; label: string };
type Upload = (full: Blob, thumb: Blob | null, tag: string) => Promise<"ok" | "retry" | "stop">;

type Labels = {
  done: string;
  saving: (n: number) => string;
  saved: (n: number) => string;
  failed: (n: number) => string;
  finishing: (n: number) => string;
  starting: string;
  flip: string;
  close: string;
  light: string;
  shutter: string;
};

const ENGLISH: Labels = {
  done: "Done",
  saving: (n) => `Saving ${n}…`,
  saved: (n) => (n === 1 ? "1 photo saved" : `${n} photos saved`),
  failed: (n) =>
    n === 1 ? "1 photo didn't save. Keep going; it will try again." : `${n} photos didn't save. They'll try again.`,
  finishing: (n) => `Finishing ${n} ${n === 1 ? "photo" : "photos"}…`,
  starting: "Opening the camera…",
  flip: "Switch camera",
  close: "Close camera",
  light: "Light",
  shutter: "Take photo",
};

export const SPANISH: Labels = {
  done: "Listo",
  saving: (n) => `Guardando ${n}…`,
  saved: (n) => (n === 1 ? "1 foto guardada" : `${n} fotos guardadas`),
  failed: (n) =>
    n === 1
      ? "1 foto no se guardó. Siga; se intentará otra vez."
      : `${n} fotos no se guardaron. Se intentará otra vez.`,
  finishing: (n) => `Terminando ${n} ${n === 1 ? "foto" : "fotos"}…`,
  starting: "Abriendo la cámara…",
  flip: "Cambiar cámara",
  close: "Cerrar cámara",
  light: "Luz",
  shutter: "Tomar foto",
};

/** A frame from the camera as a JPEG, at most `side` pixels on its long edge. */
function grab(video: HTMLVideoElement, side: number, quality: number): Promise<Blob | null> {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return Promise.resolve(null);
  const scale = Math.min(1, side / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(video, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, "image/jpeg", quality));
}

/**
 * The camera, inside the app: point, tap the big button, and keep going. Every photo goes up to the job by
 * itself in the background (trying again on a weak signal), so there's no "Use Photo" step between shots.
 * If the camera can't open (no permission, old phone), `onUnavailable` hands off to the phone's own camera.
 */
export function LiveCamera({
  title,
  tags,
  initialTag,
  upload,
  onClose,
  onUnavailable,
  labels = ENGLISH,
}: {
  title: string;
  tags: CameraTag[];
  initialTag: string;
  upload: Upload;
  onClose: (saved: number) => void;
  onUnavailable: () => void;
  labels?: Labels;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const queue = useRef<{ full: Blob; thumb: Blob | null; tag: string; tries: number }[]>([]);
  const busy = useRef(false);
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [tag, setTag] = useState(initialTag);
  const [saved, setSaved] = useState(0);
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState(0);
  const [lastThumb, setLastThumb] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [torch, setTorch] = useState<boolean | null>(null);
  const [closing, setClosing] = useState(false);

  const stop = useCallback(() => {
    for (const t of stream.current?.getTracks() ?? []) t.stop();
    stream.current = null;
  }, []);

  // Open the camera; on any trouble, hand off to the phone's own camera.
  useEffect(() => {
    let live = true;
    async function open() {
      setReady(false);
      stop();
      if (!navigator.mediaDevices?.getUserMedia) return onUnavailable();
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        });
        if (!live) {
          for (const t of s.getTracks()) t.stop();
          return;
        }
        stream.current = s;
        const v = video.current;
        if (v) {
          v.srcObject = s;
          await v.play().catch(() => {});
        }
        const track = s.getVideoTracks()[0];
        const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
        setTorch(caps.torch ? false : null);
        setReady(true);
      } catch {
        if (live) onUnavailable();
      }
    }
    void open();
    return () => {
      live = false;
      stop();
    };
  }, [facing, onUnavailable, stop]);

  // Sends waiting photos one at a time; a failed one goes to the back of the line and tries again.
  const pump = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    while (queue.current.length > 0) {
      const item = queue.current[0];
      if (!item) break;
      let result: "ok" | "retry" | "stop" = "retry";
      try {
        result = await upload(item.full, item.thumb, item.tag);
      } catch {
        result = "retry";
      }
      queue.current.shift();
      if (result === "ok") setSaved((n) => n + 1);
      else if (result === "retry" && item.tries < 4) {
        queue.current.push({ ...item, tries: item.tries + 1 });
        setFailed((n) => n + 1);
        await new Promise((ok) => setTimeout(ok, 1500 * (item.tries + 1)));
        setFailed((n) => Math.max(0, n - 1));
      } else setFailed((n) => n + 1);
      setPending(queue.current.length);
    }
    busy.current = false;
  }, [upload]);

  async function shoot() {
    const v = video.current;
    if (!v || !ready) return;
    setFlash(true);
    setTimeout(() => setFlash(false), 140);
    navigator.vibrate?.(15);
    const [full, thumb] = await Promise.all([grab(v, 1600, 0.82), grab(v, 400, 0.72)]);
    if (!full) return;
    if (thumb) {
      setLastThumb((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(thumb);
      });
    }
    queue.current.push({ full, thumb, tag, tries: 0 });
    setPending(queue.current.length);
    void pump();
  }

  async function toggleTorch() {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  }

  // Done waits for photos still going up, so none are lost.
  async function done() {
    setClosing(true);
    for (let i = 0; i < 120 && (queue.current.length > 0 || busy.current); i++) {
      await new Promise((ok) => setTimeout(ok, 500));
    }
    stop();
    onClose(saved);
  }

  useEffect(() => () => {
    if (lastThumb) URL.revokeObjectURL(lastThumb);
  });

  const status = closing
    ? labels.finishing(pending)
    : pending > 0
      ? labels.saving(pending)
      : failed > 0
        ? labels.failed(failed)
        : saved > 0
          ? labels.saved(saved)
          : "";

  return (
    <div className="cam" role="dialog" aria-modal="true" aria-label={title}>
      <video ref={video} className="cam-video" playsInline muted autoPlay />
      {!ready && <p className="cam-starting">{labels.starting}</p>}
      {flash && <div className="cam-flash" aria-hidden="true" />}
      <div className="cam-top">
        <button type="button" className="cam-round" onClick={() => void done()} aria-label={labels.close}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        <span className="cam-title">{title}</span>
        <div className="cam-top-right">
          {torch !== null && (
            <button
              type="button"
              className={`cam-round${torch ? " is-on" : ""}`}
              onClick={() => void toggleTorch()}
              aria-label={labels.light}
              aria-pressed={torch}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="cam-round"
            onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
            aria-label={labels.flip}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7h11l-3-3M20 17H9l3 3" />
            </svg>
          </button>
        </div>
      </div>
      {tags.length > 1 && (
        <div className="cam-tags" role="group" aria-label="What is it?">
          {tags.map((t) => (
            <button
              key={t.value}
              type="button"
              className={`cam-tag${tag === t.value ? " is-on" : ""}`}
              aria-pressed={tag === t.value}
              onClick={() => setTag(t.value)}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      <div className="cam-bottom">
        <div className="cam-thumb" aria-live="polite">
          {lastThumb ? <img src={lastThumb} alt="" /> : <span />}
          {saved + pending > 0 && <span className="cam-count">{saved + pending}</span>}
        </div>
        <button
          type="button"
          className="cam-shutter"
          onClick={() => void shoot()}
          disabled={!ready || closing}
          aria-label={labels.shutter}
        >
          <span />
        </button>
        <button type="button" className="cam-done" onClick={() => void done()} disabled={closing}>
          {labels.done}
        </button>
      </div>
      {status && (
        <p className={`cam-status${failed > 0 && pending === 0 ? " is-bad" : ""}`} role="status">
          {status}
        </p>
      )}
    </div>
  );
}
