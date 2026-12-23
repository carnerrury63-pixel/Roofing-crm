"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Checks for the finished measurement every few seconds while the page is open. */
export function RoofScanRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 4000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
