"use client";

import { useState } from "react";
import { ImageIcon } from "lucide-react";
import { getProofUrl, type Submission } from "@/lib/submissions";

/**
 * Proof photo that downloads only when tapped. Loading every photo with the
 * list is what used up the Supabase egress quota. Once shown, tapping it opens
 * the full photo in a new tab.
 */
export default function ProofPhoto({
  submission,
  className,
}: {
  submission: Submission;
  /** Size classes, e.g. "h-20 w-20". */
  className: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");

  async function load() {
    setState("loading");
    const next = await getProofUrl(submission).catch(() => null);
    setUrl(next);
    setState(next ? "idle" : "error");
  }

  if (url) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" title="Open full photo" className="shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Proof" className={`${className} rounded-lg object-cover`} />
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={load}
      disabled={state === "loading"}
      aria-label={`View proof photo from ${submission.submitterName}`}
      className={`${className} flex shrink-0 flex-col items-center justify-center gap-1 rounded-lg bg-slate-100 text-[11px] font-medium text-navy transition-colors hover:bg-slate-200`}
    >
      <ImageIcon size={16} />
      {state === "loading" ? "…" : state === "error" ? "Retry" : "View"}
    </button>
  );
}
