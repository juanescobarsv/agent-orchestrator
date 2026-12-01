"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { buttonClass } from "@/components/ui/states";

export function ResetDemo() {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const reset = () =>
    startTransition(async () => {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      if (!res.ok) {
        setMessage("Reset failed.");
        return;
      }
      const { deleted } = (await res.json()) as { deleted: number };
      setMessage(`${deleted} runs removed. Seeded runs kept.`);
      router.refresh();
    });
  return (
    <div className="flex items-center gap-3 text-xs text-fg-2">
      <button type="button" disabled={pending} onClick={reset} className={buttonClass()}>
        {pending ? "Resetting" : "Reset demo"}
      </button>
      {message ? <span role="status">{message}</span> : null}
    </div>
  );
}
