"use client";

import { Suspense, useState, useRef, useEffect, useCallback, useEffectEvent } from "react";
import { takeUpscaleFile } from "@/lib/upscaleHandoff";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { CheckCircleIcon as CheckCircle2, PackageIcon } from "@/components/icons";
import { PlusIcon } from "@/components/icons";
import { toast } from "@/components/ui/Toast";
import { createClient } from "@/utils/supabase/client";
import { useAppRouter } from "@/hooks/useAppRouter";
import { useProjectOpeningReady } from "@/hooks/useProjectOpening";
import { analytics } from "@/lib/analytics";
import { formatUploadLimit, resolveImageUploadLimit } from "@/lib/uploadLimits";
import { projectNameFromFilename } from "@/lib/projectNaming";
import { safeJson } from "@/lib/safeJson";
import { DEFAULT_UPSCALE_RESOLUTION, UPSCALE_IMAGE_TYPES, getUpscaleInputError, getUpscaleTier } from "@/lib/standaloneUpscale";
import { readUpscaleAttempt, saveUpscaleAttempt, resolveUpscaleAttempt, restoreUpscaleProject } from "@/lib/upscaleAttempt";
import useUpscaleProject from "@/hooks/useUpscaleProject";
import useSettingsPanel from "@/hooks/useSettingsPanel";
import ImageToolSettingsToggle from "@/components/image-tools/ImageToolSettingsToggle";
import LogoLoader from "@/components/ui/LogoLoader";
import DesktopWorkspaceRedirect from "@/components/shared/DesktopWorkspaceRedirect";
import StudioShell from "@/components/shared/StudioShell";
import UpscaleSplitWorkspace from "@/components/upscale/UpscaleSplitWorkspace";
import useUpscaleOutput from "@/components/upscale/useUpscaleOutput";
import UpscalePropertiesPanel from "@/components/upscale/UpscalePropertiesPanel";
import UpscaleEntryScreen from "@/components/upscale/UpscaleEntryScreen";
import { useIsMobileDevice } from "@/hooks/useIsMobileDevice";
import "../home.css";
import "@/components/image-tools/image-tool-workspace.css";
import styles from "@/components/image-tools/image-tool.module.css";
import studio from "@/components/upscale/UpscaleStudio.module.css";

const TopUpModal = dynamic(() => import("@/components/ui/TopUpModal"), { ssr: false });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const UPSCALE_POLL_MAX_MS = 6 * 60 * 1000;

function formatSourceFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "Cloud source";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function resolveSourceFormat(file, url) {
  if (file?.type) return file.type.replace("image/", "").toUpperCase().replace("JPEG", "JPG");
  const match = String(url || "").match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
  return match ? match[1].toUpperCase().replace("JPEG", "JPG") : "Image";
}

function assessSourceQuality(width, height) {
  const longestEdge = Math.max(width, height);
  if (longestEdge < 900) return { label: "Low resolution", tone: "low" };
  if (longestEdge < 1800) return { label: "Usable source", tone: "medium" };
  return { label: "Strong source", tone: "high" };
}

function upscalePollDelay(attempt) {
  if (attempt < 10) return 3000;
  if (attempt < 22) return 5000;
  return 10000;
}

async function uploadImageThroughServer({ token, file }) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("purpose", "standard");

  const response = await fetch("/api/upload-direct", {
    method: "POST",
    headers: { "Authorization": `Bearer ${token}` },
    body: formData,
  });
  const data = await safeJson(response, "Fallback upload failed");

  if (!response.ok || !data.publicUrl) {
    throw new Error(data.error || "Fallback upload failed");
  }

  return data.publicUrl;
}

export default function UpscalePage() {
  return <Suspense fallback={<div className={studio.loading} role="status"><LogoLoader size={48} color="#F4F4F1" /></div>}><UpscaleStudio /></Suspense>;
}

function UpscaleStudio() {
  const router = useAppRouter();
  const searchParams = useSearchParams();
  const requestedProjectId = searchParams.get("projectId");
  const newWorkspace = !requestedProjectId && searchParams.get("new") === "1";
  const fileInputRef = useRef(null);
  const isProcessingRef = useRef(false);
  const upscaleAttemptRef = useRef(null);
  const restoredUserRef = useRef(null);
  const activePollsRef = useRef(new Map());
  const operationRef = useRef(0);
  const supabase = createClient();
  const isMobileDevice = useIsMobileDevice();

  const [isProcessing, setIsProcessing] = useState(false);
  const [upscaleError, setUpscaleError] = useState(null);
  const [upscaledImage, setUpscaledImage] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedUrl, setSelectedUrl] = useState(null);
  const [user, setUser] = useState(null);
  const [credits, setCredits] = useState(null);
  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [activeProjectName, setActiveProjectName] = useState(null);
  const [sourceMeta, setSourceMeta] = useState(null);
  const [resolution, setResolution] = useState(DEFAULT_UPSCALE_RESOLUTION);
  const [resultDimensions, setResultDimensions] = useState(null);
  const output = useUpscaleOutput(upscaledImage, Boolean(getUpscaleTier(resolution)));
  const { settingsOpen, closeSettings, openSettings, closeButtonRef } = useSettingsPanel();
  const [processingStatus, setProcessingStatus] = useState("Enhancing image");
  const { project: requestedProject, error: projectError } = useUpscaleProject(supabase, user?.id, requestedProjectId);
  useProjectOpeningReady(Boolean(requestedProjectId && (previewImage || projectError)));

  const creditCost = getUpscaleTier(resolution)?.credits;
  const noCredits = credits !== null && credits < creditCost && !upscaleAttemptRef.current;
  const costLabel = creditCost ? `${creditCost} ${creditCost === 1 ? "credit" : "credits"}` : null;
  const runLabel = upscaleAttemptRef.current ? "Check upscale status" : `Upscale to ${resolution} · ${costLabel}`;
  const topUpLabel = "Buy Upscale Credits";

  const [uploadComparePosition, setUploadComparePosition] = useState(50);

  useEffect(() => {
    if (!requestedProjectId && !newWorkspace) return;
    operationRef.current++;
    upscaleAttemptRef.current = null;
    isProcessingRef.current = false;
    setIsProcessing(false);
    setPreviewImage(null);
    setUpscaledImage(null);
    setUpscaleError(null);
  }, [requestedProjectId, newWorkspace]);

  useEffect(() => {
    if (!previewImage) {
      setSourceMeta(null);
      return undefined;
    }

    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (cancelled) return;
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      setSourceMeta({
        width,
        height,
        format: resolveSourceFormat(selectedFile, previewImage),
        fileSize: formatSourceFileSize(selectedFile?.size),
        quality: assessSourceQuality(width, height),
      });
    };
    image.onerror = () => {
      if (!cancelled) {
        setSourceMeta(null);
        setUpscaleError("This image couldn't be read. Try replacing it with a PNG or JPG.");
      }
    };
    image.src = previewImage;

    return () => {
      cancelled = true;
    };
  }, [previewImage, selectedFile]);

  const fetchCredits = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const response = await fetch("/api/upscale?balance=1", {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = await response.json();
      if (Number.isSafeInteger(data.balance)) setCredits(data.balance);
    } catch {
      // Claiming credits on the server remains authoritative if the balance read fails.
    }
  }, [supabase]);

  useEffect(() => {
    if (isMobileDevice !== false) return;
    const fetchSession = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        setUser(session.user);
        analytics.authSession(session.user, { source: "upscale" });
        fetchCredits();
      } else {
        router.push("/");
      }
    };
    fetchSession();
  }, [fetchCredits, isMobileDevice, router, supabase]);

  useEffect(() => {
    if (!user) return;
    window.addEventListener("focus", fetchCredits);
    return () => window.removeEventListener("focus", fetchCredits);
  }, [fetchCredits, user]);

  const checkoutReturn = searchParams.get("topup");
  const checkoutPaymentId = searchParams.get("paymentId");
  useEffect(() => {
    if (!user || !["dodo-return", "dodo-cancelled"].includes(checkoutReturn)) return;
    const controller = new AbortController();
    const clearReturn = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete("topup");
      url.searchParams.delete("paymentId");
      window.history.replaceState({}, "", url);
    };
    if (checkoutReturn === "dodo-cancelled") {
      toast.info("Checkout cancelled.");
      clearReturn();
      return;
    }
    async function reconcile() {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session || !checkoutPaymentId) throw new Error("Payment is awaiting confirmation.");
        for (let attempt = 0; attempt < 10 && !controller.signal.aborted; attempt++) {
          const response = await fetch(`/api/payments/dodo/status?paymentId=${encodeURIComponent(checkoutPaymentId)}`, {
            headers: { Authorization: `Bearer ${session.access_token}` }, signal: controller.signal, cache: "no-store",
          });
          const result = await safeJson(response, "Payment confirmation is pending.");
          if (response.ok && result.status === "paid" && result.wallet === "upscale") {
            await fetchCredits();
            if (!controller.signal.aborted) toast.success(`${result.credits} Upscale Credits added.`);
            clearReturn();
            return;
          }
          if (response.ok && result.status === "failed") {
            toast.error("Payment was not completed.");
            clearReturn();
            return;
          }
          if (!response.ok && response.status < 500) break;
          await sleep(3000);
        }
        if (!controller.signal.aborted) toast.info("Payment confirmation is still processing. Your Upscale Credits will appear after confirmation.");
      } catch {
        if (!controller.signal.aborted) toast.info("Payment confirmation is pending. Reopen Upscale Studio to check again.");
      }
    }
    reconcile();
    return () => controller.abort();
  }, [checkoutReturn, checkoutPaymentId, user, supabase, fetchCredits]);

  useEffect(() => {
    const checkPendingImage = () => {
      if (requestedProjectId || newWorkspace) return;
      const pendingUrl = sessionStorage.getItem("pendingMobileImage");
      if (pendingUrl && user) {
        sessionStorage.removeItem("pendingMobileImage");
        setPreviewImage(pendingUrl);
        setSelectedUrl(pendingUrl);
        setSelectedFile(null);
        setSourceMeta(null);
        setUpscaledImage(null);
        setUpscaleError(null);
        setActiveProjectName("Mobile upload");
        upscaleAttemptRef.current = null;
        saveUpscaleAttempt(user.id, null);
      }
    };
    checkPendingImage();
    const handleEvent = () => checkPendingImage();
    window.addEventListener("mobileImageRouted", handleEvent);
    return () => window.removeEventListener("mobileImageRouted", handleEvent);
  }, [user, requestedProjectId, newWorkspace]);

  const handleDragOver = (e) => { e.preventDefault(); e.stopPropagation(); };
  const handleDrop = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.dataTransfer.files?.length > 0) handleFileSelected(e.dataTransfer.files[0]);
  };

  const handleFileSelected = (file) => {
    if (!file || isProcessingRef.current) return;
    if (!UPSCALE_IMAGE_TYPES.includes(file.type)) {
      toast.error("Choose a PNG, JPG, WebP, AVIF or still GIF.");
      return;
    }
    const maxUploadBytes = resolveImageUploadLimit();
    if (file.size > maxUploadBytes) {
      toast.error(`File is too large! Maximum allowed size is ${formatUploadLimit(maxUploadBytes)}.`);
      return;
    }
    if (previewImage?.startsWith("blob:")) URL.revokeObjectURL(previewImage);
    const objUrl = URL.createObjectURL(file);
    operationRef.current++;
    setPreviewImage(objUrl);
    setSelectedFile(file);
    setSourceMeta(null);
    setSelectedUrl(null);
    setUpscaledImage(null);
    setUpscaleError(null);
    setActiveProjectName(projectNameFromFilename(file.name));
    setResolution(current => current || DEFAULT_UPSCALE_RESOLUTION);
    if (requestedProjectId) router.replace("/upscale", { scroll: false });
    upscaleAttemptRef.current = null;
    saveUpscaleAttempt(user?.id, null);
  };

  const openDashboardFile = useEffectEvent(handleFileSelected);

  const resetWorkspace = () => {
    operationRef.current++;
    if (previewImage?.startsWith("blob:")) URL.revokeObjectURL(previewImage);
    setPreviewImage(null);
    setSelectedFile(null);
    setSelectedUrl(null);
    setUpscaledImage(null);
    setUpscaleError(null);
    setActiveProjectName(null);
    setResolution(DEFAULT_UPSCALE_RESOLUTION);
    upscaleAttemptRef.current = null;
    saveUpscaleAttempt(user?.id, null);
    if (requestedProjectId) router.replace("/upscale", { scroll: false });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const uploadToS3 = async (file) => {
    const fileExt = file.name.split('.').pop();
    const fileName = `${crypto.randomUUID()}.${fileExt}`;
    try {
      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes.data.session?.access_token;
      if (!token) throw new Error("Unauthorized");

      const res = await fetch("/api/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
        body: JSON.stringify({ fileName, contentType: file.type, fileSize: file.size }),
      });
      const data = await safeJson(res, "Failed to get upload URL");
      if (!res.ok || !data.uploadUrl) throw new Error(data.error || "Failed to get upload URL");

      const { uploadUrl, publicUrl } = data;

      try {
        const uploadRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type },
          body: file,
        });
        if (!uploadRes.ok) throw new Error("Failed to upload image to S3");
      } catch (uploadError) {
        console.warn("Direct upscale upload failed, retrying through server:", uploadError);
        return uploadImageThroughServer({ token, file });
      }
      return publicUrl;
    } catch (error) {
      console.error(error);
      analytics.error(error, { area: "upscale_upload" });
      throw new Error("Image upload failed");
    }
  };

  const pollUpscaleJob = useCallback(async ({ requestId, projectId, token, maxAttempts = 120 }) => {
    const pollKey = `${projectId}:${requestId}`;
    const activePoll = activePollsRef.current.get(pollKey);
    if (activePoll) return activePoll;

    const pollPromise = (async () => {
      const deadline = Date.now() + UPSCALE_POLL_MAX_MS;

      for (let attempt = 0; attempt < maxAttempts && Date.now() < deadline; attempt++) {
        const params = new URLSearchParams({ projectId });
        if (requestId) params.set("requestId", requestId);
        const statusRes = await fetch(`/api/upscale?${params}`, {
          headers: { "Authorization": `Bearer ${token}` },
          cache: "no-store",
        });
        const statusData = await safeJson(statusRes, "Failed to check upscale status");
        if (!statusRes.ok) {
          const error = new Error(statusData.error || "Failed to check upscale status");
          error.attemptFinished = statusData.refunded === true;
          throw error;
        }

        if (statusData.status === "COMPLETED" && statusData.upscaledUrl) {
          return statusData.upscaledUrl;
        }
        if (upscaleAttemptRef.current?.projectId === projectId) setProcessingStatus(statusData.status === "IN_QUEUE" ? "Queued" : "Enhancing image");

        const remainingMs = deadline - Date.now();
        if (attempt < maxAttempts - 1 && remainingMs > 0) {
          await sleep(Math.min(upscalePollDelay(attempt), remainingMs));
        }
      }

      return null;
    })();

    activePollsRef.current.set(pollKey, pollPromise);
    try {
      return await pollPromise;
    } finally {
      activePollsRef.current.delete(pollKey);
    }
  }, []);

  const handleUpscale = async () => {
    if (isProcessingRef.current) return;
    if (!selectedFile && !selectedUrl) return;
    const inputError = !upscaleAttemptRef.current && (sourceMeta
      ? getUpscaleInputError(sourceMeta.width, sourceMeta.height, resolution) : "Please choose a readable image.");
    if (inputError) {
      setUpscaleError(inputError);
      toast.error(inputError);
      return;
    }
    if (noCredits) {
      setShowTopUpModal(true);
      return;
    }
    if ((requestedProjectId || newWorkspace) && !upscaleAttemptRef.current) {
      restoredUserRef.current = `${user.id}:saved`;
      router.replace("/upscale", { scroll: false });
    }
    isProcessingRef.current = true;
    const operationId = ++operationRef.current;
    setIsProcessing(true);
    setUpscaledImage(null);
    setUpscaleError(null);
    setProcessingStatus(upscaleAttemptRef.current?.projectId ? "Checking saved job" : "Uploading source");

    try {
      let attempt = upscaleAttemptRef.current;
      if (attempt?.resolution) setResolution(attempt.resolution);
      let finalUrl = attempt?.imageUrl || selectedUrl;

      // If it's a raw file, we must upload to S3 first
      if (!attempt && selectedFile) {
        finalUrl = await uploadToS3(selectedFile);
      } else if (selectedUrl && selectedUrl.startsWith("blob:")) {
        // Unlikely, but if it's a blob url without file reference
        const blobRes = await fetch(selectedUrl);
        const blob = await blobRes.blob();
        finalUrl = await uploadToS3(blob);
      }

      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes.data.session?.access_token;
      if (!token) throw new Error("Unauthorized");

      if (operationRef.current !== operationId) return;
      attempt ||= { requestKey: crypto.randomUUID(), imageUrl: finalUrl, resolution, name: activeProjectName, createdAt: Date.now() };
      upscaleAttemptRef.current = attempt;
      const save = next => { if (operationRef.current === operationId) saveUpscaleAttempt(user.id, next); };
      save(attempt); // Persist before POST: its response may be lost.
      setProcessingStatus(attempt.projectId ? "Checking saved job" : "Submitting request");
      const upscaledUrl = await resolveUpscaleAttempt({ attempt, token, poll: pollUpscaleJob, onUpdate: save });
      if (operationRef.current !== operationId) return;
      attempt.upscaledUrl = upscaledUrl;
      save(attempt);

      setUpscaledImage(upscaledUrl);
      toast.success("Upscale complete.");
      fetchCredits();

    } catch (err) {
      if (operationRef.current !== operationId) return;
      if (err.attemptFinished) {
        upscaleAttemptRef.current = null;
        setResolution(current => current || DEFAULT_UPSCALE_RESOLUTION);
        saveUpscaleAttempt(user.id, null);
        fetchCredits();
        if (err.code === "INSUFFICIENT_UPSCALE_CREDITS") setShowTopUpModal(true);
      }
      setUpscaleError(err.message || "The upscale could not be completed.");
      analytics.error(err, { area: "upscale_processing" });
      toast.error(err.message || "An error occurred");
    } finally {
      if (operationRef.current === operationId) {
        isProcessingRef.current = false;
        setIsProcessing(false);
      }
    }
  };

  const handleDownload = async (url) => {
    if (!url || url === "REFUNDED") {
      toast.error("Upscale is still processing. Please try again in a moment.");
      return;
    }

    const fileName = `upscaled_${Date.now()}.png`;
    const proxyUrl = `/api/proxy?url=${encodeURIComponent(url)}&download=${encodeURIComponent(fileName)}`;
    const a = document.createElement('a');
    a.href = url.startsWith("blob:") ? url : proxyUrl;
    a.download = fileName;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  useEffect(() => {
    if (!user || (requestedProjectId && requestedProject?.id !== requestedProjectId)) return;
    const restorationKey = `${user.id}:${requestedProjectId || (newWorkspace ? "new" : "saved")}`;
    if (restoredUserRef.current === restorationKey) return;
    restoredUserRef.current = restorationKey;
    // Only resume stored jobs on the recovery route or an explicit project link.
    if (newWorkspace) {
      const droppedFile = takeUpscaleFile();
      if (droppedFile) openDashboardFile(droppedFile);
      return;
    }
    const saved = readUpscaleAttempt(user.id);
    const attempt = requestedProjectId ? restoreUpscaleProject(requestedProject, saved) : saved;
    if (!attempt || (!requestedProjectId && (upscaleAttemptRef.current || previewImage || sessionStorage.getItem("pendingMobileImage")))) return;
    upscaleAttemptRef.current = attempt;
    const operationId = ++operationRef.current;
    setUpscaledImage(null);
    isProcessingRef.current = false;
    setIsProcessing(false);
    setSelectedFile(null);
    setSelectedUrl(attempt.imageUrl);
    setPreviewImage(attempt.imageUrl);
    setActiveProjectName(attempt.name || "Uploaded artwork");
    setResolution(attempt.resolution);
    setUpscaleError(null);
    if (requestedProject?.refunded || requestedProject?.generated_image_url === "REFUNDED") {
      upscaleAttemptRef.current = null;
      setResolution(attempt.resolution || DEFAULT_UPSCALE_RESOLUTION);
      const { upscale_output_width: width, upscale_output_height: height } = requestedProject;
      setUpscaleError(width && height
        ? `The model returned ${width} × ${height} instead of ${attempt.resolution}. Your Upscale Credits were returned.`
        : "This generation failed and was refunded. Choose a resolution to try again.");
      return;
    }
    if (attempt.upscaledUrl) {
      saveUpscaleAttempt(user.id, attempt);
      setUpscaledImage(attempt.upscaledUrl);
      return;
    }
    isProcessingRef.current = true;
    setIsProcessing(true);
    setProcessingStatus("Checking saved job");
    let cancelled = false;
    const isCurrent = () => !cancelled && operationRef.current === operationId;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error("Unauthorized");
        const url = await resolveUpscaleAttempt({ attempt, token: session.access_token, poll: pollUpscaleJob,
          onUpdate: next => { if (isCurrent()) saveUpscaleAttempt(user.id, next); } });
        if (!isCurrent()) return;
        attempt.upscaledUrl = url;
        saveUpscaleAttempt(user.id, attempt);
        setUpscaledImage(url);
      } catch (error) {
        if (!isCurrent()) return;
        if (error.attemptFinished) {
          upscaleAttemptRef.current = null;
          setResolution(current => current || DEFAULT_UPSCALE_RESOLUTION);
          saveUpscaleAttempt(user.id, null);
        }
        setUpscaleError(error.message);
      } finally {
        if (isCurrent()) {
          isProcessingRef.current = false;
          setIsProcessing(false);
        }
        fetchCredits();
      }
    })();
    return () => { cancelled = true; };
  }, [user, requestedProjectId, requestedProject, newWorkspace, pollUpscaleJob, supabase, fetchCredits]);

  if (isMobileDevice !== false) {
    return <DesktopWorkspaceRedirect isMobileDevice={isMobileDevice} />;
  }

  const activeFileName = selectedFile?.name || activeProjectName || (previewImage ? "Mobile upload" : null);
  const sourceLimitError = sourceMeta && resolution && !upscaleAttemptRef.current
    ? getUpscaleInputError(sourceMeta.width, sourceMeta.height, resolution) : null;
  const hasProcessableSource = Boolean(upscaleAttemptRef.current || ((selectedFile || selectedUrl) && sourceMeta && !sourceLimitError));
  const currentDimensions = resultDimensions?.url === upscaledImage ? resultDimensions : null;
  const studioStatus = isProcessing ? `${processingStatus}…`
    : !previewImage ? "Waiting for image"
    : sourceLimitError || upscaleError ? "Review image settings"
    : noCredits ? "Add Upscale Credits to continue" : "Ready to upscale";

  return (
    <>
      <StudioShell
        className={`image-tool-workspace-ui ${studio.shell}`}
        title="Upscale Studio"
        showCredits={false}
        extraTopActions={<button className="studio-credit-pill upscale-credit-pill" type="button"
          onClick={() => setShowTopUpModal(true)} disabled={!user} aria-label={topUpLabel}>
          <PackageIcon size={14} aria-hidden="true" />
          <span>{credits ?? "–"}</span><small>Upscale Credits</small><i aria-hidden="true"><PlusIcon size={13} /></i>
        </button>}
        onHome={() => router.push("/")}
        statusLeft={upscaledImage ? (
          <>
            <CheckCircle2 size={14} />
            <span>Upscale complete</span>
            <small>{output.busy ? "Preparing PNG…" : "Your image is ready for download."}</small>
          </>
        ) : (
          <span>{studioStatus}</span>
        )}
      >


        <input
          type="file"
          ref={fileInputRef}
          onChange={(event) => {
            handleFileSelected(event.target.files?.[0]);
            event.target.value = "";
          }}
          accept={UPSCALE_IMAGE_TYPES.join(",")}
          className="upscale-file-input"
        />


        <main
          className={previewImage ? `${styles.workspaceLayout} ${!settingsOpen ? styles.settingsCollapsedLayout : ""}` : studio.entry}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
        >
          {!previewImage && requestedProjectId ? (
            <section className={studio.restoring} aria-label="Open saved upscale">
              <div className={styles.outputPlaceholder} role={projectError ? "alert" : "status"}>
                {projectError ? <><strong>Could not open this upscale</strong><p>{projectError}</p><button type="button" onClick={resetWorkspace}>Choose another image</button><button type="button" onClick={() => router.push("/")}>Back to projects</button></> : <><LogoLoader size={48} color="#F4F4F1" /><p>Opening saved upscale…</p></>}
              </div>
            </section>
          ) : previewImage ? (
            <>
              <UpscaleSplitWorkspace
                resolution={resolution}
                settingsOpen={settingsOpen}
                sourceMeta={sourceMeta}
                resultDimensions={currentDimensions}
                sourceUrl={previewImage}
                resultUrl={output.url}
                isProcessing={isProcessing || Boolean(upscaledImage && !output.url)}
                errorMessage={sourceLimitError || upscaleError}
                onRun={handleUpscale}
                canRun={hasProcessableSource && !isProcessing}
                noCredits={noCredits}
                runLabel={runLabel}
                topUpLabel={topUpLabel}
                onResultLoad={event => setResultDimensions({ url: upscaledImage, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
                processingStatus={processingStatus}
              />
              {settingsOpen ? <UpscalePropertiesPanel
                sourceUrl={previewImage}
                credits={credits}
                resolution={resolution}
                onResolutionChange={value => { setResolution(value); if (sourceMeta) setUpscaleError(null); }}
                resultDimensions={currentDimensions}
                hasPendingAttempt={Boolean(upscaleAttemptRef.current && !upscaledImage)}
                runLabel={runLabel}
                topUpLabel={topUpLabel}
                fileName={activeFileName}
                sourceMeta={sourceMeta}
                isProcessing={isProcessing}
                hasProcessableSource={hasProcessableSource}
                noCredits={noCredits}
                resultUrl={upscaledImage}
                onRun={handleUpscale}
                output={output}
                onDownload={() => !output.busy && handleDownload(output.url)}
                onReplace={() => fileInputRef.current?.click()}
                onNewImage={resetWorkspace}
                processingStatus={processingStatus}
                onClose={closeSettings}
                closeButtonRef={closeButtonRef}
              /> : <ImageToolSettingsToggle title="Image Upscale Settings" onOpen={openSettings} />}
            </>
          ) : (
            <UpscaleEntryScreen
              comparePosition={uploadComparePosition}
              onChooseFile={() => fileInputRef.current?.click()}
              onCompareChange={(event) => setUploadComparePosition(Number(event.currentTarget.value))}
            />
          )}
        </main>

      </StudioShell>

      {showTopUpModal && <TopUpModal upscale user={user} onCreditsAdded={fetchCredits}
        onClose={() => { setShowTopUpModal(false); fetchCredits(); }} />}
    </>
  );
}
