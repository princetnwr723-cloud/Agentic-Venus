"use client";
import { useEffect, useState } from "react";

/**
 * Hydration guard: false on the server and on the first client render (so both
 * produce identical HTML), true after mount. Anything that depends on
 * localStorage, window, the clock or locale must wait for this.
 */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}
