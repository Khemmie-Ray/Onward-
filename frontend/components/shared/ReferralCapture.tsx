"use client";

import { useEffect } from "react";

export function ReferralCapture() {
  useEffect(() => {
    try {
      const ref = new URLSearchParams(window.location.search).get("ref");
      const code = ref?.trim().toUpperCase();
      if (code && /^[A-Z0-9]{8}$/.test(code))
        localStorage.setItem("onward_ref", code);
    } catch {
      // storage blocked: the code can still be typed in during sign-up
    }
  }, []);
  return null;
}
