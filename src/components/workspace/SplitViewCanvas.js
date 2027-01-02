"use client";

import { memo, useMemo, useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { CheckCircleIcon, WarningCircleIcon as AlertCircle, SparkleIcon as Sparkles } from "@/components/icons";
import SafeInlineSVG from "@/components/shared/SafeInlineSVG";
import WorkspaceLoadingIndicator from "@/components/shared/WorkspaceLoadingIndicator";
import WorkspaceProcessingLoader from "./WorkspaceProcessingLoader";
import { layerLight } from "@/features/design-extract/traceSequence";
import traceStyles from "@/features/design-extract/designExtract.module.css";
import { isGarmentProject } from "@/lib/artworkEdits";
import { garmentWidthFactor } from "@/lib/garmentSides";
import { GARMENT_MODERATION_PAUSED } from "@/lib/traceProviderErrors";
import {
  calculateFittedArtworkLayout,
  calculateSynchronizedPan,
  calculateZoomLayerSize,
} from "./workspaceCanvasNavigation";
import WorkspaceZoomControls from "./WorkspaceZoomControls";


const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
const WHEEL_ZOOM_SENSITIVITY = 0.00145;
const WHEEL_ZOOM_EASE_MS = 46;
const PREVIEW_TRANSITION_MIN_MS = 320;
const PREVIEW_REVEAL_MS = 320;
const DETAIL_LENS_SIZE = 192;

function createZoomAnchor(leftPane, rightPane, pointer) {
  const leftRect = leftPane.getBoundingClientRect();
  const rightRect = rightPane.getBoundingClientRect();
  const activeRect = pointer.x < rightRect.left ? leftRect : rightRect;
  const focusX = Math.min(1, Math.max(0, (pointer.x - activeRect.left) / activeRect.width));
  const focusY = Math.min(1, Math.max(0, (pointer.y - activeRect.top) / activeRect.height));

  const capturePane = (pane) => {
    const localX = pane.clientWidth * focusX;
    const localY = pane.clientHeight * focusY;
    return {
      localX,
      localY,
      pointX: pane.scrollLeft + localX,
      pointY: pane.scrollTop + localY,
      scrollWidth: pane.scrollWidth,
      scrollHeight: pane.scrollHeight,
    };
  };

  return {
    leftPane: capturePane(leftPane),
    rightPane: capturePane(rightPane),
  };
}

function resolveZoomAnchor(anchor, leftPane, rightPane) {
  const resolvePane = (captured, current) => ({
    left: captured.pointX * (current.scrollWidth / captured.scrollWidth) - captured.localX,
    top: captured.pointY * (current.scrollHeight / captured.scrollHeight) - captured.localY,
  });

  return {
    leftPane: resolvePane(anchor.leftPane, leftPane),
    rightPane: resolvePane(anchor.rightPane, rightPane),
  };
}

function WorkspaceOutputLoader({ label = "Loading preview" }) {
  return (
    <div className="workspace-output-loader" role="status" aria-label={label}>
      <WorkspaceLoadingIndicator label={label} logoSize={72} />
    </div>
  );
}

function DetailLens({ lensRef }) {
  return <canvas ref={lensRef} className="workspace-detail-lens" width={DETAIL_LENS_SIZE * 2}
    height={DETAIL_LENS_SIZE * 2} style={{ width: DETAIL_LENS_SIZE, height: DETAIL_LENS_SIZE }} hidden aria-hidden="true" />;
}

// Both previews use object-fit: contain. Letterboxing can differ between the two.
function fittedImage(image) {
  if (!image?.naturalWidth || !image.naturalHeight) return null;
  const rect = image.getBoundingClientRect();
  const scale = Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight);
  if (scale <= 0) return null;
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  return { image, width, height, left: rect.left + (rect.width - width) / 2, top: rect.top + (rect.height - height) / 2 };
}

function drawLens(lens, frame, u, v) {
  const context = lens.getContext("2d");
  if (!context) return;
  const half = lens.width / 2;
  const detailScale = 3 * lens.width / DETAIL_LENS_SIZE;
  const x = frame.width * u;
  const y = frame.height * v;
  context.clearRect(0, 0, lens.width, lens.height);
  context.drawImage(frame.image, half - x * detailScale, half - y * detailScale, frame.width * detailScale, frame.height * detailScale);
  // Anchor to the pane, outside the scroll area, so a lens never increases its scroll range.
  const pane = lens.parentElement.getBoundingClientRect();
  lens.style.transform = `translate(${frame.left + x - pane.left - DETAIL_LENS_SIZE / 2}px, ${frame.top + y - pane.top - DETAIL_LENS_SIZE / 2}px)`;
  lens.hidden = false;
}

function OutputRaster({ proxyUrl, directUrl, onReady, onError, imageRef, lensEvents, showLoader, onRevealEnd }) {
  const [attempt, setAttempt] = useState(0);
  const [retry, setRetry] = useState(0);
  const [isLoaded, setIsLoaded] = useState(false);
  const lightRef = useRef(null);

  useEffect(() => {
    if (!onRevealEnd || !isLoaded) return;
    const paint = layerLight(lightRef.current, imageRef.current);
    if (!paint) return onRevealEnd();
    let frame;
    const start = performance.now();
    const reveal = now => {
      const t = Math.min(1, Math.max(0, (now - start) / 900));
      paint(t);
      if (t < 1) frame = requestAnimationFrame(reveal);
      else onRevealEnd();
    };
    frame = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(frame);
  }, [isLoaded, onRevealEnd, imageRef]);

  useEffect(() => {
    if (attempt === 2) onError();
  }, [attempt, onError]);

  if (attempt === 2) {
    return (
      <div role="alert" style={{ color: "#aaa", textAlign: "center", fontSize: 12, lineHeight: 1.5 }}>
        <div>Saved image preview could not be loaded.</div>
        <button type="button" onClick={() => { setRetry(value => value + 1); setAttempt(0); }} style={{ marginTop: 10, padding: "7px 12px", background: "#222", border: "1px solid #444", borderRadius: 4, color: "#ddd", cursor: "var(--dc-cursor-pointer, pointer)" }}>
          Retry preview
        </button>
      </div>
    );
  }

  const src = attempt === 0
    ? `${proxyUrl}${retry ? `&previewRetry=${retry}` : ""}`
    : directUrl;

  return (
    <div className="workspace-output-raster">
      {showLoader && !isLoaded && <WorkspaceOutputLoader />}
      <img
        ref={imageRef}
        src={src}
        draggable={false}
        alt="Output"
        referrerPolicy="no-referrer"
        onLoad={(event) => {
          const image = event.currentTarget;
          const reveal = () => {
            setIsLoaded(true);
            onReady?.();
          };
          if (typeof image.decode === "function") image.decode().then(reveal, reveal);
          else reveal();
        }}
        onError={() => {
          lensEvents?.onPointerLeave();
          setIsLoaded(false);
          setAttempt(current => current === 0 && directUrl ? 1 : 2);
        }}
        {...(isLoaded && lensEvents)}
        style={{ opacity: isLoaded ? 1 : 0, cursor: lensEvents && isLoaded ? "zoom-in" : undefined }}
      />
      {onRevealEnd && isLoaded && <canvas ref={lightRef} className={traceStyles.layerGlow} style={{ objectFit: "contain" }} aria-hidden="true" />}
    </div>
  );
}

const SplitViewCanvas = memo(function SplitViewCanvas({
  project,
  traceState,
  reduceTraceMotion,
  onResultRevealed,
  nodeErrors,
  onRecrop,
  failureActions,
  commandBar,
  flatExtractLabel = "Flat Extract",
  extractedSide,
}) {
  const isPatternWorkspace = project?.trace_type === "pattern";
  const isGarmentWorkspace = isGarmentProject(project);
  const isLogo = project?.trace_type === "logo";
  const artworkScanner = isGarmentWorkspace || isLogo;
  const firstStage = isPatternWorkspace ? "Pattern Retrace" : isLogo ? "Logo Trace" : flatExtractLabel;
  const retained = Boolean(project?.upscaled_image_url && project.upscaled_image_url === project.generated_image_url);
  const rasterStage = retained ? "Native size" : "HD Upscale";
  const stageLabels = [firstStage, rasterStage, "Vector SVG"];
  // Never count a previous run's files ahead of the current step, or a
  // native-size fallback as an upscale. The SVG is saved as the loader closes.
  const stageIndex = { step1: 0, step2: 1, step3: 2, idle: 3 }[traceState] ?? 0;
  const completed = [
    project?.generated_image_url,
    !retained && project?.upscaled_image_url,
    project?.svg_url,
  ].map((url, i) => artworkScanner && i < stageIndex && Boolean(url && url !== "REFUNDED"));
  const [activeTab, setActiveTab] = useState("generated");
  const [zoomLevel, setZoomLevel] = useState(1);
  const [canvasViewport, setCanvasViewport] = useState({ width: 0, height: 0 });
  const [sourceRatio, setSourceRatio] = useState(null);
  const [resultSize, setResultSize] = useState(null);
  const widthFactor = project?.trace_type === "mockup" && resultSize && resultSize.source === project.original_image_url
    && (project.generated_image_url || project.upscaled_image_url)
    ? garmentWidthFactor(sourceRatio, resultSize.ratio) : 1;
  const artworkAspectRatio = sourceRatio && sourceRatio * widthFactor;
  const leftScrollRef = useRef(null);
  const rightScrollRef = useRef(null);
  const leftZoomSpaceRef = useRef(null);
  const rightZoomSpaceRef = useRef(null);
  const leftArtworkRef = useRef(null);
  const rightArtworkRef = useRef(null);
  const sourceImage = useRef(null);
  const outputImage = useRef(null);
  const sourceLens = useRef(null);
  const outputLens = useRef(null);
  const zoomOutputRef = useRef(null);
  const canvasPairRef = useRef(null);
  const isSyncingLeft = useRef(false);
  const isSyncingRight = useRef(false);
  const isApplyingZoomScroll = useRef(false);
  const zoomScrollReleaseFrame = useRef(0);
  const containerRef = useRef(null);

  const currentZoom = useRef(zoomLevel);
  const canvasViewportRef = useRef(canvasViewport);
  canvasViewportRef.current = canvasViewport;
  const artworkAspectRatioRef = useRef(artworkAspectRatio);
  artworkAspectRatioRef.current = artworkAspectRatio;
  const pendingScrollRef = useRef(null);
  const targetZoomRef = useRef(zoomLevel);
  const wheelAnimationRef = useRef(0);
  const wheelAnchorRef = useRef(null);
  const panGestureRef = useRef(null);
  const panFrameRef = useRef(0);
  const panPointRef = useRef({ x: 0, y: 0 });
  const isApplyingPanScroll = useRef(false);
  const panScrollReleaseFrame = useRef(0);
  const previousActiveUrlRef = useRef(null);
  const decodedPreviewUrlRef = useRef(null);
  const [previewBackdropUrl, setPreviewBackdropUrl] = useState(null);
  const [failedPreviewUrl, setFailedPreviewUrl] = useState(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  const previousRastersRef = useRef(null);
  const [resultLightUrl, setResultLightUrl] = useState(null);
  const finishResultLight = useCallback(() => setResultLightUrl(null), []);
  const [completionRevealKey, setCompletionRevealKey] = useState("");
  const [previewTransitionPhase, setPreviewTransitionPhase] = useState("idle");
  const previewTransitionKeyRef = useRef("");
  const previewTransitionStartedRef = useRef(0);
  const previewTransitionTimerRef = useRef(0);
  const previewTransitionEndTimerRef = useRef(0);

  useLayoutEffect(() => {
    const pane = leftScrollRef.current;
    if (!pane) return undefined;

    const measure = () => {
      const next = { width: pane.clientWidth, height: pane.clientHeight };
      setCanvasViewport((current) => (
        current.width === next.width && current.height === next.height ? current : next
      ));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);

  // Wheel input updates a target only; the rendered zoom eases toward it. This
  // makes a coarse mouse wheel feel as fluid as a trackpad and prevents event
  // bursts from snapping the heavy SVG between discrete scales.
  useEffect(() => {
    let lastFrameTime = 0;

    const paintZoomLayout = (zoom) => {
      const viewport = canvasViewportRef.current;
      const aspectRatio = artworkAspectRatioRef.current;
      const hasFittedLayout = viewport.width > 0 && viewport.height > 0 && aspectRatio;
      const fitted = hasFittedLayout
        ? calculateFittedArtworkLayout({
            viewportWidth: viewport.width,
            viewportHeight: viewport.height,
            aspectRatio,
            zoom,
          })
        : null;
      const fallback = fitted ? null : calculateZoomLayerSize(zoom);
      const surfaceWidth = fitted ? `${fitted.surfaceWidth}px` : `${fallback.scrollPercent}%`;
      const surfaceHeight = fitted ? `${fitted.surfaceHeight}px` : `${fallback.scrollPercent}%`;
      const artworkWidth = fitted ? `${fitted.artworkWidth}px` : `${fallback.artworkPercent}%`;
      const artworkHeight = fitted ? `${fitted.artworkHeight}px` : `${fallback.artworkPercent}%`;
      const artworkPadding = fitted ? "0px" : "24px";

      for (const space of [leftZoomSpaceRef.current, rightZoomSpaceRef.current]) {
        if (!space) continue;
        space.style.width = surfaceWidth;
        space.style.height = surfaceHeight;
      }
      for (const artwork of [leftArtworkRef.current, rightArtworkRef.current]) {
        if (!artwork) continue;
        artwork.style.width = artworkWidth;
        artwork.style.height = artworkHeight;
        artwork.style.padding = artworkPadding;
      }

      if (zoomOutputRef.current) {
        const percentage = Math.round(zoom * 100);
        zoomOutputRef.current.textContent = `${percentage}%`;
        zoomOutputRef.current.setAttribute("aria-label", `Zoom ${percentage} percent`);
      }
      if (canvasPairRef.current && !panGestureRef.current) {
        canvasPairRef.current.style.cursor = zoom > 1 ? "grab" : "var(--dc-cursor-default, default)";
      }
    };

    const applyZoomScroll = (positions) => {
      const leftPane = leftScrollRef.current;
      const rightPane = rightScrollRef.current;
      if (!leftPane || !rightPane) return;

      isApplyingZoomScroll.current = true;
      leftPane.scrollLeft = positions.leftPane.left;
      leftPane.scrollTop = positions.leftPane.top;
      rightPane.scrollLeft = positions.rightPane.left;
      rightPane.scrollTop = positions.rightPane.top;

      if (zoomScrollReleaseFrame.current) cancelAnimationFrame(zoomScrollReleaseFrame.current);
      zoomScrollReleaseFrame.current = requestAnimationFrame(() => {
        isApplyingZoomScroll.current = false;
        isSyncingLeft.current = false;
        isSyncingRight.current = false;
        zoomScrollReleaseFrame.current = 0;
      });
    };

    const animateZoom = (now) => {
      const zoom = currentZoom.current;
      const target = targetZoomRef.current;
      const elapsed = lastFrameTime ? Math.min(now - lastFrameTime, 34) : 16;
      lastFrameTime = now;
      const blend = 1 - Math.exp(-elapsed / WHEEL_ZOOM_EASE_MS);
      const distance = target - zoom;
      const finished = Math.abs(distance) < 0.0015;
      const nextZoom = finished ? target : zoom + distance * blend;

      const leftPane = leftScrollRef.current;
      const rightPane = rightScrollRef.current;
      if (leftPane && rightPane && wheelAnchorRef.current && nextZoom !== zoom) {
        paintZoomLayout(nextZoom);
        applyZoomScroll(resolveZoomAnchor(wheelAnchorRef.current, leftPane, rightPane));
      }

      currentZoom.current = nextZoom;

      if (finished) {
        wheelAnimationRef.current = 0;
        wheelAnchorRef.current = null;
        lastFrameTime = 0;
        setZoomLevel(nextZoom);
      } else {
        wheelAnimationRef.current = requestAnimationFrame(animateZoom);
      }
    };

    const handleWheel = (e) => {
      if (!(e.target instanceof Element) || !e.target.closest(".workspace-canvas-surface")) return;
      if (panGestureRef.current) return;
      e.preventDefault();

      const node = containerRef.current;
      const deltaMultiplier = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? node?.clientHeight || 800 : 1;
      const delta = Math.max(-180, Math.min(180, e.deltaY * deltaMultiplier));
      targetZoomRef.current = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, targetZoomRef.current * Math.exp(-delta * WHEEL_ZOOM_SENSITIVITY)),
      );

      if (!wheelAnimationRef.current) {
        const leftPane = leftScrollRef.current;
        const rightPane = rightScrollRef.current;
        if (leftPane && rightPane) {
          wheelAnchorRef.current = createZoomAnchor(
            leftPane,
            rightPane,
            { x: e.clientX, y: e.clientY },
          );
        }
        lastFrameTime = 0;
        wheelAnimationRef.current = requestAnimationFrame(animateZoom);
      }
    };

    const node = containerRef.current;
    if (node) {
      node.addEventListener("wheel", handleWheel, { passive: false });
    }
    return () => {
      if (node) {
        node.removeEventListener("wheel", handleWheel);
      }
      if (wheelAnimationRef.current) cancelAnimationFrame(wheelAnimationRef.current);
      if (zoomScrollReleaseFrame.current) cancelAnimationFrame(zoomScrollReleaseFrame.current);
      if (panFrameRef.current) cancelAnimationFrame(panFrameRef.current);
      if (panScrollReleaseFrame.current) cancelAnimationFrame(panScrollReleaseFrame.current);
      wheelAnchorRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (pendingScrollRef.current && leftScrollRef.current && rightScrollRef.current) {
      const pending = pendingScrollRef.current;
      const positions = pending.anchor
        ? resolveZoomAnchor(pending.anchor, leftScrollRef.current, rightScrollRef.current)
        : pending;
      const { leftPane, rightPane } = positions;
      isApplyingZoomScroll.current = true;

      leftScrollRef.current.scrollLeft = leftPane.left;
      leftScrollRef.current.scrollTop = leftPane.top;
      rightScrollRef.current.scrollLeft = rightPane.left;
      rightScrollRef.current.scrollTop = rightPane.top;

      pendingScrollRef.current = null;
      if (zoomScrollReleaseFrame.current) cancelAnimationFrame(zoomScrollReleaseFrame.current);
      zoomScrollReleaseFrame.current = requestAnimationFrame(() => {
        isApplyingZoomScroll.current = false;
        isSyncingLeft.current = false;
        isSyncingRight.current = false;
        zoomScrollReleaseFrame.current = 0;
      });
    }
  }, [zoomLevel]);

  // Drag-to-pan uses pointer capture and one DOM update per display frame.
  // Scroll listeners are paused during the gesture so they cannot feed the
  // programmatic positions back into each other and create visible jitter.
  const [isGrabbing, setIsGrabbing] = useState(false);

  const paintPan = () => {
    panFrameRef.current = 0;
    const gesture = panGestureRef.current;
    if (!gesture) return;

    const source = gesture.source;
    const linked = source === leftScrollRef.current ? rightScrollRef.current : leftScrollRef.current;
    if (!source || !linked) return;

    const result = calculateSynchronizedPan({
      sourceStartLeft: gesture.startLeft,
      sourceStartTop: gesture.startTop,
      deltaX: panPointRef.current.x - gesture.startX,
      deltaY: panPointRef.current.y - gesture.startY,
      sourceMaxLeft: source.scrollWidth - source.clientWidth,
      sourceMaxTop: source.scrollHeight - source.clientHeight,
      linkedMaxLeft: linked.scrollWidth - linked.clientWidth,
      linkedMaxTop: linked.scrollHeight - linked.clientHeight,
    });

    isApplyingPanScroll.current = true;
    source.scrollLeft = result.source.left;
    source.scrollTop = result.source.top;
    linked.scrollLeft = result.linked.left;
    linked.scrollTop = result.linked.top;
  };

  const handlePointerDown = (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('button')) return;
    if (currentZoom.current <= 1) return;

    const source = e.target.closest(".workspace-canvas-surface");
    if (source !== leftScrollRef.current && source !== rightScrollRef.current) return;

    if (wheelAnimationRef.current) cancelAnimationFrame(wheelAnimationRef.current);
    wheelAnimationRef.current = 0;
    wheelAnchorRef.current = null;
    targetZoomRef.current = currentZoom.current;
    setZoomLevel(currentZoom.current);

    e.currentTarget.setPointerCapture(e.pointerId);
    panGestureRef.current = {
      pointerId: e.pointerId,
      source,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: source.scrollLeft,
      startTop: source.scrollTop,
    };
    panPointRef.current = { x: e.clientX, y: e.clientY };
    isApplyingPanScroll.current = true;
    setIsGrabbing(true);
  };

  const handlePointerMove = (e) => {
    const gesture = panGestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    e.preventDefault();
    panPointRef.current = { x: e.clientX, y: e.clientY };
    if (!panFrameRef.current) panFrameRef.current = requestAnimationFrame(paintPan);
  };

  const handlePointerUp = (e) => {
    const gesture = panGestureRef.current;
    if (!gesture || (e.pointerId != null && gesture.pointerId !== e.pointerId)) return;

    if (panFrameRef.current) {
      cancelAnimationFrame(panFrameRef.current);
      panFrameRef.current = 0;
      paintPan();
    }

    panGestureRef.current = null;
    if (e.currentTarget?.hasPointerCapture?.(gesture.pointerId)) {
      e.currentTarget.releasePointerCapture(gesture.pointerId);
    }

    if (panScrollReleaseFrame.current) cancelAnimationFrame(panScrollReleaseFrame.current);
    panScrollReleaseFrame.current = requestAnimationFrame(() => {
      isApplyingPanScroll.current = false;
      isSyncingLeft.current = false;
      isSyncingRight.current = false;
      panScrollReleaseFrame.current = 0;
    });
    setIsGrabbing(false);
  };

  const setZoomFromControl = (nextValue) => {
    const zoom = currentZoom.current;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextValue));
    if (nextZoom === zoom) return;

    if (wheelAnimationRef.current) cancelAnimationFrame(wheelAnimationRef.current);
    wheelAnimationRef.current = 0;
    targetZoomRef.current = nextZoom;

    const leftPane = leftScrollRef.current;
    const rightPane = rightScrollRef.current;
    if (leftPane && rightPane) {
      const rect = leftPane.getBoundingClientRect();
      const anchor = createZoomAnchor(
        leftPane,
        rightPane,
        { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      );
      pendingScrollRef.current = { anchor };
    }

    currentZoom.current = nextZoom;
    setZoomLevel(nextZoom);
  };

  const fitArtworkToCanvas = () => {
    if (wheelAnimationRef.current) cancelAnimationFrame(wheelAnimationRef.current);
    wheelAnimationRef.current = 0;
    wheelAnchorRef.current = null;
    targetZoomRef.current = 1;
    currentZoom.current = 1;
    pendingScrollRef.current = {
      leftPane: { left: 0, top: 0 },
      rightPane: { left: 0, top: 0 },
    };
    setZoomLevel(1);
    leftScrollRef.current?.scrollTo({ left: 0, top: 0 });
    rightScrollRef.current?.scrollTo({ left: 0, top: 0 });
  };

  // Derive proxy URLs
  const proxyOriginal = useMemo(() =>
    project?.original_image_url
      ? `/api/proxy?url=${encodeURIComponent(project.original_image_url)}`
      : null,
  [project?.original_image_url]);

  const proxyGenerated = useMemo(() =>
    project?.generated_image_url
      ? `/api/proxy?url=${encodeURIComponent(project.generated_image_url)}`
      : null,
  [project?.generated_image_url]);

  const proxyUpscaled = useMemo(() =>
    project?.upscaled_image_url
      ? `/api/proxy?url=${encodeURIComponent(project.upscaled_image_url)}`
      : null,
  [project?.upscaled_image_url]);

  const proxySvg = useMemo(() =>
    project?.svg_url
      ? `/api/proxy?url=${encodeURIComponent(project.svg_url)}`
      : null,
  [project?.svg_url]);

  // Sync scroll positions proportionally
  const handleLeftScroll = (e) => {
    if (isApplyingZoomScroll.current || isApplyingPanScroll.current) return;
    if (isSyncingLeft.current) {
      isSyncingLeft.current = false;
      return;
    }
    if (rightScrollRef.current) {
      isSyncingRight.current = true;
      const l = e.target;
      const r = rightScrollRef.current;
      const maxLX = l.scrollWidth - l.clientWidth;
      const maxRX = r.scrollWidth - r.clientWidth;
      if (maxLX > 0 && maxRX > 0) r.scrollLeft = (l.scrollLeft / maxLX) * maxRX;
      
      const maxLY = l.scrollHeight - l.clientHeight;
      const maxRY = r.scrollHeight - r.clientHeight;
      if (maxLY > 0 && maxRY > 0) r.scrollTop = (l.scrollTop / maxLY) * maxRY;
    }
  };

  const handleRightScroll = (e) => {
    if (isApplyingZoomScroll.current || isApplyingPanScroll.current) return;
    if (isSyncingRight.current) {
      isSyncingRight.current = false;
      return;
    }
    if (leftScrollRef.current) {
      isSyncingLeft.current = true;
      const r = e.target;
      const l = leftScrollRef.current;
      const maxLX = l.scrollWidth - l.clientWidth;
      const maxRX = r.scrollWidth - r.clientWidth;
      if (maxLX > 0 && maxRX > 0) l.scrollLeft = (r.scrollLeft / maxRX) * maxLX;
      
      const maxLY = l.scrollHeight - l.clientHeight;
      const maxRY = r.scrollHeight - r.clientHeight;
      if (maxLY > 0 && maxRY > 0) l.scrollTop = (r.scrollTop / maxRY) * maxLY;
    }
  };

  // Determine active URL
  let activeUrl = null;
  if (activeTab === "generated") activeUrl = proxyGenerated;
  else if (activeTab === "upscaled") activeUrl = proxyUpscaled;
  else if (activeTab === "svg") activeUrl = proxySvg;

  const finishedRaster = completed[1] ? proxyUpscaled : completed[0] ? proxyGenerated : null;

  const hideLenses = useCallback(() => {
    if (sourceLens.current) sourceLens.current.hidden = true;
    if (outputLens.current) outputLens.current.hidden = true;
  }, []);
  useLayoutEffect(hideLenses, [hideLenses, activeUrl, canvasViewport, zoomLevel]);

  function inspectDetail(event) {
    if (event.pointerType !== "mouse" || event.buttons || wheelAnimationRef.current) return hideLenses();
    const original = fittedImage(sourceImage.current);
    const output = fittedImage(outputImage.current);
    if (!original || !output || !sourceLens.current || !outputLens.current) return hideLenses();
    const frame = event.currentTarget === original.image ? original : output;
    const u = (event.clientX - frame.left) / frame.width;
    const v = (event.clientY - frame.top) / frame.height;
    if (u < 0 || u > 1 || v < 0 || v > 1) return hideLenses();
    const sourceU = frame === original ? u : 0.5 + (u - 0.5) * widthFactor;
    const outputU = frame === output ? u : 0.5 + (u - 0.5) / widthFactor;
    if (sourceU >= 0 && sourceU <= 1) drawLens(sourceLens.current, original, sourceU, v);
    else sourceLens.current.hidden = true;
    drawLens(outputLens.current, output, outputU, v);
  }
  const lensEvents = isGarmentWorkspace && traceState === "idle" && activeUrl && activeTab !== "svg"
    && !completionRevealKey && !resultLightUrl && !failedPreviewUrl
    ? { onPointerMove: inspectDetail, onPointerDown: hideLenses, onWheel: hideLenses, onPointerLeave: hideLenses }
    : undefined;

  // Show a new logo's HD reveal before Compare, but open saved logos on the vector.
  useLayoutEffect(() => {
    if (traceState === "step1") setActiveTab("generated");
    else if (traceState === "step2") setActiveTab("upscaled");
    else if (traceState === "step3") setActiveTab("svg");
    else if (traceState === "idle") {
      if (isLogo && previousRastersRef.current && finishedRaster) setActiveTab(finishedRaster === proxyUpscaled ? "upscaled" : "generated");
      else if (isGarmentWorkspace && project?.upscaled_image_url) setActiveTab("upscaled");
      else if (project?.svg_url) setActiveTab("svg");
      else if (project?.upscaled_image_url) setActiveTab("upscaled");
      else if (project?.generated_image_url) setActiveTab("generated");
    }
  }, [traceState, isGarmentWorkspace, isLogo, finishedRaster, proxyUpscaled, project?.svg_url, project?.upscaled_image_url, project?.generated_image_url]);

  useLayoutEffect(() => {
    if (traceState !== "idle") {
      previousRastersRef.current ??= [proxyGenerated, proxyUpscaled];
      setResultLightUrl(null);
      return;
    }
    if (!activeUrl) return;

    // A saved raster can be ready even when SVG needs a retry. Only light
    // the new image, never a previous result after an SVG-only retry.
    const before = previousRastersRef.current;
    previousRastersRef.current = null;
    if (before && finishedRaster && !reduceTraceMotion && !before.includes(finishedRaster)) {
      setResultLightUrl(finishedRaster);
    }

    const previousUrl = previousActiveUrlRef.current;
    previousActiveUrlRef.current = activeUrl;
    if (previousUrl !== activeUrl) setFailedPreviewUrl(null);

    const shouldReveal = before !== null || (previousUrl && previousUrl !== activeUrl);

    if (!shouldReveal) return;

    const transitionKey = `${activeTab}:${activeUrl}`;
    setPreviewBackdropUrl(artworkScanner ? decodedPreviewUrlRef.current || proxyOriginal : null);
    clearTimeout(previewTransitionTimerRef.current);
    clearTimeout(previewTransitionEndTimerRef.current);
    previewTransitionKeyRef.current = transitionKey;
    previewTransitionStartedRef.current = performance.now();
    setCompletionRevealKey(transitionKey);
    setPreviewTransitionPhase("loading");
  }, [activeUrl, activeTab, finishedRaster, artworkScanner, proxyGenerated, proxyOriginal, proxyUpscaled, reduceTraceMotion, traceState]);

  useEffect(() => () => {
    clearTimeout(previewTransitionTimerRef.current);
    clearTimeout(previewTransitionEndTimerRef.current);
  }, []);

  // A layout effect starts the transition before the phase state commits.
  // Wait for both the decoded preview and the final frame of the actual glow.
  useEffect(() => {
    if (!onResultRevealed || traceState !== "idle") return;
    if (isLogo && (!finishedRaster || failedPreviewUrl === finishedRaster)) {
      setActiveTab("svg");
      onResultRevealed();
      return;
    }
    if (!finishedRaster || activeUrl !== finishedRaster) return;
    if (previewTransitionKeyRef.current || previewTransitionPhase !== "idle") return;
    if (failedPreviewUrl || decodedPreviewUrlRef.current !== activeUrl || (resultLightUrl && !reduceTraceMotion)) return;
    onResultRevealed();
    if (isLogo) setActiveTab("svg");
  }, [activeUrl, failedPreviewUrl, finishedRaster, isLogo, onResultRevealed, previewTransitionPhase, reduceTraceMotion, resultLightUrl, traceState]);

  const handlePreviewReady = useCallback(() => {
    const transitionKey = previewTransitionKeyRef.current;
    if (previousActiveUrlRef.current !== activeUrl) return;
    const image = outputImage.current;
    if (image?.naturalHeight && project?.trace_type === "mockup") {
      setResultSize({ source: project.original_image_url, ratio: image.naturalWidth / image.naturalHeight });
    }
    decodedPreviewUrlRef.current = activeUrl;
    setFailedPreviewUrl(null);
    if (!transitionKey) return;

    clearTimeout(previewTransitionTimerRef.current);
    clearTimeout(previewTransitionEndTimerRef.current);
    const elapsed = performance.now() - previewTransitionStartedRef.current;
    const remaining = Math.max(0, PREVIEW_TRANSITION_MIN_MS - elapsed);

    previewTransitionTimerRef.current = window.setTimeout(() => {
      if (previewTransitionKeyRef.current !== transitionKey) return;
      setPreviewTransitionPhase("revealing");
      previewTransitionEndTimerRef.current = window.setTimeout(() => {
        if (previewTransitionKeyRef.current !== transitionKey) return;
        previewTransitionKeyRef.current = "";
        setCompletionRevealKey("");
        setPreviewTransitionPhase("idle");
        setPreviewBackdropUrl(null);
      }, PREVIEW_REVEAL_MS);
    }, remaining);
  }, [activeUrl, project?.trace_type, project?.original_image_url]);

  const handlePreviewError = useCallback(() => {
    if (previousActiveUrlRef.current !== activeUrl) return;
    clearTimeout(previewTransitionTimerRef.current);
    clearTimeout(previewTransitionEndTimerRef.current);
    previewTransitionKeyRef.current = "";
    setCompletionRevealKey("");
    setPreviewTransitionPhase("idle");
    setPreviewBackdropUrl(null);
    setFailedPreviewUrl(activeUrl);
  }, [activeUrl]);

  // Right-side label
  const rightLabel = activeTab === "generated"
    ? firstStage.toUpperCase()
    : activeTab === "upscaled" ? "HD UPSCALE" : "VECTOR PREVIEW";

  const renderStatus = () => {
    if (traceState !== "idle") {
      const stepMeta = traceState === "step1"
        ? isPatternWorkspace
          ? { label: "Pattern Retrace", detail: "Rebuilding the cropped flat artwork at maximum fidelity" }
          : { label: firstStage, detail: isLogo ? "Isolating the logo and preserving its lettering" : "Separating the artwork from the source" }
        : traceState === "step2"
          ? { label: "HD Upscale", detail: "Preparing artwork for vectorization" }
          : { label: "Vector SVG", detail: "Building clean, production-ready paths" };
      const completedSteps = [];
      if (stageIndex === 0 && extractedSide) completedSteps.push(extractedSide === "front" ? "Front" : "Back");
      if (completed[0]) completedSteps.push(isLogo ? "Logo traced" : "Extracted");
      if (completed[1]) completedSteps.push("Upscaled");
      return (
        <WorkspaceProcessingLoader
          key={artworkScanner ? proxyOriginal : traceState}
          previewUrl={proxyOriginal}
          label={stepMeta.label}
          detail={stepMeta.detail}
          stageIndex={stageIndex}
          completedSteps={completedSteps}
          stageLabels={stageLabels}
          scannerSize={artworkScanner ? scannerSize : undefined}
          reducedMotion={reduceTraceMotion}
        />
      );
    }
    const failure = nodeErrors?.step3 || nodeErrors?.step2 || nodeErrors?.step1 || nodeErrors?.step4;
    if (onRecrop && failure === nodeErrors?.step1) {
      const paused = failure.code === GARMENT_MODERATION_PAUSED;
      const settlement = paused ? "Retries with this crop are paused. No Claws were charged for this retry."
        : failure.refunded ? (failure.refundedClaws > 1 ? `${failure.refundedClaws} Claws refunded.` : "1 Claw refunded.") : failure.refundPending ? "Claw refund pending." : null;
      return (
        <div className="garment-crop-recovery" role="alert">
          <AlertCircle size={26} aria-hidden="true" />
          <strong>Review your crop</strong>
          <p>The AI provider’s content check stopped this generation. Select one garment panel or choose another image in the crop tool.</p>
          {settlement && <p>{settlement}</p>}
          <button type="button" onClick={onRecrop}>Crop again</button>
          {failure.reference && <small>Support reference: {failure.reference}</small>}
        </div>
      );
    }
    if (failure) {
      return (
        <div role="alert" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#db7777', padding: 24, textAlign: 'center', lineHeight: 1.5 }}>
          <AlertCircle size={32} style={{ marginBottom: '15px' }} />
          <strong>We couldn't finish this step</strong>
          <span style={{ color: '#b8b8b8', fontSize: 12, maxWidth: 420, marginTop: 8 }}>{failure.message ?? failure}</span>
          <span style={{ color: '#929292', fontSize: 11, marginTop: 12 }}>
            {project?.generated_image_url && project.generated_image_url !== 'REFUNDED'
              ? 'Your saved artwork is still available.'
              : 'Your source image is still available.'}
            {!failureActions && ' Nothing will run again until you choose to continue.'}
          </span>
          {failureActions}
        </div>
      );
    }
    // Empty state for a stage that has not been generated yet.
    //
    // The previous version of this block styled "Run Auto-Trace" with the same
    // gold gradient as the real button but gave it no onClick — a false
    // affordance that produced dead and rage clicks at the highest-intent
    // moment in the workflow. Two rules keep that from coming back:
    //
    //   1. pointerEvents: none — clicks pass straight through, so this can
    //      never capture one no matter how it is restyled later.
    //   2. No #FFD700 anywhere. Gold is reserved for real controls in this UI,
    //      so muted greys read as information rather than as something to press.
    //
    // Entirely static: no state, no effects, no network, no images. Renders
    // from values already in memory, so it costs nothing on the backend.
    if (!activeUrl) {
      return (
        <div
          style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            height: '100%', gap: '14px', padding: '24px', textAlign: 'center',
            pointerEvents: 'none', userSelect: 'none',
          }}
        >
          <Sparkles size={30} color="#3a3a3a" weight="duotone" />
          <div>
            <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: 600, color: '#5a5a5a', letterSpacing: '0.3px' }}>
              Your {rightLabel.toLowerCase()} will appear here
            </p>
            <p style={{ margin: 0, fontSize: '11px', color: '#444', lineHeight: 1.5 }}>
              Choose your options in the panel on the right, then start the trace.
            </p>
          </div>
        </div>
      );
    }
    return null;
  };

  // Tab config
  const tabs = [
    { id: "generated", label: firstStage, hasContent: !!project?.generated_image_url },
    { id: "upscaled",  label: rasterStage, hasContent: !!project?.upscaled_image_url },
    { id: "svg",       label: "Vector SVG",    hasContent: !!project?.svg_url },
  ];
  const zoomLayerSize = calculateZoomLayerSize(zoomLevel);
  const fittedArtworkLayout = canvasViewport.width > 0 && canvasViewport.height > 0 && artworkAspectRatio
    ? calculateFittedArtworkLayout({
        viewportWidth: canvasViewport.width,
        viewportHeight: canvasViewport.height,
        aspectRatio: artworkAspectRatio,
        zoom: zoomLevel,
      })
    : null;
  const surfaceWidth = fittedArtworkLayout ? `${fittedArtworkLayout.surfaceWidth}px` : `${zoomLayerSize.scrollPercent}%`;
  const surfaceHeight = fittedArtworkLayout ? `${fittedArtworkLayout.surfaceHeight}px` : `${zoomLayerSize.scrollPercent}%`;
  const artworkWidth = fittedArtworkLayout ? `${fittedArtworkLayout.artworkWidth}px` : `${zoomLayerSize.artworkPercent}%`;
  const artworkHeight = fittedArtworkLayout ? `${fittedArtworkLayout.artworkHeight}px` : `${zoomLayerSize.artworkPercent}%`;
  const artworkPadding = fittedArtworkLayout ? 0 : "24px";
  const scannerSize = fittedArtworkLayout
    ? { width: fittedArtworkLayout.artworkWidth / zoomLevel, height: fittedArtworkLayout.artworkHeight / zoomLevel }
    : { width: "calc(100% - 48px)", height: "calc(100% - 48px)" };

  return (
    <div ref={containerRef} className="garment-split-view workspace-refined-chrome" style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%", backgroundColor: "#1a1a1a", position: "relative" }}>

      {/* ── Stage toolbar ── */}
      <div className="garment-stage-toolbar" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", background: "#161616", borderBottom: "1px solid #222", height: "38px", flexShrink: 0 }}>
        <div className="garment-stage-tools" style={{ minWidth: 0, display: "flex", alignItems: "center", padding: "0 12px", gap: "10px", borderRight: "1px solid #222", overflow: "hidden" }}>
          {commandBar || (
            <span style={{ color: "#555", fontSize: "10px", fontWeight: "600", textTransform: "uppercase", letterSpacing: "1px", marginRight: "auto" }}>ORIGINAL UPLOAD</span>
          )}
          <div style={{ marginLeft: "auto", flexShrink: 0 }}>
            <WorkspaceZoomControls
              zoom={zoomLevel}
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              onZoomOut={() => setZoomFromControl(currentZoom.current - 0.25)}
              onZoomIn={() => setZoomFromControl(currentZoom.current + 0.25)}
              onFit={fitArtworkToCanvas}
              outputRef={zoomOutputRef}
            />
          </div>
        </div>

        <div className="garment-stage-tabs" style={{ minWidth: 0, display: "flex", alignItems: "stretch" }}>
          <div style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", height: "100%" }}>
          {tabs.map((tab, i) => (
            <button
              key={tab.id}
              className={`garment-stage-tab${activeTab === tab.id ? " is-active" : ""}${tab.hasContent ? " has-content" : ""}`}
              onClick={() => {
                if (tab.id !== activeTab) finishResultLight();
                setActiveTab(tab.id);
              }}
              type="button"
              aria-pressed={activeTab === tab.id}
              aria-label={`${i + 1}. ${tab.label.toUpperCase()}`}
              aria-description={completed[i] ? "Complete" : undefined}
            >
              <span className="workspace-step-number" aria-hidden="true" data-complete={completed[i] || undefined}>
                {completed[i] ? <CheckCircleIcon size={18} weight="duotone" /> : i + 1}
              </span>
              <span>{tab.label}</span>
            </button>
          ))}
          </div>
        </div>
      </div>

      {/* ── Main canvas area ── */}
      <div ref={canvasPairRef} className={`garment-canvas-pair${artworkScanner ? " garment-canvas-grid" : ""}`}
        style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", flex: 1, minWidth: 0, overflow: "hidden", cursor: isGrabbing ? "grabbing" : (zoomLevel > 1 ? "grab" : "var(--dc-cursor-default, default)"), userSelect: "none", touchAction: "none" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handlePointerUp}
      >
        {/* LEFT PANEL: Original Image */}
        <div className="garment-canvas-pane is-original" style={{ position: "relative", minWidth: 0, overflow: "hidden", display: "flex", flexDirection: "column", borderRight: "1px solid #2a2a2a" }}>
          {lensEvents && <DetailLens lensRef={sourceLens} />}
          <div className="garment-canvas-label" style={{ position: "absolute", top: "14px", left: "14px", zIndex: 5, fontSize: "10px", fontWeight: "700", color: "#444", letterSpacing: "1.5px", textTransform: "uppercase", pointerEvents: "none" }}>ORIGINAL</div>
          <div ref={leftScrollRef} onScroll={handleLeftScroll} className="no-scrollbar workspace-canvas-surface" style={{ width: "100%", minWidth: 0, flex: 1, overflow: "auto", backgroundColor: "#1a1a1a", position: "relative" }}>
            {proxyOriginal ? (
              <div ref={leftZoomSpaceRef} className="workspace-canvas-zoom-space" style={{ position: "relative", width: surfaceWidth, height: surfaceHeight, minWidth: "100%", minHeight: "100%" }}>
                <div ref={leftArtworkRef} className="workspace-canvas-artwork" style={{ position: "absolute", top: "50%", left: "50%", width: artworkWidth, height: artworkHeight, transform: "translate3d(-50%, -50%, 0)", padding: artworkPadding, boxSizing: "border-box", display: "flex", justifyContent: "center", alignItems: "center" }}>
                  <img
                    ref={sourceImage}
                    {...lensEvents}
                    className="workspace-original-artwork"
                    src={proxyOriginal}
                    draggable={false}
                    alt="Original"
                    onLoad={(event) => {
                      const image = event.currentTarget;
                      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                        const nextRatio = image.naturalWidth / image.naturalHeight;
                        setSourceRatio(nextRatio);
                      }
                    }}
                    style={{ width: "100%", height: "100%", minWidth: 0, minHeight: 0, objectFit: "contain", cursor: lensEvents ? "zoom-in" : undefined }}
                  />
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "#444", fontSize: "12px" }}>Original image not found</div>
            )}
          </div>
        </div>

        {/* RIGHT PANEL: Outputs */}
        <div className="garment-canvas-pane is-output" style={{ position: "relative", minWidth: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          {lensEvents && <DetailLens lensRef={outputLens} />}
          <div className="garment-canvas-label" style={{ position: "absolute", top: "14px", left: "14px", zIndex: 5, fontSize: "10px", fontWeight: "700", color: activeTab === "svg" ? "rgba(255,215,0,0.35)" : "#444", letterSpacing: "1.5px", textTransform: "uppercase", pointerEvents: "none" }}>{rightLabel}</div>
          <div ref={rightScrollRef} onScroll={handleRightScroll} className="no-scrollbar workspace-canvas-surface" style={{ width: "100%", minWidth: 0, flex: 1, overflow: "auto", backgroundColor: "#1c1c1c", position: "relative" }}>
            {activeUrl && traceState === "idle" ? (
              <div
                ref={rightZoomSpaceRef}
                className={`workspace-canvas-zoom-space${completionRevealKey ? " output-completion-reveal" : ""}`}
                style={{ position: "relative", width: surfaceWidth, height: surfaceHeight, minWidth: "100%", minHeight: "100%" }}
              >
                {completionRevealKey && previewBackdropUrl && (
                  <img className={`workspace-preview-backdrop${previewTransitionPhase === "revealing" ? " is-revealing" : ""}`}
                    src={previewBackdropUrl} alt="" aria-hidden="true" draggable={false}
                    style={{ width: artworkWidth, height: artworkHeight, padding: artworkPadding }} />
                )}
                <div ref={rightArtworkRef} className={`workspace-canvas-artwork${completionRevealKey && previewTransitionPhase === "loading" ? " is-preview-preparing" : ""}`} style={{ position: "absolute", top: "50%", left: "50%", width: artworkWidth, height: artworkHeight, transform: "translate3d(-50%, -50%, 0)", padding: artworkPadding, boxSizing: "border-box", display: "flex", justifyContent: "center", alignItems: "center" }}>
                  {activeTab === "svg" && failedPreviewUrl === activeUrl ? (
                    <div className="workspace-vector-preview-error" role="alert">
                      <span>Could not load the vector preview.</span>
                      <button type="button" className="studio-ghost-btn" onClick={() => {
                        setFailedPreviewUrl(null);
                        setPreviewRetry(value => value + 1);
                      }}>Retry preview</button>
                    </div>
                  ) : activeTab === "svg" ? (
                    <SafeInlineSVG
                      key={`${activeUrl}:${previewRetry}`}
                      url={activeUrl}
                      style={{ width: "100%", height: "100%", minWidth: 0, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center" }}
                      loadingFallback={completionRevealKey ? null : <WorkspaceOutputLoader label="Loading vector preview" />}
                      onReady={handlePreviewReady}
                      onError={handlePreviewError}
                    />
                  ) : (
                    <OutputRaster
                      key={activeUrl}
                      showLoader={!completionRevealKey}
                      onRevealEnd={!reduceTraceMotion && resultLightUrl === activeUrl && previewTransitionPhase !== "loading" ? finishResultLight : undefined}
                      imageRef={outputImage}
                      lensEvents={lensEvents}
                      proxyUrl={activeUrl}
                      directUrl={activeTab === "generated" ? project?.generated_image_url : project?.upscaled_image_url}
                      onReady={handlePreviewReady}
                      onError={handlePreviewError}
                    />
                  )}
                </div>
                {completionRevealKey && (
                  <div className={`workspace-output-transition${previewBackdropUrl ? " has-preview-backdrop" : ""}${previewTransitionPhase === "revealing" ? " is-revealing" : ""}`}
                    role="status" aria-label="Preparing preview">
                    <WorkspaceLoadingIndicator label="Preparing preview" logoSize={72} />
                  </div>
                )}
              </div>
            ) : (
              renderStatus()
            )}
          </div>
        </div>
      </div>

      <style dangerouslySetInnerHTML={{__html: `
        @keyframes spin { 100% { transform: rotate(360deg); } }
      `}} />
    </div>
  );
});

export default SplitViewCanvas;
