"use client";

import { memo, useState, useRef, useCallback, useEffect, useLayoutEffect } from "react";
import {
  ArrowRightIcon as ArrowRight, CheckCircleIcon as CheckCircle2, CrosshairIcon as Crosshair,
  HandIcon as Hand, CropIcon, ImageIcon, QuestionIcon, CircleNotchIcon as Loader2,
  CornersOutIcon as Maximize, MinusIcon as Minus, PlusIcon as Plus,
  ArrowCounterClockwiseIcon as RotateCcw, XIcon as X, XCircleIcon as XCircle,
} from "@/components/icons";
import { flushSync } from "react-dom";
import { cropBox, savedCrop } from "@/lib/garmentAccuracy";
import { convertToPixelCrop } from "react-image-crop";
import CropSelectionCanvas from "./CropSelectionCanvas";
import LogoCropGuide from "./LogoCropGuide";
import CropGuideIntro from "./CropGuideIntro";
import logoGuideStyles from "./LogoCropGuide.module.css";
import viewportStyles from "./CropViewport.module.css";
import "react-image-crop/dist/ReactCrop.css";
import { formatUploadLimit, resolveImageUploadLimit, validateImageUploadRequest } from "@/lib/uploadLimits";
import { safeJson } from "@/lib/safeJson";
import { isCompleteDesignProject, isGarmentProject } from "@/lib/artworkEdits";
import { canCompareArtwork } from "./garmentResults";
import useDialogFocus from "@/hooks/useDialogFocus";

// Opens at 90%, not 50%. The crop modal opens automatically right after upload,
// and at 50% the artwork was small enough that users had to zoom in before they
// could frame anything — an extra step on every single project.
const DEFAULT_CROP_ZOOM = 0.9;
const MIN_CROP_ZOOM = 0.1;
const MAX_CROP_ZOOM = 4;
const CROP_ZOOM_FACTOR = 1.2;
const CROP_STAGE_PADDING = 24;
// Paired uploads have a separate server limit. Single garments are cropped
// before the user chooses 1K/2K/4K, so retain enough detail for any tier.
const GARMENT_CROP_EDGE = 4096;
const DEFAULT_CROP_EDGE = 1536;

function measureCrop(crop, image, maxEdge) {
  if (!image || !crop?.width || !crop.height) return null;
  const source = convertToPixelCrop(crop, image.width, image.height);
  const longEdge = Math.max(source.width, source.height);
  const scale = Math.min(1, maxEdge / longEdge);
  return {
    source,
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
    reduced: scale < 1,
  };
}

async function encodeCrop(canvas, garment, limit) {
  const encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
  try {
    if (!garment) return await encode("image/jpeg", 0.90);
    // Prefer lossless edges. For photos, preserve alpha with WebP rather than
    // flattening transparent regions or silently reducing the dimensions.
    const png = await encode("image/png");
    if (png && png.size <= limit) return png;
    for (const quality of [0.96, 0.88]) {
      const webp = await encode("image/webp", quality);
      if (webp && webp.size <= limit) return webp;
    }
    return null;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// A session-only reference, scoped to the exact saved crop. Never save pixels
// or reuse the previous upload after a replacement or another tab's edit.
function rememberSource(id, crop, source, rect) {
  try {
    const key = "garment:source:" + id;
    if (source) sessionStorage.setItem(key, JSON.stringify({ crop, source, rect }));
    else sessionStorage.removeItem(key);
  } catch { /* Storage is optional. The saved crop is still usable. */ }
}


async function uploadCropThroughServer({ token, blob, fileName }) {
  const formData = new FormData();
  formData.append("file", blob, fileName);
  formData.append("purpose", "standard");

  const response = await fetch("/api/upload-direct", {
    method: "POST",
    headers: { "Authorization": `Bearer ${token}` },
    body: formData,
  });
  const data = await safeJson(response, "Fallback crop upload failed");

  if (!response.ok || !data.publicUrl) {
    throw new Error(data.error || "Fallback crop upload failed");
  }

  return data.publicUrl;
}

async function uploadCropToStorage({ token, blob }) {
  const fileName = `crop_${Date.now()}.${blob.type === "image/jpeg" ? "jpg" : blob.type.slice(6)}`;
  const urlRes = await fetch("/api/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
    body: JSON.stringify({
      fileName,
      contentType: blob.type,
      fileSize: blob.size,
      purpose: "standard",
    }),
  });
  const urlData = await safeJson(urlRes, "Failed to get upload URL");
  if (!urlRes.ok || !urlData.uploadUrl) throw new Error(urlData.error || "Failed to get upload URL");

  try {
    const putRes = await fetch(urlData.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": blob.type },
      body: blob,
    });
    if (!putRes.ok) throw new Error("Failed to upload crop to storage");
    return urlData.publicUrl;
  } catch (error) {
    console.warn("Direct crop upload failed, retrying through server:", error);
    return uploadCropThroughServer({ token, blob, fileName });
  }
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// Pan is relative to the center of the canvas. Keep a grabbable part
// of the artwork visible, including when one dimension is very small.
function panLimit(imageLength, viewportLength) {
  const visible = Math.min(48, imageLength / 2, viewportLength / 2);
  return (imageLength + viewportLength) / 2 - visible;
}

function setSurfacePan(surface, frame, image, x, y) {
  const limitX = panLimit(image.width, frame.width);
  const limitY = panLimit(image.height, frame.height);
  const offsetX = clamp(x, -limitX, limitX);
  const offsetY = clamp(y, -limitY, limitY);
  surface.style.translate = `${offsetX}px ${offsetY}px`;
  return { offsetX, offsetY };
}

function CropGuidePhoto({ title, tips, videoSrc, imageAlt }) {
  return (
    <figure className={viewportStyles.example}>
      <video autoPlay loop muted playsInline preload="metadata" aria-label={imageAlt} src={videoSrc} />
      <figcaption>
        <strong>{title}</strong>
        <p>{tips}</p>
      </figcaption>
    </figure>
  );
}

/**
 * CropModal — Isolated crop modal with its own state.
 * Only mounted when `show` is true — no cost when hidden.
 */
const CropModal = memo(function CropModal({
  show,
  project,
  supabase,
  onClose,
  onCropApplied,
  onVersionCreated,
  onLoginRequired,
  cropRecovery = false,
  localSource,
  garmentSide,
  onLocalCrop,
}) {
  const [cropResetVersion, setCropResetVersion] = useState(0);
  const [completedCrop, setCompletedCrop] = useState(null);
  const versionDialog = useRef(null);
  const versionRequest = useRef(null);
  const protectResults = !localSource && isGarmentProject(project) && canCompareArtwork(project);
  const [cropError, setCropError] = useState("");
  const filePicker = useRef(null);
  const [replacementUrl, setReplacementUrl] = useState(null);
  const garment = !localSource && !garmentSide && isGarmentProject(project);
  const maxEdge = garment ? GARMENT_CROP_EDGE : DEFAULT_CROP_EDGE;
  const [original, setOriginal] = useState(null);
  const [useOriginal, setUseOriginal] = useState(false);
  const cropSource = useOriginal && original || project?.original_image_url;
  useLayoutEffect(() => {
    setUseOriginal(false);
    setOriginal(null);
    if (!show || !garment) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem("garment:source:" + project.id));
      if (saved?.crop === project.original_image_url && typeof saved?.source === "string") setOriginal(saved.source);
    } catch { /* Fall back to the current crop. */ }
  }, [show, garment, project?.id, project?.original_image_url]);
  const [checkingImage, setCheckingImage] = useState(false);
  const [saving, setIsSaving] = useState(false);
  const [cropConfirmation, setCropConfirmation] = useState(null);
  const [showCropCheck, setShowCropCheck] = useState(false);
  const isSaving = saving || Boolean(cropConfirmation);
  useEffect(() => {
    if (!cropConfirmation) return;
    const check = window.setTimeout(() => setShowCropCheck(true), 240);
    return () => window.clearTimeout(check);
  }, [cropConfirmation]);
  useEffect(() => {
    if (!cropConfirmation || !showCropCheck) return;
    const close = window.setTimeout(() => {
      onLocalCrop(cropConfirmation);
      onClose();
    }, 1150);
    return () => window.clearTimeout(close);
  }, [cropConfirmation, showCropCheck, onLocalCrop, onClose]);
  const localDialogRef = useRef(null);
  const [cropZoom, setCropZoom] = useState(DEFAULT_CROP_ZOOM);
  const [imageSize, setImageSize] = useState(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [showCropGuideIntro, setShowCropGuideIntro] = useState(true);
  const usesDialogFocus = Boolean(localSource || cropRecovery);
  useDialogFocus(show && usesDialogFocus && !showCropGuideIntro, localDialogRef, () => {
    if (!isSaving) onClose();
  });
  const [cropTool, setCropTool] = useState("crop");
  const [guideOpen, setGuideOpen] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const imgRef = useRef(null);
  const stageRef = useRef(null);
  const surfaceRef = useRef(null);
  const zoomRef = useRef(DEFAULT_CROP_ZOOM);
  const zoomTarget = useRef(DEFAULT_CROP_ZOOM);
  const zoomMotion = useRef(null);
  const animationFrame = useRef(null);
  const selectionDragging = useRef(false);
  const pendingAnchor = useRef(null);
  const panGesture = useRef(null);

  const stopZoom = useCallback(() => {
    if (animationFrame.current !== null) cancelAnimationFrame(animationFrame.current);
    animationFrame.current = null;
    zoomMotion.current = null;
    zoomTarget.current = zoomRef.current;
    pendingAnchor.current = null;
    stageRef.current?.removeAttribute("data-zooming");
  }, []);
  useEffect(() => () => stopZoom(), [stopZoom]);

  // A replacement is local to this recovery dialog until Save crop succeeds.
  useLayoutEffect(() => {
    setReplacementUrl(null);
    setCheckingImage(false);
  }, [show, project?.id]);
  useEffect(() => () => {
    if (replacementUrl) URL.revokeObjectURL(replacementUrl);
  }, [replacementUrl]);

  const chooseReplacement = async event => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    const validation = validateImageUploadRequest({ contentType: file.type, fileSize: file.size, purpose: "standard" });
    if (!validation.ok) {
      setCropError(validation.error);
      return;
    }
    // Check the file before discarding the user's current selection.
    const url = URL.createObjectURL(file);
    setCheckingImage(true);
    try {
      const preview = new Image();
      preview.src = url;
      await preview.decode();
      if (filePicker.current === input) setReplacementUrl(url);
      else URL.revokeObjectURL(url);
    } catch {
      URL.revokeObjectURL(url);
      if (filePicker.current === input) setCropError("Could not read this image. Choose a valid PNG, JPG or WebP file.");
    } finally {
      if (filePicker.current === input) setCheckingImage(false);
    }
  };

  useLayoutEffect(() => {
    if (show) {
      stopZoom();
      selectionDragging.current = false;
      setCropZoom(DEFAULT_CROP_ZOOM);
      zoomRef.current = DEFAULT_CROP_ZOOM;
      zoomTarget.current = DEFAULT_CROP_ZOOM;
      pendingAnchor.current = null;
      panGesture.current = null;
      setCropTool("crop");
      setGuideOpen(false);
      setSpaceHeld(false);
      setCropResetVersion(version => version + 1);
      setCompletedCrop(null);
      versionRequest.current = null;
      setCropError("");
      setImageSize(null);
      if (!original) setShowCropGuideIntro(!cropRecovery);
    }
  }, [show, cropRecovery, replacementUrl, localSource, cropSource, original, stopZoom]);

  const handleResetSelection = useCallback(() => {
    setCropResetVersion(version => version + 1);
    setCompletedCrop(null);
    setCropError("");
  }, []);

  const handleCropStart = useCallback(() => {
    stopZoom();
    selectionDragging.current = true;
    setCompletedCrop(null);
    setCropError("");
  }, [stopZoom]);

  const handleCropComplete = useCallback((pixelCrop, percentCrop) => {
    selectionDragging.current = false;
    versionRequest.current = null;
    setCompletedCrop(percentCrop);
    setCropError("");
  }, []);

  const handleImageLoad = useCallback(event => {
    const image = event.currentTarget;
    setImageSize(previous => previous?.width === image.naturalWidth && previous?.height === image.naturalHeight
      ? previous
      : { width: image.naturalWidth, height: image.naturalHeight });
  }, []);


  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !show) return;

    const updateStageSize = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      setStageSize(previous => previous.width === width && previous.height === height
        ? previous : { width, height });
    };

    updateStageSize();
    const observer = new ResizeObserver(updateStageSize);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [show]);

  const imageReady = Boolean(imageSize && stageSize.width && stageSize.height);
  const fitScale = imageReady
    ? Math.min(
        1,
        Math.max(1, stageSize.width - CROP_STAGE_PADDING * 2) / imageSize.width,
        Math.max(1, stageSize.height - CROP_STAGE_PADDING * 2) / imageSize.height
      )
    : 1;

  const displayWidth = imageReady ? Math.max(1, imageSize.width * fitScale * cropZoom) : undefined;
  const displayHeight = imageReady ? Math.max(1, imageSize.height * fitScale * cropZoom) : undefined;
  const maxZoom = Math.max(MAX_CROP_ZOOM, 4 / fitScale);
  const isPanTool = cropTool === "hand" || spaceHeld;

  const applyAnchor = useCallback(anchor => {
    const stage = stageRef.current, image = imgRef.current, surface = surfaceRef.current;
    if (!stage || !image || !surface || !anchor) return;
    const frame = stage.getBoundingClientRect();
    const rect = image.getBoundingClientRect();
    // Offset the scaled artwork so the same source point stays under the pointer.
    setSurfacePan(surface, frame, rect,
      anchor.clientX - (frame.left + frame.width / 2) - (anchor.x - .5) * rect.width,
      anchor.clientY - (frame.top + frame.height / 2) - (anchor.y - .5) * rect.height);
  }, []);

  const setZoomKeepingPoint = useCallback((nextZoom, anchorPoint, focusPoint) => {
    const stage = stageRef.current, image = imgRef.current;
    if (!stage || !image || !imageSize || panGesture.current || selectionDragging.current) return;
    let requested = typeof nextZoom === "function" ? nextZoom(zoomTarget.current) : nextZoom;
    // Reversing the wheel should reverse immediately, not finish the previous
    // animation's destination before responding to the new direction.
    if (typeof nextZoom === "function" && (requested - zoomTarget.current) * (zoomTarget.current - zoomRef.current) < 0) requested = nextZoom(zoomRef.current);
    const target = clamp(requested, MIN_CROP_ZOOM, maxZoom);
    const frame = stage.getBoundingClientRect(), rect = image.getBoundingClientRect();
    const centerX = frame.left + frame.width / 2;
    const centerY = frame.top + frame.height / 2;
    // When the artwork is panned off center, zoom buttons should still
    // zoom into the visible artwork. Wheel gestures follow the pointer.
    const clientX = anchorPoint?.clientX ?? (focusPoint ? centerX : clamp(centerX, rect.left, rect.right));
    const clientY = anchorPoint?.clientY ?? (focusPoint ? centerY : clamp(centerY, rect.top, rect.bottom));
    const x = focusPoint?.x ?? (clientX - rect.left) / rect.width;
    const y = focusPoint?.y ?? (clientY - rect.top) / rect.height;
    const motion = { x, y, clientX: rect.left + x * rect.width, clientY: rect.top + y * rect.height, targetX: clientX, targetY: clientY };
    zoomTarget.current = target;
    zoomMotion.current = motion;
    const commit = (zoom, anchor) => {
      pendingAnchor.current = anchor;
      const sameSize = Math.abs(zoom - zoomRef.current) < 0.0000001;
      zoomRef.current = zoom;
      setCropZoom(zoom);
      // Fit/selection focus can pan without changing the zoom percentage.
      if (sameSize) { applyAnchor(anchor); pendingAnchor.current = null; }
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (animationFrame.current !== null) cancelAnimationFrame(animationFrame.current);
      animationFrame.current = null;
      commit(target, { x, y, clientX, clientY });
      stage.removeAttribute("data-zooming");
      return;
    }
    if (animationFrame.current !== null) return;
    stage.dataset.zooming = "true";
    let last = performance.now();
    const animate = now => {
      const active = zoomMotion.current;
      if (!active) { animationFrame.current = null; return; }
      const ease = 1 - Math.exp(-Math.min(Math.max(now - last, 1), 64) / 45);
      last = now;
      const ratio = Math.log(zoomTarget.current / zoomRef.current);
      const done = Math.abs(ratio) < .0003 && Math.abs(active.targetX - active.clientX) + Math.abs(active.targetY - active.clientY) < .15;
      const zoom = done ? zoomTarget.current : zoomRef.current * Math.exp(ratio * ease);
      active.clientX = done ? active.targetX : active.clientX + (active.targetX - active.clientX) * ease;
      active.clientY = done ? active.targetY : active.clientY + (active.targetY - active.clientY) * ease;
      // Commit the resize and its layout-effect correction in this frame.
      // The next wheel event must read the same camera that was just painted.
      flushSync(() => commit(zoom, { x: active.x, y: active.y, clientX: active.clientX, clientY: active.clientY }));
      if (done) { animationFrame.current = null; stage.removeAttribute("data-zooming"); }
      else animationFrame.current = requestAnimationFrame(animate);
    };
    animationFrame.current = requestAnimationFrame(animate);
  }, [maxZoom, imageSize, applyAnchor]);

  useLayoutEffect(() => {
    if (!show || !surfaceRef.current) return;
    stopZoom();
    panGesture.current = null;
    stageRef.current?.removeAttribute("data-panning");
    surfaceRef.current.style.removeProperty("translate");
  }, [show, imageSize, stageSize, stopZoom]);

  // Correct after the image is resized, before paint. Keeping the crop in
  // percentage coordinates preserves the same source pixels throughout.
  useLayoutEffect(() => {
    if (pendingAnchor.current) { applyAnchor(pendingAnchor.current); pendingAnchor.current = null; }
  }, [displayWidth, displayHeight, applyAnchor]);

  const setZoomKeepingCenter = useCallback(nextZoom => setZoomKeepingPoint(nextZoom), [setZoomKeepingPoint]);
  const fitImage = useCallback(() => setZoomKeepingPoint(1, null, { x: .5, y: .5 }), [setZoomKeepingPoint]);
  const focusSelection = () => {
    if (!completedCrop?.width || !completedCrop?.height || !imageSize) return;
    const scale = Math.min((stageSize.width - 2 * CROP_STAGE_PADDING) / (imageSize.width * completedCrop.width / 100), (stageSize.height - 2 * CROP_STAGE_PADDING) / (imageSize.height * completedCrop.height / 100));
    setZoomKeepingPoint(scale / fitScale, null, { x: (completedCrop.x + completedCrop.width / 2) / 100, y: (completedCrop.y + completedCrop.height / 2) / 100 });
  };

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !show) return;

    const handleWheel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (isSaving || showCropGuideIntro || panGesture.current || selectionDragging.current || !e.deltaY) return;
      // Read the position from each event. Only the animation loop paints, so
      // moving the cursor between wheel events immediately changes the anchor.
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1;
      const delta = clamp(e.deltaY * unit * (e.ctrlKey ? 4 : 1), -160, 160);
      setZoomKeepingPoint(z => z * Math.exp(-delta * 0.0015), { clientX: e.clientX, clientY: e.clientY });
    };

    stage.addEventListener("wheel", handleWheel, { passive: false, capture: true });
    return () => stage.removeEventListener("wheel", handleWheel, true);
  }, [setZoomKeepingPoint, show, isSaving, showCropGuideIntro]);

  useEffect(() => {
    if (!show) return;
    const onKeyDown = event => {
      if (event.target.closest?.('input, textarea, select, [contenteditable="true"]') || event.ctrlKey || event.metaKey || event.altKey || showCropGuideIntro || isSaving || selectionDragging.current) return;
      if (event.code === "Space" && event.target.closest?.("button")) return;
      if (event.code === "Space") { event.preventDefault(); setSpaceHeld(true); }
      if (event.key.toLowerCase() === "h") setCropTool("hand");
      if (event.key.toLowerCase() === "c") setCropTool("crop");
      if (event.key === "+" || event.key === "=") { event.preventDefault(); setZoomKeepingCenter(z => z * CROP_ZOOM_FACTOR); }
      if (event.key === "-") { event.preventDefault(); setZoomKeepingCenter(z => z / CROP_ZOOM_FACTOR); }
      if (event.key === "0") { event.preventDefault(); fitImage(); }
      if (event.key === "1") { event.preventDefault(); setZoomKeepingCenter(1 / fitScale); }
    };
    const release = () => { setSpaceHeld(false); panGesture.current = null; stageRef.current?.removeAttribute("data-panning"); };
    const onKeyUp = event => { if (event.code === "Space") setSpaceHeld(false); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", release);
    return () => { window.removeEventListener("keydown", onKeyDown); window.removeEventListener("keyup", onKeyUp); window.removeEventListener("blur", release); };
  }, [show, showCropGuideIntro, isSaving, fitScale, setZoomKeepingCenter, fitImage]);

  const handlePanStart = event => {
    if (event.button === 0 || event.button === 1) stopZoom();
    if (isSaving || !imageSize || panGesture.current || selectionDragging.current || !(event.button === 1 || (event.button === 0 && isPanTool))) return;
    event.preventDefault();
    event.stopPropagation();
    const stage = stageRef.current;
    stage.focus({ preventScroll: true });
    stage.setPointerCapture(event.pointerId);
    stage.dataset.panning = "true";
    const frame = stage.getBoundingClientRect();
    const rect = imgRef.current.getBoundingClientRect();
    panGesture.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      frame, rect,
      offsetX: rect.left + rect.width / 2 - (frame.left + frame.width / 2),
      offsetY: rect.top + rect.height / 2 - (frame.top + frame.height / 2),
    };
  };
  const handlePanMove = event => {
    const pan = panGesture.current;
    if (!pan || event.pointerId !== pan.id) return;
    event.preventDefault();
    event.stopPropagation();
    const offset = setSurfacePan(surfaceRef.current, pan.frame, pan.rect,
      pan.offsetX + event.clientX - pan.x, pan.offsetY + event.clientY - pan.y);
    // Reverse immediately after reaching an edge.
    Object.assign(pan, offset, { x: event.clientX, y: event.clientY });
  };
  const handlePanEnd = event => {
    const stage = stageRef.current;
    if (panGesture.current?.id !== event.pointerId) return;
    panGesture.current = null;
    stage.removeAttribute("data-panning");
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
  };

  const selection = measureCrop(completedCrop, imageSize, maxEdge);
  const handleApply = async (choice) => {
    if (isSaving) return;
    if (!selection || !imgRef.current) {
      setCropError("Draw a crop area first.");
      return;
    }
    if (protectResults && !choice) {
      versionDialog.current.showModal();
      return;
    }
    versionDialog.current?.close();

    stopZoom();
    setIsSaving(true);
    setCropError("");

    try {
      const canvas = document.createElement("canvas");
      const { source, width, height } = selection;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(imgRef.current, source.x, source.y, source.width, source.height, 0, 0, width, height);
      const maxUploadBytes = resolveImageUploadLimit();
      const blob = await encodeCrop(canvas, garment, maxUploadBytes);
      if (!blob || blob.size > maxUploadBytes) {
        throw new Error(`Cropped image is too large. Maximum allowed size is ${formatUploadLimit(maxUploadBytes)}.`);
      }

      if (localSource) {
        if (garmentSide) {
          setCropConfirmation(blob);
          return;
        }
        onLocalCrop(blob);
        onClose();
        return;
      }

      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes.data.session?.access_token;
      if (!token) {
        setIsSaving(false);
        onLoginRequired?.();
        return;
      }

      // A retry of the same selection must not create a second project.
      const createVersion = choice === "copy";
      if (createVersion && !versionRequest.current) {
        versionRequest.current = { requestId: crypto.randomUUID(), imageUrl: await uploadCropToStorage({ token, blob }) };
      }
      const croppedImageUrl = createVersion ? versionRequest.current.imageUrl : await uploadCropToStorage({ token, blob });
      const res = await fetch(createVersion ? "/api/upload" : "/api/crop", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}` // Required: route now verifies auth
        },
        body: JSON.stringify(createVersion ? {
          imageUrl: croppedImageUrl,
          traceType: isCompleteDesignProject(project) ? "mockup_preserve" : "mockup_erase",
          projectName: `${(project.name || "Garment").slice(0, 93)} (copy)`,
          requestId: versionRequest.current.requestId,
        } : {
          projectId: project.id,
          croppedImageUrl,
          expected: isGarmentProject(project) ? {
            original_image_url: project.original_image_url,
            generated_image_url: project.generated_image_url || null,
            upscaled_image_url: project.upscaled_image_url || null,
            svg_url: project.svg_url || null,
          } : undefined,
        }),
      });
      const data = await safeJson(res, "Failed to save crop");
      if (!res.ok) throw new Error(data.error);

      if (garment && (!createVersion || data.projectId)) {
        const parent = original && !useOriginal ? savedCrop(project.id, project.original_image_url) : null;
        rememberSource(createVersion ? data.projectId : project.id, croppedImageUrl,
          replacementUrl ? null : original || project.original_image_url,
          original && !useOriginal && !parent ? null : cropBox(source, imageSize, parent?.rect));
      }
      if (createVersion) {
        if (!data.projectId) throw new Error("Could not open the new version. Try saving again.");
        onVersionCreated(data.projectId);
      } else {
        onCropApplied?.(croppedImageUrl);
      }
      onClose();
    } catch (err) {
      const message = err.message || "Failed to apply crop.";
      setCropError(message);
      onCropApplied?.(null, message);
    } finally {
      setIsSaving(false);
    }
  };

  if (!show || (!project && !localSource)) return null;

  const cropSizeLabel = selection
    ? `${Math.round(selection.source.width)} x ${Math.round(selection.source.height)} px`
    : "No selection";
  const smallCrop = selection && Math.max(selection.width, selection.height) < 1024;
  const sourceMetaLabel = imageSize ? `${imageSize.width} x ${imageSize.height} px` : "Loading image";
  const isLogoMode = project?.trace_type === 'logo';
  const isPatternMode = project?.trace_type === 'pattern';
  const cropTitle = garmentSide ? `Crop ${garmentSide.toLowerCase()} torso` : "Crop artwork";
  const cropSubtitle = garmentSide
    ? `Front + Back · Step ${garmentSide === "Front" ? 1 : 2} of 2`
    : isPatternMode ? "Prepare the exact retrace canvas" : isLogoMode ? "Isolate the complete mark" : "Isolate one printable garment panel";

  return (
    <div translate="no"
      className={`modal-overlay crop-workspace-overlay ${showCropCheck ? viewportStyles.confirmedOverlay : ""}`}
      style={localSource ? { zIndex: 2147483001 } : undefined}
      onClick={localSource ? event => event.stopPropagation() : undefined}>
      {showCropGuideIntro && <CropGuideIntro mode={isLogoMode ? "logo" : isPatternMode ? "pattern" : "garment"} onContinue={() => setShowCropGuideIntro(false)} />}
      <div ref={localDialogRef} role={usesDialogFocus ? "dialog" : undefined} aria-modal={usesDialogFocus ? true : undefined}
        aria-label={usesDialogFocus ? cropTitle : undefined} tabIndex={usesDialogFocus ? -1 : undefined}
        inert={showCropGuideIntro} className={`crop-workspace-modal ${viewportStyles.modal} ${isPatternMode ? "is-pattern-workspace" : isLogoMode ? `is-logo-workspace ${logoGuideStyles.workspace}` : "is-garment-workspace"}`}>
        <header className={viewportStyles.header}>
          <CropIcon size={21} aria-hidden="true" />
          <div className={viewportStyles.title}>
            <h3>{cropTitle}</h3>
            <span>{cropSubtitle}</span>
          </div>
          {original && !replacementUrl && (
            <button type="button" disabled={isSaving} onClick={() => setUseOriginal(value => !value)}>
              {useOriginal ? "Use saved crop" : "Use full image"}
            </button>
          )}
          <div className={`crop-source-meta ${viewportStyles.source}`}>
            <ImageIcon size={16} aria-hidden="true" />
            <span>{sourceMetaLabel}</span>
          </div>
          <button type="button" className={viewportStyles.guideToggle} onClick={() => setGuideOpen(open => !open)} aria-expanded={guideOpen}>
            <QuestionIcon size={16} /> Guide
          </button>
          <button type="button" onClick={onClose} aria-label="Close crop modal" disabled={isSaving}>
            <X size={18} />
          </button>
        </header>

        <div className={`crop-workspace-body ${viewportStyles.body}`} data-guide-open={guideOpen}>
          <div className="crop-canvas-panel">
            <div className={viewportStyles.toolbar} onClick={event => {
              if (event.detail && event.target.closest("button")) stageRef.current?.focus({ preventScroll: true });
            }}>
              <div className={viewportStyles.tools} role="group" aria-label="Crop canvas tools">
                <button type="button" onClick={() => setCropTool("crop")} aria-label="Crop tool" disabled={isSaving} aria-pressed={!isPanTool} title="Crop (C)"><CropIcon size={16} /> Crop</button>
                <button type="button" onClick={() => setCropTool("hand")} aria-label="Pan tool" disabled={isSaving} aria-pressed={isPanTool} title="Hand (H) · Hold Space to pan"><Hand size={16} /> Pan</button>
              </div>
              <div className={`crop-toolbar-right ${viewportStyles.selection}`}>
                <span>{cropSizeLabel}</span>
                <button type="button" onClick={handleResetSelection} disabled={isSaving || !completedCrop?.width} aria-label="Reset selection" title="Clear crop selection">
                  <RotateCcw size={15} />
                </button>
              </div>
              <div className={`crop-zoom-controls ${viewportStyles.controls}`} role="group" aria-label="Crop zoom controls">
                <button type="button" onClick={() => setZoomKeepingCenter(z => z / CROP_ZOOM_FACTOR)} aria-label="Zoom out" title="Zoom out (−)" disabled={isSaving || !imageSize || cropZoom <= MIN_CROP_ZOOM}>
                  <Minus size={16} />
                </button>
                <button type="button" className={viewportStyles.percentage} onClick={() => setZoomKeepingCenter(1 / fitScale)} disabled={isSaving || !imageSize} aria-label="Actual size, 100 percent" title="Actual pixels (1)"><strong>{Math.round(fitScale * cropZoom * 100)}%</strong></button>
                <button type="button" onClick={() => setZoomKeepingCenter(z => z * CROP_ZOOM_FACTOR)} aria-label="Zoom in" title="Zoom in (+)" disabled={isSaving || !imageSize || cropZoom >= maxZoom}>
                  <Plus size={16} />
                </button>
                <button type="button" onClick={focusSelection} aria-label="Zoom to selection" title="Zoom to crop selection" disabled={!completedCrop?.width || isSaving}><Crosshair size={16} /></button>
                <button type="button" className={viewportStyles.fit} onClick={fitImage} disabled={isSaving || !imageSize} aria-label="Fit image" title="Fit image (0)">
                  <Maximize size={16} />
                  <span>Fit</span>
                </button>
              </div>
            </div>
            <div className={`crop-canvas-stage ${viewportStyles.stage} ${isSaving ? "is-saving" : ""}`} ref={stageRef}
              tabIndex={0} aria-label="Crop canvas. Scroll to zoom. Hold Space and drag to pan."
              data-tool={isPanTool ? "hand" : "crop"}
              onPointerDownCapture={handlePanStart} onPointerMoveCapture={handlePanMove}
              onPointerUpCapture={handlePanEnd} onPointerCancel={handlePanEnd} onLostPointerCapture={handlePanEnd}
              onAuxClick={event => { if (event.button === 1) event.preventDefault(); }}>
              <div
                ref={surfaceRef}
                className={`crop-zoom-surface ${viewportStyles.imageSurface}`}
                style={{ width: displayWidth || 1, height: displayHeight || 1 }}
              >
                <CropSelectionCanvas
                  key={replacementUrl || cropSource || "original"}
                  imageRef={imgRef}
                  sourceUrl={replacementUrl || localSource || `/api/proxy?url=${encodeURIComponent(cropSource)}`}
                  onImageError={useOriginal && !replacementUrl ? () => setCropError("Full image unavailable. Use the saved crop to continue.")
                    : cropRecovery ? () => setCropError("Could not load this image. Choose another image to continue.")
                    : localSource ? () => setCropError("This image could not be read. Close the crop modal and choose another file.") : undefined}
                  displayWidth={displayWidth}
                  displayHeight={displayHeight}
                  imageReady={imageReady}
                  resetVersion={cropResetVersion}
                  onImageLoad={handleImageLoad}
                  onCropStart={handleCropStart}
                  onCropComplete={handleCropComplete}
                />
              </div>
            </div>
          </div>

          <aside className={`crop-guide-panel ${isLogoMode ? logoGuideStyles.panel : !isPatternMode ? "is-garment-guide" : ""}`}>
            <div className={viewportStyles.guideHeader}>
              <strong>Crop guide</strong>
              <span>{isLogoMode ? "Logo" : isPatternMode ? "Pattern" : "Garment"}</span>
            </div>
            {isPatternMode ? (
              <>
                <div className="crop-guide-card is-good">
                  <div className="crop-guide-label">
                    <CheckCircle2 size={14} />
                    Exact artwork boundary
                  </div>
                  <p>Include the complete flat pattern while keeping the crop close to its intended canvas edges.</p>
                  <div className="crop-pattern-guide-preview" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
                <div className="crop-guide-card is-bad">
                  <div className="crop-guide-label">
                    <XCircle size={14} />
                    Exclude surrounding space
                  </div>
                  <p>Do not include scanner margins, desk surfaces, shadows, or unrelated objects outside the artwork.</p>
                </div>
              </>
            ) : isLogoMode ? (
              <LogoCropGuide />
            ) : (
              <>
                <CropGuidePhoto
                  title="Basketball front"
                  tone="good"
                  videoSrc="/crop-guide-jersey-front.mp4"
                  imageAlt="Basketball sando front crop sample video"
                  tips="Frame the solid panel between the armholes, from below the collar to the hem."
                />
                <CropGuidePhoto
                  title="T-shirt front"
                  tone="good"
                  videoSrc="/crop-guide-tshirt.mp4"
                  imageAlt="T-shirt front crop sample video"
                  tips="Follow the sleeve seams. Keep the collar, sleeves and background outside the crop."
                />
              </>
            )}
          </aside>
        </div>

        {cropError && (
          <div className="crop-error-message" role="alert">
            {cropError}
          </div>
        )}
        <footer className={viewportStyles.actions}>
          {cropRecovery ? (
            <div style={{ marginRight: "auto" }}>
              <input ref={filePicker} type="file" hidden accept="image/png,image/jpeg,image/webp"
                aria-label="Replacement artwork" onChange={chooseReplacement} disabled={isSaving || checkingImage} />
              <button type="button" className={viewportStyles.secondary} disabled={isSaving || checkingImage}
                onClick={() => filePicker.current?.click()}>
                <ImageIcon size={15} aria-hidden="true" />
                {checkingImage ? "Checking image…" : "Choose another image"}
              </button>
            </div>
          ) : selection && !isLogoMode && !isPatternMode ? (
            <div className={viewportStyles.quality} role="status">
              <strong>Crop input · {selection.width} × {selection.height} px</strong>
              <span>{smallCrop ? "Below 1K · Fine details may soften. Try a larger source if available."
                : selection.reduced ? `Resized to fit the ${maxEdge.toLocaleString("en-US")} px input limit.` : "Full crop resolution retained."}</span>
            </div>
          ) : <div className={viewportStyles.shortcuts}>
            <span>Scroll to zoom</span>
            <span><kbd>Space</kbd> + drag to pan</span>
            <span><kbd>0</kbd> Fit</span>
            <span><kbd>1</kbd> Actual size</span>
          </div>}
          {project?.generated_image_url && (
            <button className={viewportStyles.secondary} onClick={onClose} disabled={isSaving}>Cancel</button>
          )}
          <button
            type="button"
            className={viewportStyles.secondary}
            disabled={isSaving}
            onClick={() => { handleResetSelection(); setZoomKeepingPoint(DEFAULT_CROP_ZOOM, null, { x: .5, y: .5 }); }}
          >
            <RotateCcw size={13} />
            Reset
          </button>
          <button className={viewportStyles.primary} onClick={() => handleApply()} disabled={isSaving || checkingImage}>
            {isSaving ? (
              <>
                <Loader2 size={14} className="crop-saving-spinner" />
                Cropping...
              </>
            ) : (
              <>
                {cropRecovery ? "Save crop" : garmentSide ? `Apply ${garmentSide.toLowerCase()} crop` : isPatternMode ? "Apply Crop & Retrace" : isLogoMode ? "Apply Crop & Extract" : "Apply crop"}
                <ArrowRight size={14} />
              </>
            )}
          </button>
        </footer>
        {protectResults && (
          <dialog ref={versionDialog} className={viewportStyles.versionDialog}
            aria-labelledby="crop-version-title" aria-describedby="crop-version-description"
            onKeyDown={event => event.stopPropagation()}>
            <h3 id="crop-version-title">Keep your current results?</h3>
            <p id="crop-version-description">Create a separate project with this crop. Replacing the current crop removes access to its saved results. Claws are only used when you run a new trace.</p>
            <button type="button" onClick={() => handleApply("copy")}>Create new version</button>
            <button type="button" onClick={() => handleApply("replace")}>Replace current results</button>
            <button type="button" onClick={() => versionDialog.current.close()}>Cancel</button>
          </dialog>
        )}
        {localSource && garmentSide && isSaving && (
        <div className={viewportStyles.cropConfirmation} role="status">
          {showCropCheck
            ? <CheckCircle2 className={viewportStyles.cropConfirmationCheck} size={44} weight="duotone" aria-hidden="true" />
            : <Loader2 className="crop-saving-spinner" size={38} aria-hidden="true" />}
          <strong>{showCropCheck ? `${garmentSide} crop ready` : `Preparing ${garmentSide.toLowerCase()} crop…`}</strong>
        </div>
        )}
      </div>
    </div>
  );
});

export default CropModal;
