"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ImageIcon as ImageIcon, SparkleIcon as Sparkles } from "@/components/icons";
import WorkspaceZoomControls from "@/components/workspace/WorkspaceZoomControls";
import WorkspaceProcessingLoader from "@/components/workspace/WorkspaceProcessingLoader";
import styles from "./image-tool.module.css";

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;

const INSET = 28;

function CanvasArtwork({ src, alt, zoom, onLoad, pixels }) {
  const drag = useRef(null);
  if (pixels) {
    // Both panes show the same region at the output's pixel scale.
    const width = Math.round(pixels.width * zoom);
    const height = Math.round(pixels.height * zoom);
    return (
      <div className={styles.pixelSpace} style={{ width: width + 2 * INSET, height: height + 2 * INSET }}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          const pane = event.currentTarget.parentElement;
          if (pane.scrollWidth <= pane.clientWidth && pane.scrollHeight <= pane.clientHeight) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX + pane.scrollLeft, y: event.clientY + pane.scrollTop };
        }}
        onPointerMove={event => {
          if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
          event.currentTarget.parentElement.scrollTo(drag.current.x - event.clientX, drag.current.y - event.clientY);
        }}
        onLostPointerCapture={() => { drag.current = null; }}>
        <img src={src} alt={alt} draggable={false} onLoad={onLoad} style={{ width, height }} />
      </div>
    );
  }
  const surfaceScale = Math.max(1, zoom);
  const artworkScale = Math.min(1, zoom);
  return (
    <div className={styles.canvasZoomSpace} style={{ width: `${surfaceScale * 100}%`, height: `${surfaceScale * 100}%` }}>
      <div className={styles.canvasArtwork} style={{ width: `${artworkScale * 100}%`, height: `${artworkScale * 100}%` }}>
        <img src={src} alt={alt} draggable={false} onLoad={onLoad} />
      </div>
    </div>
  );
}

export default function ImageToolSplitWorkspace({
  tool,
  previewSurface = "checker",
  sourceUrl,
  resultUrl,
  isProcessing,
  errorMessage,
  onRun,
  canRun,
  noCredits,
  processingStatus,
  runLabel,
  topUpLabel = "Get more Claws",
  onResultLoad,
  sourceHeading,
  outputHeading,
  outputPixels,
  emptyOutput,
  className = "",
}) {
  const [manualZoom, setZoom] = useState(null);
  const [fit, setFit] = useState(1);
  const zoom = manualZoom ?? (outputPixels ? fit : 1);
  const minZoom = outputPixels ? Math.min(fit, 0.1) : MIN_ZOOM;
  const [aspectRatio, setAspectRatio] = useState(null);
  const leftScrollRef = useRef(null);
  const pairRef = useRef(null);
  const rightScrollRef = useRef(null);
  const syncingRef = useRef(false);

  useLayoutEffect(() => {
    setZoom(null);
    leftScrollRef.current?.scrollTo({ left: 0, top: 0 });
    rightScrollRef.current?.scrollTo({ left: 0, top: 0 });
  }, [sourceUrl, outputPixels?.url]);

  const pixelWidth = outputPixels?.width;
  const pixelHeight = outputPixels?.height;
  useLayoutEffect(() => {
    if (!pixelWidth || !pixelHeight) return;
    const surfaces = [leftScrollRef.current, rightScrollRef.current];
    const measure = () => setFit(Math.min(1, ...surfaces.map(surface =>
      Math.min(Math.max(1, surface.clientWidth - 2 * INSET) / pixelWidth,
        Math.max(1, surface.clientHeight - 2 * INSET) / pixelHeight))));
    measure();
    const observer = new ResizeObserver(measure);
    surfaces.forEach(surface => observer.observe(surface));
    return () => observer.disconnect();
  }, [pixelWidth, pixelHeight]);

  const center = useRef([0.5, 0.5]);
  useLayoutEffect(() => {
    if (!pixelWidth) return;
    for (const surface of [leftScrollRef.current, rightScrollRef.current]) {
      surface.scrollLeft = surface.scrollWidth * center.current[0] - surface.clientWidth / 2;
      surface.scrollTop = surface.scrollHeight * center.current[1] - surface.clientHeight / 2;
    }
  }, [zoom, pixelWidth, pixelHeight]);

  const updateZoom = useCallback((value) => {
    const pane = rightScrollRef.current;
    if (pixelWidth && pane) {
      center.current = [(pane.scrollLeft + pane.clientWidth / 2) / pane.scrollWidth,
        (pane.scrollTop + pane.clientHeight / 2) / pane.scrollHeight];
    }
    setZoom(current => Math.min(MAX_ZOOM, Math.max(minZoom,
      typeof value === "function" ? value(current ?? (pixelWidth ? fit : 1)) : value)));
  }, [pixelWidth, fit, minZoom]);

  const syncScroll = useCallback((source, target) => {
    if (syncingRef.current || !source || !target) return;
    syncingRef.current = true;
    const sourceMaxX = Math.max(1, source.scrollWidth - source.clientWidth);
    const sourceMaxY = Math.max(1, source.scrollHeight - source.clientHeight);
    const targetMaxX = Math.max(0, target.scrollWidth - target.clientWidth);
    const targetMaxY = Math.max(0, target.scrollHeight - target.clientHeight);
    target.scrollLeft = (source.scrollLeft / sourceMaxX) * targetMaxX;
    target.scrollTop = (source.scrollTop / sourceMaxY) * targetMaxY;
    requestAnimationFrame(() => { syncingRef.current = false; });
  }, []);

  const stepZoom = useCallback(direction => {
    updateZoom(current => pixelWidth ? current * (direction > 0 ? 1.25 : 0.8) : current + direction * 0.25);
  }, [updateZoom, pixelWidth]);

  useEffect(() => {
    // React's passive wheel listener cannot prevent simultaneous browser zoom.
    const pair = pairRef.current;
    const handleWheel = event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      stepZoom(event.deltaY < 0 ? 1 : -1);
    };
    pair.addEventListener("wheel", handleWheel, { passive: false });
    return () => pair.removeEventListener("wheel", handleWheel);
  }, [stepZoom]);

  const handleImageLoad = useCallback((event) => {
    const image = event.currentTarget;
    if (image.naturalWidth && image.naturalHeight) setAspectRatio(image.naturalWidth / image.naturalHeight);
  }, []);

  return (
    <section className={`${styles.splitWorkspace} ${className}`} aria-label={tool.workspaceLabel}>
      <div className={styles.stageToolbar}>
        <div className={styles.stageTools}>
          {sourceHeading || <span className={styles.sourceState}><i aria-hidden="true" /> {isProcessing ? processingStatus || "Processing" : resultUrl ? "Output ready" : "Source ready"}</span>}
          <WorkspaceZoomControls
            zoom={zoom}
            min={minZoom}
            max={MAX_ZOOM}
            onZoomOut={() => stepZoom(-1)}
            onZoomIn={() => stepZoom(1)}
            onFit={() => setZoom(null)}
          />
        </div>
        <div className={styles.singleStage}>
          {outputHeading || <><span>1. {tool.stageName}</span><i aria-hidden="true" /></>}
          {outputPixels && (
            <button type="button" className={styles.actualSize} aria-label="View output at actual size"
              title="One output pixel per CSS pixel" onClick={() => updateZoom(1)}>1:1</button>
          )}
        </div>
      </div>

      <div ref={pairRef} className={styles.canvasPair} style={aspectRatio ? { "--source-aspect": aspectRatio } : undefined}>
        <div className={`${styles.canvasPane} ${styles.originalPane}`}>
          {!sourceHeading && <div className={styles.canvasLabel}>Original</div>}
          <div
            ref={leftScrollRef}
            className={styles.canvasSurface}
            onScroll={() => syncScroll(leftScrollRef.current, rightScrollRef.current)}
          >
            <CanvasArtwork src={sourceUrl} alt="Original uploaded artwork" zoom={zoom} pixels={outputPixels} onLoad={handleImageLoad} />
          </div>
        </div>

        <div className={styles.canvasPane}>
          {!outputHeading && <div className={`${styles.canvasLabel} ${resultUrl ? styles.readyLabel : ""} ${tool.transparent && resultUrl && previewSurface === "light" ? styles.lightLabel : ""}`}>{tool.canvasOutputLabel}</div>}
          <div
            ref={rightScrollRef}
            className={`${styles.canvasSurface} ${tool.transparent && resultUrl ? styles[`surface_${previewSurface}`] : ""}`}
            onScroll={() => syncScroll(rightScrollRef.current, leftScrollRef.current)}
          >
            {resultUrl ? (
              <CanvasArtwork src={resultUrl} alt={tool.transparent ? "Artwork with transparent background" : "Upscaled artwork"} zoom={zoom} pixels={outputPixels} onLoad={onResultLoad} />
            ) : isProcessing ? (
              <WorkspaceProcessingLoader
                previewUrl={sourceUrl}
                label={tool.loadingTitle}
                detail={processingStatus || tool.loadingDetail}
                stageCount={1}
                stageLabels={[tool.modeName]}
                className={styles.outputLoader}
              />
            ) : emptyOutput || (
              <div className={styles.outputPlaceholder}>
                <span className={`${styles.placeholderIcon} ${errorMessage ? styles.errorIcon : ""}`}><ImageIcon size={18} /></span>
                <strong>{errorMessage ? tool.interruptedLabel : tool.placeholderTitle}</strong>
                <p>{errorMessage || tool.placeholderDetail}</p>
                <button type="button" onClick={onRun} disabled={!canRun}>
                  <Sparkles size={13} /> {noCredits ? topUpLabel : runLabel || (errorMessage ? tool.retryLabel : tool.runLabel)}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
