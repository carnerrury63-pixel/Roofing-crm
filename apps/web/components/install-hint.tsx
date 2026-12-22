"use client";

import { useEffect, useState } from "react";

type Phone = "iphone" | "android" | null;
type InstallEvent = Event & { prompt: () => Promise<void> };

const KEY = "install-hint-hidden";

/** True once the app is opened from the home screen icon. */
function onHomeScreen(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function whichPhone(): Phone {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1)) return "iphone";
  if (/Android/.test(ua)) return "android";
  return null;
}

/** Steps for putting the app on the phone's home screen, for the phone in hand. */
export function InstallSteps({ phone }: { phone: "iphone" | "android" }) {
  return phone === "iphone" ? (
    <ol className="install-steps">
      <li>
        Open this page in <strong>Safari</strong>.
      </li>
      <li>
        Tap the <strong>Share</strong> button (the square with an arrow). If you see a <strong>⋯</strong> menu instead,
        tap it, then <strong>Share</strong>.
      </li>
      <li>
        Scroll down and tap <strong>Add to Home Screen</strong>.
      </li>
      <li>
        Tap <strong>Add</strong>. The icon is now on your home screen.
      </li>
    </ol>
  ) : (
    <ol className="install-steps">
      <li>
        Open this page in <strong>Chrome</strong>.
      </li>
      <li>
        Tap the <strong>⋮</strong> menu at the top right.
      </li>
      <li>
        Tap <strong>Add to Home screen</strong> (or <strong>Install app</strong>).
      </li>
      <li>
        Tap <strong>Add</strong>. The icon is now on your home screen.
      </li>
    </ol>
  );
}

/**
 * A small tip on phones: put the app on the home screen. Hidden once it's opened from the icon,
 * or after "Not now". On Android it can install with one tap.
 */
export function InstallHint() {
  const [phone, setPhone] = useState<Phone>(null);
  const [open, setOpen] = useState(false);
  const [android, setAndroid] = useState<InstallEvent | null>(null);

  useEffect(() => {
    if (onHomeScreen()) return;
    let hidden = false;
    try {
      hidden = localStorage.getItem(KEY) === "1";
    } catch {
      // private browsing: show it
    }
    if (hidden) return;
    setPhone(whichPhone());
    const grab = (e: Event) => {
      e.preventDefault();
      setAndroid(e as InstallEvent);
    };
    window.addEventListener("beforeinstallprompt", grab);
    return () => window.removeEventListener("beforeinstallprompt", grab);
  }, []);

  if (!phone) return null;

  function hide() {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // nothing to remember it in
    }
    setPhone(null);
  }

  return (
    <aside className="install-hint" aria-label="Put the app on your phone">
      <div className="install-hint-row">
        <span>
          <strong>Put this app on your phone.</strong> One tap opens it, like any app.
        </span>
        <span className="install-hint-actions">
          {android ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void android.prompt()}>
              Install
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(!open)}>
              {open ? "Hide steps" : "Show me how"}
            </button>
          )}
          <button type="button" className="link-btn" onClick={hide}>
            Not now
          </button>
        </span>
      </div>
      {open && <InstallSteps phone={phone} />}
    </aside>
  );
}
