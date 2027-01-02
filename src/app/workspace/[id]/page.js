"use client";

// ─── React & Routing ──────────────────────────────────────────────────────────
import { useState, useEffect, useCallback, useRef } from "react";
import { useParams } from "next/navigation";
import { useAppRouter } from "@/hooks/useAppRouter";
import { useProjectOpeningReady } from "@/hooks/useProjectOpening";
import dynamic from "next/dynamic";

// ─── Data & Auth ──────────────────────────────────────────────────────────────
import { createClient } from "@/utils/supabase/client";
import { analytics } from "@/lib/analytics";

// ─── Icons ────────────────────────────────────────────────────────────────────
import { ArrowUpRightIcon as ArrowUpRight, CheckCircleIcon as CheckCircle2, PaletteIcon as Palette, XIcon as X } from "@/components/icons";

// ─── Hooks ────────────────────────────────────────────────────────────────────
import { useTraceExecution } from "@/hooks/useTraceExecution";
import { AI_CONTENT_BLOCKED, GARMENT_MODERATION_PAUSED } from "@/lib/traceProviderErrors";
import useArtworkEdits from "@/hooks/useArtworkEdits";
import { isCompleteDesignProject, isGarmentProject } from "@/lib/artworkEdits";

// ─── Components ───────────────────────────────────────────────────────────────
import SplitViewCanvas from "@/components/workspace/SplitViewCanvas";
import PropertiesPanel from "@/components/workspace/PropertiesPanel";
import { exportGarmentPsd } from "@/components/workspace/exportGarmentPsd";
import CropModal from "@/components/workspace/CropModal";
import { canCompareArtwork, pendingOutputLabel } from "@/components/workspace/garmentResults";
import WorkspaceVideoGuide from "@/components/marketing/WorkspaceVideoGuide";
import PalettePreviewModal from "@/components/workspace/PalettePreviewModal";
import NoCreditsModal from "@/components/workspace/NoCreditsModal";
import ImageToolSettingsToggle from "@/components/image-tools/ImageToolSettingsToggle";
import useSettingsPanel from "@/hooks/useSettingsPanel";
import ShortcutsModal from "@/components/workspace/ShortcutsModal";
import WorkspaceCommandBar from "@/components/workspace/WorkspaceCommandBar";
import DesktopWorkspaceRedirect from "@/components/shared/DesktopWorkspaceRedirect";
import StudioShell from "@/components/shared/StudioShell";
import WorkspaceOpenError from "@/components/shared/WorkspaceOpenError";
import { useIsMobileDevice } from "@/hooks/useIsMobileDevice";
import { safeJson } from "@/lib/safeJson";
import { saveProjectToGoogleDrive } from "@/lib/integrations/clientApi";
import { getWorkspaceLabel, getWorkspaceTitle } from "@/lib/workspaceLabels";
import { computeNudgePlacement } from "@/lib/anchoredNudge";
import "./garment-workspace.css";
import pairStyles from "../../garment-pair/[id]/results.module.css";

// ─── Supabase client — created ONCE at module level, not inside the component ─
const supabase = createClient();

const TopUpModal = dynamic(() => import("@/components/ui/TopUpModal"), { ssr: false });
const ArtworkEditor = dynamic(() => import("@/components/workspace/artwork-editor/ArtworkEditor"), { ssr: false });

function clearDriveExportStatus(project) {
  return {
    ...project,
    google_drive_folder_id: null,
    google_drive_folder_url: null,
    google_drive_exported_at: null,
    google_drive_export_signature: null,
  };
}

function normalizeProjectForWorkspace(project) {
  if (!project) return project;
  return {
    ...project,
    generated_image_url: project.generated_image_url === "REFUNDED" ? null : project.generated_image_url,
  };
}

export default function Workspace({ pairedSide, renderPairActions } = {}) {
  const router = useAppRouter();
  const params = useParams();
  const entryProjectId = pairedSide?.projectId || params.id;
  const isPairedView = Boolean(pairedSide);
  const projectId = entryProjectId;
  const [workspaceError, setWorkspaceError] = useState("");
  const [openAttempt, setOpenAttempt] = useState(0);
  const automaticTraceState = pairedSide?.finishStage || null;
  const pairedUpscaledUrl = pairedSide?.project?.upscaled_image_url;
  const pairedSvgUrl = pairedSide?.project?.svg_url;
  const isMobileDevice = useIsMobileDevice();

  // ─── Core State ───────────────────────────────────────────────────────────
  const [project, setProject] = useState(null);
  useProjectOpeningReady(project?.id === entryProjectId || Boolean(workspaceError));
  const [user, setUser] = useState(null);
  const [userCredits, setUserCredits] = useState(null);
  const [activeTool, setActiveTool] = useState("pointer");

  // ─── Modal State ──────────────────────────────────────────────────────────
  const [showCropModal, setShowCropModal] = useState(false);
  const extendGuide = useRef(null);
  const [comparison, setComparison] = useState("closed");
  const openCompare = useCallback(() => setComparison("open"), []);
  const [showPalettePreview, setShowPalettePreview] = useState(false);
  const [showPaletteNudge, setShowPaletteNudge] = useState(false);
  // Set when a generation finishes; converted into the visible nudge once the
  // comparison is closed.
  const [, setPaletteNudgeQueued] = useState(false);
  const paletteNudgeRef = useRef(null);
  const [showNoCreditsModal, setShowNoCreditsModal] = useState(false);
  const [requiredCredits, setRequiredCredits] = useState(1);
  const { settingsOpen, closeSettings, openSettings, closeButtonRef } = useSettingsPanel();
  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [reduceTraceMotion, setReduceTraceMotion] = useState(() => {
    try {
      return typeof window !== "undefined" && localStorage.getItem("garment-reduced-motion") === "true";
    } catch {
      return false;
    }
  });
  const updateTraceMotion = useCallback(reduce => {
    setReduceTraceMotion(reduce);
    try {
      localStorage.setItem("garment-reduced-motion", String(reduce));
    } catch {
      // The preference still works for this session when storage is blocked.
    }
  }, []);
  const [isSavingCrop, setIsSavingCrop] = useState(false);
  const [showArtworkEditor, setShowArtworkEditor] = useState(false);
  const refreshEditCredits = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const { data } = await supabase.from("profiles").select("credits").eq("id", session.user.id).single();
    if (data) setUserCredits(data.credits);
  }, []);
  const artworkEditing = useArtworkEdits({ project, supabase, onProject: setProject, onCreditsChanged: refreshEditCredits });
  const closeArtworkEditor = useCallback(() => setShowArtworkEditor(false), []);

  // ─── Hooks ────────────────────────────────────────────────────────────────
  const {

    traceState, nodeErrors, clearTraceErrors, consoleRef,
    logToConsole, handleExecuteTrace,
  } = useTraceExecution({
    project,
    setProject,
    userCredits,
    setUserCredits,
    supabase,
    onNoCredits: (cost) => { setRequiredCredits(cost); setShowNoCreditsModal(true); },
  });

  // ─── Data Fetching ────────────────────────────────────────────────────────
  useEffect(() => {
    if (isMobileDevice !== false) return;
    if (!entryProjectId) return;
    setComparison("closed");
    setWorkspaceError("");
    let active = true;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    const fetchData = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!active) return;
        if (session) {
          setUser(session.user);
          analytics.authSession(session.user, { source: "workspace" });
        }

        const { data: projData, error: projError } = await supabase
          .from("projects").select("*").eq("id", entryProjectId).abortSignal(signal).single();

        if (!active) return;
        if (projError || !projData) {
          setWorkspaceError(!projError || projError.code === "PGRST116"
            ? "This project is unavailable or has expired."
            : "Couldn’t open this project. Try again.");
          return;
        }
        if (projData.garment_pair_role === "pair") {
          router.replace(`/garment-pair/${entryProjectId}`);
          return;
        }
        if (!isPairedView && ["front", "back"].includes(projData.garment_pair_role)) {
          if (!session) throw new Error("Sign in to open this Front + Back project.");
          const response = await fetch(`/api/garment-pair?sideId=${encodeURIComponent(entryProjectId)}`, {
            headers: { Authorization: `Bearer ${session.access_token}` },
            signal,
          });
          if (!active) return;
          if (!response.ok) throw new Error("Could not open this Front + Back project.");
          const { pairId } = await response.json();
          if (!pairId) throw new Error("Could not find the linked Front + Back project.");
          if (active) router.replace(`/garment-pair/${encodeURIComponent(pairId)}?side=${projData.garment_pair_role}`);
          return;
        }
        const normalizedProject = normalizeProjectForWorkspace(projData);
        setProject(normalizedProject);
        // Crop uploads retain their timestamped filename in the persisted source URL.
        const savedCrop = isGarmentProject(normalizedProject) &&
          /(?:^|[/_-])crop_\d+\.(?:jpe?g|png|webp)$/i.test(normalizedProject.original_image_url?.split(/[?#]/, 1)[0] || "");
        setShowCropModal(!savedCrop && !normalizedProject.generated_image_url && !canCompareArtwork(normalizedProject) && !projData.garment_pair_role);

        if (session?.user) {
          const { data: profile } = await supabase
            .from("profiles").select("credits").eq("id", session.user.id).single();
          if (active && profile) {
            setUserCredits(profile.credits);
          }
        }
      } catch (err) {
        if (!active) return;
        setWorkspaceError("Couldn’t open this project. Try again.");
        console.error("[Workspace] Data fetch error:", err);
        analytics.error(err, { area: "workspace_fetch", project_id: entryProjectId });
      }
    };
    fetchData();
    return () => { active = false; controller.abort(); };
  }, [isMobileDevice, entryProjectId, router, isPairedView, openAttempt]);

  useEffect(() => {
    if (!pairedUpscaledUrl && !pairedSvgUrl) return;
    setProject(previous => previous?.id === entryProjectId ? {
      ...previous,
      upscaled_image_url: pairedUpscaledUrl || previous.upscaled_image_url,
      svg_url: pairedSvgUrl || previous.svg_url,
    } : previous);
  }, [entryProjectId, project?.id, pairedUpscaledUrl, pairedSvgUrl]);

  // Front + Back jobs finish via polling. Only review the side that was
  // actually processing in this workspace, never a saved side on first load.
  const finishingSide = useRef(null);
  useEffect(() => {
    if (automaticTraceState) {
      finishingSide.current = entryProjectId;
    } else if (finishingSide.current) {
      if (finishingSide.current === entryProjectId && pairedSvgUrl && !pairedSide?.finishFailed) {
        setComparison("waiting");
      }
      finishingSide.current = null;
    }
  }, [automaticTraceState, entryProjectId, pairedSvgUrl, pairedSide?.finishFailed]);

  // ─── Download Handlers ────────────────────────────────────────────────────
  const forceDownload = useCallback(async (url, filename) => {
    const link = document.createElement("a");
    const downloadUrl = new URL(url, window.location.origin);
    downloadUrl.searchParams.set("download", filename);
    link.href = downloadUrl.toString();
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, []);

  const handleDownloadSvg = useCallback(async () => {
    if (!project?.svg_url) return;
    const proxyUrl = `/api/proxy?url=${encodeURIComponent(project.svg_url)}`;
    await forceDownload(proxyUrl, `DesaynClaw_${project.name}_Vector.svg`);
    analytics.downloadSvg({ project_id: project.id, trace_type: project.trace_type, source: "workspace" });
  }, [project, forceDownload]);

  const handleDownloadPsd = () => exportGarmentPsd(project.svg_url, project.name);

  const handleApplyEditedSvg = useCallback(async (svgText) => {
    if (!project?.id || !svgText) return;

    logToConsole("[System] Saving edited SVG to workspace...");

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please log in again before saving.");

      // Upload straight to R2 and hand save-asset a URL. Sending the SVG as
      // base64 in the request body 413s on the platform's ~4.5MB cap for any
      // detailed vector — the same failure already fixed for /api/trace step 1.
      const svgBlob = new Blob([svgText], { type: "image/svg+xml" });

      const urlRes = await fetch("/api/svg-upload-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          projectId: project.id, fileSize: svgBlob.size,
          purpose: isGarmentProject(project) ? "garment-palette" : undefined,
        }),
      });
      const urlData = await safeJson(urlRes, "Could not prepare the upload");
      if (!urlRes.ok || !urlData.uploadUrl) {
        throw new Error(urlData.error || "Could not prepare the upload");
      }

      const putRes = await fetch(urlData.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "image/svg+xml" },
        body: svgBlob,
      });
      if (!putRes.ok) throw new Error("Failed to upload the edited SVG");

      const res = await fetch("/api/save-asset", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          projectId: project.id,
          step: 3,
          mimeType: "image/svg+xml",
          fileUrl: urlData.publicUrl,
        }),
      });

      const data = await safeJson(res, "Failed to apply edited SVG");
      if (!res.ok) throw new Error(data.error || "Failed to apply edited SVG");
      setProject(prev => prev ? ({
        ...clearDriveExportStatus(prev),
        svg_url: data.url,
        zip_url: null,
        zip_signature: null,
        zip_generated_at: null,
      }) : prev);
      setShowPalettePreview(false);
      logToConsole("[Success] Edited SVG applied to workspace.", "success");
      return data.url;
    } catch (err) {
      logToConsole(`[Error] Failed to apply edited SVG: ${err.message}`, "error");
      throw err;
    }
  }, [project?.id, logToConsole]);

  const applyDriveExportResult = useCallback((data) => {
    setProject(prev => prev ? ({
      ...prev,
      google_drive_folder_id: data.folderId || prev.google_drive_folder_id || null,
      google_drive_folder_url: data.folderUrl || prev.google_drive_folder_url || null,
      google_drive_exported_at: data.alreadySaved ? prev.google_drive_exported_at : new Date().toISOString(),
      google_drive_export_signature: data.exportSignature || prev.google_drive_export_signature || null,
    }) : prev);
  }, []);

  const handleSaveToDrive = useCallback(async () => {
    if (!project?.id) return null;
    const data = await saveProjectToGoogleDrive(project.id);
    applyDriveExportResult(data);
    logToConsole(
      data.alreadySaved
        ? "[System] Google Drive export already exists for this project."
        : `[Success] Saved ${data.files?.length || 0} file(s) to Google Drive.`,
      data.alreadySaved ? "info" : "success"
    );
    return data;
  }, [project?.id, applyDriveExportResult, logToConsole]);

  const handleDownloadAll = useCallback(async () => {
    if (!project) return;
    logToConsole("[System] Preparing ZIP...");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Unauthorized");

      const res = await fetch("/api/prepare-zip", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ projectId: project.id }),
      });
      const data = await safeJson(res, "Failed to prepare ZIP");
      if (!res.ok) throw new Error(data.error || "Failed to prepare ZIP");

      await forceDownload(
        `/api/proxy?url=${encodeURIComponent(data.zipUrl)}`,
        data.fileName || `DesaynClaw_${project.name}_AllFiles.zip`
      );
      await new Promise(resolve => setTimeout(resolve, 1500));
      logToConsole(data.cached ? "[Success] Cached ZIP download started!" : "[Success] ZIP prepared and download started!", "success");
    } catch (err) {
      analytics.error(err, { area: "zip_download", project_id: project.id });
      logToConsole(`[Error] Failed to zip: ${err.message}`, "error");
      throw err;
    }
  }, [project, logToConsole, forceDownload]);

  // ─── Trace Execution Wrapper ──────────────────────────────────────────────
  const onExecuteTrace = useCallback(async (vectorColors, svgEngine, resolution, sideExtension) => {
    setComparison("closed");
    const result = await handleExecuteTrace(vectorColors, svgEngine, resolution, sideExtension);
    if (result?.success) {
      setComparison(isGarmentProject(project) || project.trace_type === "logo" ? "waiting" : "open");
      // Hold the Palette Studio nudge until the comparison is dismissed, so the
      // two don't fight for attention on top of each other.
      setPaletteNudgeQueued(true);
    }
  }, [handleExecuteTrace, project]);

  const handleCloseCompare = useCallback(() => {
    setComparison("closed");
    setPaletteNudgeQueued(queued => {
      if (queued) setShowPaletteNudge(true);
      return false;
    });
  }, []);

  useEffect(() => {
    if (!showPaletteNudge) return;
    const timer = window.setTimeout(() => setShowPaletteNudge(false), 14000);
    return () => window.clearTimeout(timer);
  }, [showPaletteNudge]);

  // Pin the nudge to the actual Palette Preview button. It used to sit at fixed
  // right/bottom offsets, which drifted away from the button whenever the panel
  // layout, viewport, or scroll position changed.
  useEffect(() => {
    if (!showPaletteNudge || !project?.svg_url) return undefined;

    let frame = null;
    const place = () => {
      frame = null;
      const nudge = paletteNudgeRef.current;
      const anchor = document.querySelector('[data-palette-preview-anchor="true"]');
      if (!nudge || !anchor) return;

      const a = anchor.getBoundingClientRect();
      const n = nudge.getBoundingClientRect();
      if (!a.width || !a.height) { nudge.dataset.ready = "false"; return; }
      anchor.dataset.paletteNudgeTarget = "true";

      const { left, top, side, arrowY } = computeNudgePlacement({
        anchor: { left: a.left, right: a.right, top: a.top, height: a.height },
        nudge: { width: n.width, height: n.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        gap: 10,
      });

      nudge.style.left = `${left}px`;
      nudge.style.top = `${top}px`;
      nudge.dataset.arrow = side;
      nudge.style.setProperty("--nudge-arrow-y", `${arrowY}px`);
      nudge.dataset.ready = "true";
    };

    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(place);
    };

    place();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);

    const anchor = document.querySelector('[data-palette-preview-anchor="true"]');
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (observer && anchor) observer.observe(anchor);
    if (observer && paletteNudgeRef.current) observer.observe(paletteNudgeRef.current);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      observer?.disconnect();
      if (anchor) delete anchor.dataset.paletteNudgeTarget;
    };
  }, [showPaletteNudge, project?.svg_url]);

  const canRecropAfterDecline = !pairedSide && isGarmentProject(project) &&
    [AI_CONTENT_BLOCKED, GARMENT_MODERATION_PAUSED].includes(nodeErrors.step1?.code);

  // ─── Crop Handlers ────────────────────────────────────────────────────────
  const handleCropApplied = useCallback((publicUrl, errorMsg) => {
    if (errorMsg) {
      analytics.error(new Error(errorMsg), { area: "crop_save", project_id: project?.id });
      logToConsole(`[Error] Failed to save crop: ${errorMsg}`, "error");
    } else {
      clearTraceErrors();
      setProject(prev => ({
        ...clearDriveExportStatus(prev),
        original_image_url: publicUrl,
        generated_image_url: null,
        upscaled_image_url: null,
        svg_url: null,
        zip_url: null,
        zip_signature: null,
        zip_generated_at: null,
      }));
      logToConsole("[Success] Crop applied and saved! You can now re-trace.", "success");
    }
    setIsSavingCrop(false);
    setActiveTool("pointer");
  }, [clearTraceErrors, logToConsole, project?.id]);

  const handleLogin = useCallback(async () => {
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/api/auth/callback` },
    });
  }, []);

  // ─── Render ───────────────────────────────────────────────────────────────
  const displayedTraceState = automaticTraceState || traceState;
  const isBusy = displayedTraceState !== "idle" || isSavingCrop || artworkEditing.busy;
  const loadingPairSide = Boolean(pairedSide && project?.id !== projectId);
  const hasProject = !!project;
  const hasSvg = !!project?.svg_url;
  const waitingForReveal = comparison === "waiting" && hasSvg && !loadingPairSide &&
    !showPalettePreview && !showCropModal && !showArtworkEditor && !showShortcuts;
  const settingsRetracted = displayedTraceState !== "idle";
  const garmentWorkspace = isGarmentProject(project);
  const logoWorkspace = project?.trace_type === "logo";
  const workspaceTitle = pairedSide ? "Garment Extract · Front + Back"
    : garmentWorkspace || logoWorkspace ? getWorkspaceLabel(project.trace_type) : getWorkspaceTitle(project?.trace_type);
  const workspaceCommandBar = project ? (
    <WorkspaceCommandBar
      activeTool={activeTool}
      isBusy={isBusy}
      hasProject={hasProject}
      hasSvg={hasSvg}
      canCompare={canCompareArtwork(project) && !loadingPairSide}
      onSelectTool={setActiveTool}
      onOpenCrop={pairedSide ? undefined : () => setShowCropModal(true)}
      onOpenCompare={openCompare}
      onOpenPalettePreview={() => setShowPalettePreview(true)}
    />
  ) : null;

  if (isMobileDevice !== false) {
    return <DesktopWorkspaceRedirect isMobileDevice={isMobileDevice} />;
  }

  return (
    <>
      <StudioShell
        className={`garment-workspace-ui${garmentWorkspace ? " garment-extract" : logoWorkspace ? " logo-workspace" : ""}${pairedSide ? " garment-pair-workspace" : ""}`}
        title={workspaceTitle}
        credits={userCredits}
        onHome={() => router.push("/")}
        onCreditsClick={() => setShowTopUpModal(true)}
        onShortcuts={() => setShowShortcuts(true)}
        statusLeft={project?.svg_url ? (
          <>
            <CheckCircle2 size={12} color="#4ade80" />
            <span style={{ color: "#4ade80" }}>Vectorization complete</span>
            <small>Clean shapes, optimized paths, and high quality output.</small>
          </>
        ) : project ? (
          <span>{displayedTraceState !== "idle" ? "Processing trace..." : pairedSide?.finishFailed ? "Flat Extract ready · HD or SVG needs a retry" : pendingOutputLabel(project) || "Ready"}</span>
        ) : null}
        statusRight={(
          <>
            <button onClick={() => setShowShortcuts(true)}>Need help?</button>
            <span style={{ color: "#333" }}>·</span>
            <button>&gt; View Guide</button>
          </>
        )}
      >


      <main className="main-workspace" translate="no" style={{ padding: 0 }}>
        {/* Split View Workspace */}
        <div className="canvas-area" style={{ padding: 0 }}>
          {workspaceError ? (
            <WorkspaceOpenError message={workspaceError} onRetry={() => setOpenAttempt(value => value + 1)} onHome={() => router.push("/")} />
          ) : !project ? (
            <div className="empty-state">
              <h3>Loading Document...</h3>
            </div>
          ) : (
            <div key={project.id} className={pairedSide ? pairStyles.sideCanvasIn : undefined} style={{ height: "100%", width: "100%" }}>
            <SplitViewCanvas
              project={project}
              traceState={displayedTraceState}
              reduceTraceMotion={reduceTraceMotion}
              onResultRevealed={waitingForReveal ? openCompare : undefined}
              nodeErrors={nodeErrors}
              onRecrop={canRecropAfterDecline && !isBusy ? () => setShowCropModal(true) : undefined}
              commandBar={workspaceCommandBar}
            />
            </div>
          )}
        </div>

        {/* Right Properties Panel */}
        <div
          className="garment-settings-dock"
          aria-label={pairedSide ? "AI Trace Settings" : undefined}
          data-retracted={settingsRetracted ? "true" : undefined}
          data-closed={!settingsOpen ? "true" : undefined}
        >
        <div className="garment-settings-content" inert={settingsRetracted || !settingsOpen}>
        <PropertiesPanel
          project={project}
          traceState={displayedTraceState}
          isSavingCrop={isSavingCrop}
          isEditingArtwork={artworkEditing.busy}
          artworkEditingEnabled={artworkEditing.enabled}
          onOpenArtworkEditor={async () => { if (await artworkEditing.prepareOpen()) setShowArtworkEditor(true); else logToConsole("[Error] Could not refresh the artwork editor. Please try opening it again.", "error"); }}
          userCredits={userCredits}
          consoleRef={consoleRef}
          onExecuteTrace={onExecuteTrace}
          onReplayExtend={() => extendGuide.current?.replay()}
          reviewCrop={canRecropAfterDecline}
          onDownloadSvg={handleDownloadSvg}
          onDownloadPsd={isGarmentProject(project) ? handleDownloadPsd : undefined}
          onSaveToDrive={handleSaveToDrive}
          onDownloadAll={handleDownloadAll}
          onOpenCompare={openCompare}
          comparisonOpen={comparison === "open"}
          onCloseCompare={handleCloseCompare}
          onOpenPalettePreview={() => {
            setComparison("closed");
            setPaletteNudgeQueued(false);
            setShowPaletteNudge(false);
            setShowPalettePreview(true);
          }}
          onOpenCrop={pairedSide ? undefined : () => setShowCropModal(true)}
          onOpenTopUp={() => setShowTopUpModal(true)}
          onClose={closeSettings}
          closeButtonRef={closeButtonRef}
          primaryAction={renderPairActions?.(traceState !== "idle" || isSavingCrop || artworkEditing.busy || loadingPairSide)}
          readOnly={loadingPairSide}
          compact={Boolean(pairedSide)}
        />
        </div>
        {!settingsOpen && (
          <div className="garment-settings-rail">
            <ImageToolSettingsToggle title="AI Trace Settings" onOpen={openSettings} />
          </div>
        )}
        </div>
      </main>

      {showArtworkEditor && artworkEditing.enabled && isCompleteDesignProject(project) && project?.generated_image_url && <ArtworkEditor key={`${project.id}:${project.artwork_revision || 0}:${project.generated_image_url}`} project={project} userId={user?.id} editing={artworkEditing} onClose={closeArtworkEditor} />}

      {showPaletteNudge && project?.svg_url && (
        <div className="palette-ready-nudge" ref={paletteNudgeRef} role="status" aria-live="polite">
          <div className="palette-ready-copy">
            <span className="palette-ready-icon" aria-hidden="true">
              <Palette size={14} />
            </span>
            <div>
              <strong>Your SVG palette is ready</strong>
              <span>Refine colors and merge paths.</span>
            </div>
          </div>
          <button
            type="button"
            className="palette-ready-action"
            onClick={() => {
              setShowPaletteNudge(false);
              setShowPalettePreview(true);
            }}
          >
            Open Palette Studio <ArrowUpRight size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="palette-ready-close"
            onClick={() => setShowPaletteNudge(false)}
            aria-label="Dismiss Palette Studio ready notice"
          >
            <X size={14} />
          </button>
        </div>
      )}

      </StudioShell>

      {/* ─── Modals ─────────────────────────────────────────────────────────── */}
      {!pairedSide && !project?.garment_pair_role && isGarmentProject(project) && <WorkspaceVideoGuide
        key={`extend-${project.id}`}
        ref={extendGuide}
        guideId="garment-extend-sides"
        title="Extend sides"
        lead="Fit a wider panel without stretching your design."
        description="Before Auto-Trace, choose Extend sides in AI Trace Settings. Adding 15% on each side makes the print 30% wider. Check the new edges before printing."
        video="/video_marketing/garment-extend-sides.mp4"
        aspectRatio="4 / 3"
        everyOpen
        blocked={showCropModal || isBusy}
        nextGuide={{
          title: "Export as PSD",
          lead: "Take your garment artwork into Photoshop.",
          description: "Once your SVG is ready, choose Export as PSD to download a Photoshop file with editable shape layers.",
          video: "/video_marketing/garment-psd.mp4",
          aspectRatio: "1920 / 1034",
        }}
      />}
      <CropModal
        show={showCropModal}
        project={project}
        supabase={supabase}
        onClose={() => { setShowCropModal(false); setActiveTool("pointer"); }}
        onCropApplied={handleCropApplied}
        onVersionCreated={id => router.push(`/workspace/${encodeURIComponent(id)}`)}
        cropRecovery={canRecropAfterDecline}
        onLoginRequired={handleLogin}
      />

      <PalettePreviewModal
        show={showPalettePreview && Boolean(project?.svg_url)}
        project={project}
        onClose={() => setShowPalettePreview(false)}
        onCompare={() => {
          setShowPalettePreview(false);
          openCompare();
        }}
        onDownloadAll={handleDownloadAll}
        onDownloadSvg={handleDownloadSvg}
        onApplyEditedSvg={handleApplyEditedSvg}
      />

      <NoCreditsModal
        show={showNoCreditsModal}
        credits={userCredits}
        requiredCredits={requiredCredits}
        onClose={() => setShowNoCreditsModal(false)}
        onTopUp={() => setShowTopUpModal(true)}
      />

      {showTopUpModal && (
        <TopUpModal
          show={showTopUpModal}
          user={user}
          supabase={supabase}
          onClose={() => setShowTopUpModal(false)}
        />
      )}

      <ShortcutsModal
        show={showShortcuts}
        reduceTraceMotion={reduceTraceMotion}
        onTraceMotionChange={garmentWorkspace || logoWorkspace ? updateTraceMotion : undefined}
        onClose={() => setShowShortcuts(false)}
      />

    </>
  );
}
