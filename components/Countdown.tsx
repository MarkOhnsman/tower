"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export default function Countdown({ expiresAt }: { expiresAt: number }) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let lastRefresh = 0;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      // At expiry, ask the server for the page again: the server decides the hold is gone.
      // Repeat each second in case this clock runs slightly ahead of the server's.
      if (t >= expiresAt && t - lastRefresh > 1000) {
        lastRefresh = t;
        router.refresh();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [expiresAt, router]);

  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return (
    // The server and the browser render this at slightly different moments, so the text can differ.
    <span className="font-monospace fw-bold" suppressHydrationWarning>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
