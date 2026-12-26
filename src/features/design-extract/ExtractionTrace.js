"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { createTraceSequence } from "./traceSequence";
import styles from "./designExtract.module.css";

// Arm only while an extraction is in progress. Saved documents, edits and
// accepting an already displayed review must never replay the sequence.
export function useLayerReveal({ board, viewport, projectId, enabled, generating, paused, ready }) {
  const [session, setSession] = useState(null);
  const [step, setStep] = useState({ focus: -1, shown: 0 });
  const player = useRef(null);
  const active = enabled && !paused && session === projectId && (generating || ready);
  const revealing = active && ready;

  useLayoutEffect(() => {
    if (enabled && generating) {
      setSession(projectId);
      setStep({ focus: -1, shown: 0 });
    } else if (!ready || !enabled) setSession(null);
  }, [enabled, generating, ready, projectId]);

  useLayoutEffect(() => {
    if (!active) return;
    const animation = createTraceSequence(board.current, viewport.current, setStep, () => setSession(null));
    player.current = animation;
    return () => {
      animation.dispose();
      player.current = null;
    };
  }, [active, board, viewport, projectId]);

  useLayoutEffect(() => {
    // Capture the visible source camera before useOpeningFrame fits all layers.
    if (revealing) player.current?.reveal();
  }, [revealing]);

  return { revealing, ...step };
}

// Request canvas access on our signed storage URLs. A host without CORS
// support can still display the image without a fabricated outline.
export function TraceImage({ src, ...props }) {
  const [displayOnly, setDisplayOnly] = useState(false);
  const stored = /^https:\/\/[^/]+\.r2\.cloudflarestorage\.com\//i.test(src);
  const readable = stored && !displayOnly;
  return <img {...props} crossOrigin={readable ? "anonymous" : undefined}
    onError={readable ? () => setDisplayOnly(true) : undefined} src={src} />;
}

export function SourceGlow() {
  return <span aria-hidden="true" data-trace-glow="" className={styles.traceGlow}>
    {["top", "right", "bottom", "left"].map(edge =>
      <span key={edge} data-edge={edge} className={styles.traceWave} />
    )}
  </span>;
}

function TraceTrack() {
  return <g data-track="">
    <g fill="none" stroke="#FFD700" strokeLinecap="round" strokeLinejoin="round">
      <path data-completed="" pathLength="1" />
      <path data-line="" pathLength="1" />
    </g>
    <g data-pen="" opacity="0" fill="#FFD700" stroke="#111315" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M0 0 19 7 10 10 7 19Z" />
      <g>
        <rect x="-16" y="-8" width="32" height="16" rx="8" />
        <g className={styles.traceEyes} fill="#111315" stroke="none">
          <circle cx="-3.5" cy="0" r="2" />
          <circle cx="3.5" cy="0" r="2" />
        </g>
      </g>
    </g>
  </g>;
}

export default function ExtractionTrace({ source = false, index }) {
  return <svg className={styles.extractionTrace} aria-hidden="true" data-trace={source ? "source" : "layer"} data-index={index}
    preserveAspectRatio={source ? "xMidYMin meet" : "none"}>
    {!source && <line data-scan="" x1="4%" x2="96%" stroke="#FFD700" opacity="0" />}
    <TraceTrack />
    {source && <><TraceTrack /><TraceTrack /></>}
  </svg>;
}
