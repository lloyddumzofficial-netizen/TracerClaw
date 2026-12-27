"use client";

import { useEffect, useRef } from "react";
import ExtractionTrace, { SourceGlow } from "@/features/design-extract/ExtractionTrace";
import { createTraceSequence } from "@/features/design-extract/traceSequence";
import trace from "@/features/design-extract/designExtract.module.css";
import { CheckCircleIcon as CheckCircle2 } from "@/components/icons";
import SafeInlineSVG from "@/components/shared/SafeInlineSVG";
import { ArtworkProgressOverlay } from "@/features/design-extract/ExtractionProgress";
import useElapsedTime, { formatElapsedTime } from "@/hooks/useElapsedTime";
import styles from "./WorkspaceProcessingLoader.module.css";

function GarmentProgress({ previewUrl, label, detail, scannerSize, elapsed, reducedMotion, completedSteps }) {
  const frame = useRef(null);
  // Like Design Extract, use the workspace preference for the tracing preview.
  const motion = !reducedMotion;

  useEffect(() => {
    if (!motion || !previewUrl) return;
    const player = createTraceSequence(frame.current);
    return () => player.dispose();
  }, [motion, previewUrl]);

  return (
    <div className={`${styles.scanner} ${trace.traceHost} ${motion ? "" : trace.reducedMotion}`}>
      <div ref={frame} className={`${styles.scannerFrame} ${trace.artworkFrame}`} style={scannerSize}>
        {motion && previewUrl && <SourceGlow />}
        {previewUrl && <img src={previewUrl} alt="" referrerPolicy="no-referrer" decoding="async" draggable={false} />}
        <ExtractionTrace key={motion ? "tracing" : "still"} source />
        <ArtworkProgressOverlay title={label} detail={detail} elapsed={elapsed} label={`${label} progress`} outline reducedMotion={!motion}>
          <div className={styles.completedSteps} role="group" aria-label="Completed steps" aria-live="polite">
            {completedSteps.map(step => (
              <span key={step}>
                <CheckCircle2 size={16} weight="duotone" aria-hidden="true" />
                {step}
              </span>
            ))}
          </div>
        </ArtworkProgressOverlay>
      </div>
    </div>
  );
}

export default function WorkspaceProcessingLoader({
  previewUrl,
  label,
  detail,
  stageIndex = 0,
  stageCount = 3,
  stageLabels = [],
  completedSteps = [],
  className = "",
  scannerSize,
  reducedMotion = false,
}) {
  const elapsed = useElapsedTime(true, scannerSize ? previewUrl : stageIndex);
  if (scannerSize) {
    return <GarmentProgress {...{ previewUrl, label, detail, scannerSize, elapsed, reducedMotion, completedSteps }} />;
  }

  const stage = "Stage " + (stageIndex + 1) + " of " + stageCount;
  return (
    <div className={`processing-blueprint-stage ${className}`.trim()} role="status" aria-live="polite">
      <div className="processing-blueprint-bg" />
      <div className="processing-blueprint-board">
        <div className="processing-blueprint-canvas">
          {previewUrl && (
            <img
              src={previewUrl}
              alt="Processing preview"
              referrerPolicy="no-referrer"
              decoding="async"
            />
          )}
          <div className="processing-canvas-shade" aria-hidden="true" />
          <span className="processing-canvas-scan" aria-hidden="true" />
          <div className="processing-logo-outline" aria-hidden="true">
            <img className="processing-logo-ghost" src="/new-logo/processing-outline-v2.svg" alt="" decoding="async" />
            <SafeInlineSVG className="processing-logo-vector" url="/new-logo/processing-outline-v2.svg" />
            <span className="processing-logo-orbit is-outer" />
            <span className="processing-logo-orbit is-inner" />
            <span className="processing-logo-node n1" />
            <span className="processing-logo-node n2" />
            <span className="processing-logo-node n3" />
            <span className="processing-logo-node n4" />
          </div>
        </div>
      </div>

      <div className="processing-layer-panel">
        <div className="processing-layer-header">
          <span>
            <i className="processing-stage-dot" aria-hidden="true" />
            {label}
          </span>
          <strong>
            <span className={styles.elapsed} aria-hidden="true">{formatElapsedTime(elapsed)} elapsed</span>
            <em>{stage}</em>
          </strong>
        </div>
        <div className={`processing-progress-track ${styles.indeterminate}`} role="progressbar" aria-label={label}>
          <i />
        </div>
        <p>{detail}</p>
        {elapsed >= 45 && <p className={styles.slowNotice}>Taking longer than usual. Your source is still available.</p>}
        <div className={`processing-layer-stack ${styles.stageStack}`}>
          {stageLabels.map((stageLabel, index) => {
            const state = index < stageIndex ? "is-done" : index === stageIndex ? "is-active" : "is-pending";
            return (
              <div key={stageLabel} className={state}>
                {index < stageIndex
                  ? <CheckCircle2 size={13} />
                  : index === stageIndex
                    ? (
                      <span className="processing-stage-activity" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                    )
                    : <span className="processing-stage-pip" aria-hidden="true">{index + 1}</span>}
                <span>{stageLabel}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
