"use client";

import ThemedDisclosure from "@/components/icons/ThemedDisclosure";
import ThemedSelect from "@/components/icons/ThemedSelect";
import { useProjectOpeningReady } from "@/hooks/useProjectOpening";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { createClient } from "@/utils/supabase/client";
import StudioShell from "@/components/shared/StudioShell";
import ExtractionProgress from "./ExtractionProgress";
import ExtractionTrace, { SourceGlow, TraceImage, useLayerReveal } from "./ExtractionTrace";
import ExtractionActions from "./ExtractionActions";
import ExtractionIntro from "./ExtractionIntro";
import WorkspaceNotice from "./WorkspaceNotice";
import ExtractionReview from "./ExtractionReview";
import LayerInspector from "./LayerInspector";
import MaskEditor from "./MaskEditor";
import { uploadDesignFile } from "./upload";
import { selectVariant } from "@/lib/designExtractVariants";
import useEditorShortcuts from "./useEditorShortcuts";
import { artworkBounds, boardElementBounds, canvasFitHeight, layerBounds, frameArtwork, scaleLayerFromCorner } from "./editorGeometry";
import useCanvasNavigation from "./useCanvasNavigation";
import useOpeningFrame from "./useOpeningFrame";
import { bakeLayerColor, layerColorFilter } from "@/lib/designLayerColor";
import { arrangeOverview } from "@/lib/designExtractLayout";
import { designPsdLimit } from "@/lib/designExtractExportPolicy";
import { editorSeed, fetchDesignProject, designRequest, cacheDesignProject, forgetDesignProject, rememberDesignEdits, recoverDesignEdits } from "./projectClient";
import { validateEdits } from "@/lib/designExtract";
import { CircleNotchIcon as Loader2, FileZipIcon } from "@/components/icons";



import { StackIcon as Layers3, SquaresFourIcon as LayoutGrid, SquaresFourIcon as Combine, ArrowUUpLeftIcon as Undo2, ArrowUUpRightIcon as Redo2, FloppyDiskIcon as Save, MinusIcon as Minus, PlusIcon as Plus, ScanIcon as Scan, ArrowCounterClockwiseIcon as RotateCcw, DownloadIcon as Download, EyeIcon as Eye, EyeSlashIcon as EyeOff, MagnifyingGlassIcon as Search, CrosshairSimpleIcon as Focus, KeyboardIcon as Keyboard, SparkleIcon as Sparkles } from "@/components/icons";
import styles from "./designExtract.module.css";
import { layerVisible, alreadyUpscaled } from "@/lib/designLayerTypes";
import { layerUpscaleAvailability } from "@/lib/designExtractUpscalePolicy";

const activeStatuses = ["submitting", "queued", "processing", "saving", "ready"];
const operationLabels = { submitting: "Checking submission", queued: "Waiting in queue", processing: "Extracting layers", saving: "Saving generated layers", ready: "Ready to review" };
function layerSaveMessage(error) {
  return error.status === 409
    ? "This project changed elsewhere. Your edits are still open."
    : "Couldn’t save your changes. Your edits are still here. Try again.";
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function finishCache(data) {
  if (!data?.finishSummary) return null;
  const { layerIds, allowance } = data.finishSummary;
  return {
    projectId: data.project.id, revision: data.project.revision,
    layers: new Map(layerIds.map(id => [id, allowance])),
  };
}

export default function DesignExtract({ projectId }) {
  const router = useRouter();
  const seed = useRef(editorSeed(projectId));
  const [referencePreview, setReferencePreview] = useState(seed.current?.thumbnailUrl || null);
  const [access, setAccess] = useState(seed.current && !seed.current.preview && seed.current.billing ? "allowed" : "checking");
  useProjectOpeningReady(access !== "checking");
  const [project, setProject] = useState(seed.current?.project || { id: projectId, source_url: null, manifest: { width: 240, height: 320, layers: [] } });
  const [openingPlaceholder, setOpeningPlaceholder] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [layers, setLayers] = useState(seed.current?.project.manifest.layers || []);
  const [job, setJob] = useState(seed.current?.job || null);
  const [pricing, setPricing] = useState(seed.current?.billing || null);
  const [qualityPilot, setQualityPilot] = useState(Boolean(seed.current?.qualityPilot));
  const [qualityReview, setQualityReview] = useState(Boolean(seed.current?.qualityReview));
  const [guidedCutouts, setGuidedCutouts] = useState(Boolean(seed.current?.guidedCutouts));
  const [nanoExtraction, setNanoExtraction] = useState(Boolean(seed.current?.nanoExtraction));
  const [acceptedExtraction, setAcceptedExtraction] = useState(Boolean(seed.current?.extractionComplete));
  const [canReconcile, setCanReconcile] = useState(Boolean(seed.current?.canReconcile));
  const automaticExtraction = guidedCutouts || nanoExtraction;
  const [extractionMode, setExtractionMode] = useState("review");
  const [reviewDraft, setReviewDraft] = useState(null);
  const [reviewBackground, setReviewBackground] = useState("dark");
  const [selected, setSelected] = useState(null);
  const [reviewSelected, setReviewSelected] = useState(null);
  const [layerQuery, setLayerQuery] = useState("");
  const [layerFilter, setLayerFilter] = useState("all");
  const [view, setView] = useState("layout");
  const [busy, setBusy] = useState(false);
  const [startingExtraction, setStartingExtraction] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(null);
  const [layersPanelPreference, setLayersPanelPreference] = useState(null);
  const [error, setError] = useState("");
  const [dismissedFailure, setDismissedFailure] = useState(null);
  const [maskEditing, setMaskEditing] = useState(false);
  const [versions, setVersions] = useState({});
  const [compare, setCompare] = useState(false), [comparison, setComparison] = useState(50);
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => { setReducedMotion(localStorage.getItem("design-extract-reduced-motion") === "true"); }, []);
  const [requestId, setRequestId] = useState("");
  const [vectorizing, setVectorizing] = useState(null);
  const [upscaling, setUpscaling] = useState(null);
  const [removingBackground, setRemovingBackground] = useState(null);
  const [finishOffer, setFinishOffer] = useState(null);
  const [finishAllowances, setFinishAllowances] = useState(() => finishCache(seed.current));
  const finishDialog = useRef(null);
  useEffect(() => {
    const dialog = finishDialog.current;
    if (finishOffer && dialog && !dialog.open) dialog.showModal();
  }, [finishOffer]);
  const [historyVersion, setHistoryVersion] = useState(0);
  const history = useRef({ past: [], future: [] });
  const remote = useRef(seed.current && !seed.current.preview ? seed.current.project : null);
  const saved = useRef(seed.current && !seed.current.preview ? JSON.stringify(seed.current.project.manifest.layers) : "");
  const savingEdits = useRef(null);
  const leaving = useRef(false);
  const [saveError, setSaveError] = useState(null);
  const drag = useRef(null);
  const worker = useRef(null);
  const exportAbort = useRef(null);
  const backgroundAbort = useRef(null);
  const stage = useRef(null);
  const board = useRef(null);
  const startGuide = useRef(null);
  const framedReview = useRef(null);
  const shortcuts = useRef(null);
  const operationPending = Boolean(job && activeStatuses.includes(job.status));
  const autoSavingLayers = job?.status === "ready" && (job.autoAccept || job.kind === "refine" || job.kind === "extract" && !job.qualityReview && !job.automaticSeparation);
  const reviewing = job?.status === "ready" && !autoSavingLayers;
  const pilotReview = reviewing && job.qualityReview;
  const showingFailure = job?.status === "failed" && dismissedFailure !== job.id;
  const recordedRecoveryId = job?.recordedDecompositionJobId || job?.recordedBackgroundJobId || job?.recordedCutoutJobId;
  const awaitingDispatch = job?.status === "submitting" && (job.preparingPilot || (!job.qualityPilot && !job.guided && (job.billing_state === "held" && job.charge_amount > 0 || job.processor === "workflow") && !job.dispatch_started_at && !job.request_id));
  const recoveryView = showingFailure || job?.status === "submitting" && !awaitingDispatch;
  const previewing = reviewing || autoSavingLayers || job?.status === "saving" && Boolean(job.result?.layers?.length);
  const draftId = pilotReview && reviewDraft?.job.id === job.id ? reviewDraft.draftId : null;
  const reviewResult = draftId ? reviewDraft.job.result : job?.result;
  const replacesSavedLayers = Boolean(reviewResult?.replaceExtraction && layers.length);
  const refinedWorkspace = project?.manifest.workspaceMode === "refine";
  const extractionComplete = Boolean(acceptedExtraction || project?.manifest.extractionComplete ||
    project?.manifest.layers.length || layers.length || job?.kind === "extract" && job.status === "accepted");
  const canRefine = Number.isInteger(pricing?.prices?.refine);
  const awaitingRefinementSettlement = job?.kind === "refine" && ["ready", "failed"].includes(job.status) && job.billing_state === "held";
  useEffect(() => {
    if (!refinedWorkspace) return;
    const previous = document.title;
    const title = "Design Refined — DesaynClaw";
    document.title = title;
    return () => { if (document.title === title) document.title = previous; };
  }, [refinedWorkspace]);
  const savedOptionsAvailable = refinedWorkspace && job?.status === "accepted" && job.kind === "refine" &&
    project.manifest.latestRefinementBatchId !== job.id && job.result?.layers?.some(option => !layers.some(layer => layer.id === option.id));
  const comparisonLayer = refinedWorkspace && compare ? layers.find(layer => layer.id === selected) || layers.find(layer => layerVisible(layer, "composition")) || layers[0] : null;
  const canvasLayers = comparisonLayer ? [comparisonLayer] : previewing ? (reviewResult?.layers || []).map(layer => selectVariant(layer, versions[layer.id])) : layers;
  const selection = reviewing ? null : layers.find(layer => layer.id === selected);
  const focusedLayer = previewing ? canvasLayers.find(layer => layer.id === reviewSelected) : selection;
  const editingLayer = pilotReview ? focusedLayer : selection;
  const filteredLayers = [...layers].reverse().filter(layer => layer.name.toLowerCase().includes(layerQuery.trim().toLowerCase()) && (layerFilter === "all" || (layerFilter === "visible" ? layerVisible(layer,view) : !layerVisible(layer,view))));
  const layerListViewport = useRef(null);
  const processing = startingExtraction || awaitingDispatch || autoSavingLayers || Boolean(job && ["queued", "processing", "saving"].includes(job.status));
  const layersPanelRequired = recoveryView || reviewing;
  const layersPanelOpen = !processing && (layersPanelRequired || (layersPanelPreference ?? (layers.length > 0 && (!nanoExtraction || job?.status === "accepted"))));
  const enhancementItems = job?.status === "saving" ? job.result?.enhancement?.items : null;
  const enhancingLayerId = enhancementItems?.find(item => !["done", "failed", "uncertain", "skipped"].includes(item.status))?.layerId;
  const targetLayerId = startingExtraction ? null : enhancingLayerId || job?.layer_id || (job?.kind === "split" ? selected : null);
  const finishingLayerId = upscaling || removingBackground;
  const sourceProcessing = processing && !targetLayerId;
  const enhancing = Boolean(enhancementItems?.length);
  const enhancementFinished = enhancementItems?.filter(item => ["done", "failed", "uncertain", "skipped"].includes(item.status)).length || 0;
  const enhancementProgress = enhancing ? `${enhancementFinished} of ${enhancementItems.length} layers finished` : null;
  const progressStatus = startingExtraction || awaitingDispatch ? "starting" : job?.fillingBackground ? "filling" : job?.separatingTargets ? "processing" : enhancing ? "enhancing" : autoSavingLayers ? "saving" : job?.status;
  const progressPaused = Boolean(!startingExtraction && job?.pollingPaused);
  const connectionLabel = startingExtraction ? null : job?.syncStopped ? "Could not check request" : progressPaused ? "Waiting for connection" : job?.syncFailures ? "Reconnecting…" : null;
  const motionEnabled = !refinedWorkspace && !reducedMotion && view === "layout";
  const drawing = motionEnabled && !connectionLabel;
  const { revealing, shown, focus } = useLayerReveal({
    board, viewport: stage, projectId, enabled: motionEnabled, generating: sourceProcessing, paused: Boolean(connectionLabel),
    ready: !processing && canvasLayers.length > 0 && (reviewing || job?.status === "accepted" || !job),
  });
  const canvasLocked = revealing || (drawing && sourceProcessing);
  const showSourceGlow = (drawing && sourceProcessing) || (revealing && focus < 0 && shown === 0);
  const canNavigate = access === "allowed" && !canvasLocked;
  const saveBlocked = access !== "allowed" || busy || saving || operationPending || maskEditing;
  const disabled = saveBlocked || canvasLocked;
  const revealLayer = revealing && canvasLayers[focus];
  const maxZoom = pilotReview && focusedLayer ? Math.max(4, 1 / focusedLayer[view].scale) : 4;
  const deselectLayer = () => { setSelected(null); setReviewSelected(null); };
  const navigation = useCanvasNavigation(stage, canNavigate, drag, reducedMotion, maxZoom, () => {
    if (!maskEditing) deselectLayer();
  });
  const { camera, setCamera, setZoom } = navigation;
  const zoom = camera.zoom;
  // Fit the dashboard's seeded artwork before the first paint as well as
  // the complete document after loading. The camera must never expose its
  // default coordinates while the project request is pending.
  useOpeningFrame({
    enabled: (access === "checking" || access === "allowed") && !reviewing,
    frameKey: `${access}:${project.manifest.width}x${project.manifest.height}:${job?.id || "document"}:${sourceProcessing ? "generating" : job?.status === "accepted" ? "accepted" : previewing ? "preview" : "source"}`,
    viewport: stage, guide: startGuide, layers: sourceProcessing ? [] : canvasLayers,
    view: sourceProcessing ? "layout" : view, source: project.manifest, camera, setCamera,
  });
  const progressMessage = job?.status === "queued" ? "Your design is waiting in the AI queue. Processing will start when a worker is available." : job?.status === "processing" ? "AI is separating your design into layers. Keep this page open or return to this project later." : job?.status === "saving" ? "AI processing is complete. Saving the extracted layers for preview…" : job?.status === "submitting" ? "The request needs reconciliation. See the Layers panel for recovery options." : null;

  const api = useCallback(async (path, options) => {
    try { return await designRequest(path, options); }
    catch (error) {
      if ([401, 403].includes(error.status)) {
        exportAbort.current?.abort(); forgetDesignProject(projectId); setAccess("denied"); setLayers([]); setJob(null); setMaskEditing(false); setReviewDraft(null);
        setProject({ id: projectId, source_url: null, manifest: { width: 240, height: 320, layers: [] } });
      }
      throw error;
    }
  }, [projectId]);
  const finishLayerId = !previewing && focusedLayer?.kind !== "svg" ? focusedLayer?.id : null;
  const finishRevision = project?.revision;
  // Keep the last confirmed count visible while a new revision is checked.
  const allowanceCache = finishAllowances?.projectId === projectId ? finishAllowances : null;
  const finishAllowance = allowanceCache?.layers.get(finishLayerId);
  const allowanceReady = allowanceCache?.revision === finishRevision && finishAllowance !== undefined && finishAllowance?.state !== "held";
  useEffect(() => {
    if (access !== "allowed" || !finishLayerId || upscaling || vectorizing || allowanceReady) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    const query = new URLSearchParams({ layerId: finishLayerId });
    designRequest(`/${projectId}/finish?${query}`, { signal })
      .then(({ allowance, layerIds = [finishLayerId] }) => {
        if (!controller.signal.aborted) setFinishAllowances(previous => {
          const layers = new Map(previous?.projectId === projectId && previous.revision === finishRevision ? previous.layers : []);
          for (const id of layerIds) layers.set(id, allowance ?? null);
          return { projectId, revision: finishRevision, layers };
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFinishAllowances(previous => {
          const layers = new Map(previous?.projectId === projectId ? previous.layers : []);
          layers.set(finishLayerId, null);
          return { projectId, revision: null, layers };
        });
      });
    return () => controller.abort();
  }, [access, finishLayerId, finishRevision, projectId, upscaling, vectorizing, allowanceReady]);
  const updateProjectSettings = useCallback(data => {
    cacheDesignProject(data);
    if (data.finishSummary) setFinishAllowances(finishCache(data));
    if (data.billing) setPricing(data.billing);
    if (typeof data.qualityPilot === "boolean") setQualityPilot(data.qualityPilot);
    if (typeof data.qualityReview === "boolean") setQualityReview(data.qualityReview);
    if (typeof data.guidedCutouts === "boolean") setGuidedCutouts(data.guidedCutouts);
    if (typeof data.nanoExtraction === "boolean") setNanoExtraction(data.nanoExtraction);
    if (typeof data.extractionComplete === "boolean") setAcceptedExtraction(data.extractionComplete);
    if (typeof data.canReconcile === "boolean") setCanReconcile(data.canReconcile);
  }, []);
  const load = useCallback((data, restoreEdits = false) => {
    updateProjectSettings(data);
    remote.current = data.project;
    saved.current = JSON.stringify(data.project.manifest.layers);
    let nextLayers = data.project.manifest.layers;
    const draft = restoreEdits ? recoverDesignEdits(data.project) : null;
    if (draft) {
      try { nextLayers = validateEdits({ layers: draft }, data.project.manifest).layers; } catch { /* Keep the saved document. */ }
    }
    setProject(data.project); setLayers(nextLayers); setJob(data.job || null);
  }, [updateProjectSettings]);
  useEffect(() => {
    let live = true;
    const placeholder = setTimeout(() => { if (live) setOpeningPlaceholder(true); }, 200);
    (async () => {
      try {
        const data = await fetchDesignProject(projectId, !seed.current || seed.current.preview || !seed.current.billing || reloadKey > 0);
        if (!live) return;
        load(data, true); setAccess("allowed"); setError(""); setOpeningPlaceholder(false);

      } catch (err) { if (live) { setAccess([401, 403, 404, 410].includes(err.status) ? "denied" : "unavailable"); setError(err.message); if ([401, 403, 404, 410].includes(err.status)) { setProject({ id: projectId, source_url: null, manifest: { width: 240, height: 320, layers: [] } }); setLayers([]); setJob(null); } } }
      finally { clearTimeout(placeholder); }
    })();
    return () => { live = false; clearTimeout(placeholder); backgroundAbort.current?.abort(); exportAbort.current?.abort(); worker.current?.terminate(); };
  }, [load, projectId, reloadKey]);
  useEffect(() => {
    const clear = () => { exportAbort.current?.abort(); forgetDesignProject(projectId); setAccess("denied"); setProject({ id: projectId, source_url: null, manifest: { width: 240, height: 320, layers: [] } }); setLayers([]); setJob(null); setMaskEditing(false); setReviewDraft(null); setError("Your session changed. Sign in and reopen this document."); };
    const { data: { subscription } } = createClient().auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || remote.current?.user_id && session?.user?.id && remote.current.user_id !== session.user.id) clear();
    });
    return () => subscription.unsubscribe();
  }, [projectId]);
  useEffect(() => {
    if (!project.expires_at) return;
    const remaining = Date.parse(project.expires_at) - Date.now();
    if (remaining > 2147483647) return;
    const timer = setTimeout(() => { exportAbort.current?.abort(); forgetDesignProject(projectId); setAccess("denied"); setLayers([]); setJob(null); setMaskEditing(false); setReviewDraft(null); setProject({ id: projectId, source_url: null, manifest: { width: 240, height: 320, layers: [] } }); setError("This project has expired."); }, Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [project.expires_at, projectId]);
  useEffect(() => {
    const offline = () => setJob(current => current && ["submitting", "queued", "processing", "saving"].includes(current.status) ? { ...current, pollingPaused: true } : current);
    const reconnect = () => {
      if (!navigator.onLine || document.visibilityState === "hidden") return;
      setJob(current => current && current.pollingPaused && !current.syncStopped
        ? { ...current, pollingPaused: false, syncFailures: 0 } : current);
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", reconnect);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", reconnect);
    };
  }, []);
  useEffect(() => {
    if (access !== "allowed" || !projectId || !job || (!awaitingDispatch && !autoSavingLayers && !awaitingRefinementSettlement && !(job.kind === "refine" && job.status === "submitting") && !["queued", "processing", "saving"].includes(job.status)) || job.pollingPaused || job.syncStopped) return;
    let live = true;
    const receive = data => {
      if (!live) return;
      if (data.project.revision !== remote.current?.revision) load(data);
      else { setJob(data.job ? { ...data.job, syncFailures: 0 } : null); updateProjectSettings(data); }
      setError("");
    };
    const refreshDelay = Math.max(Math.min(30000, 4000 * 2 ** (job.syncFailures || 0)), job.retryAfterMs || 0);
    const timer = setTimeout(async () => {
      try { receive(await api(`/${projectId}/sync`, { method: "POST" })); }
      catch (error) {
        if (!live) return;
        const terminal = [401, 403, 404, 410].includes(error.status);
        if (!terminal && navigator.onLine && error.status !== 429) {
          // An interrupted sync may have saved the result before its response was lost.
          const snapshot = await fetchDesignProject(projectId, true).catch(() => null);
          if (!live) return;
          if (snapshot && (snapshot.job?.id !== job.id || snapshot.job?.status !== job.status ||
              snapshot.project.revision !== remote.current?.revision)) {
            receive(snapshot);
            return;
          }
        }
        setJob(current => current?.id === job.id ? { ...current,
          syncFailures: Math.min(4, (current.syncFailures || 0) + 1),
          pollingPaused: !terminal && !navigator.onLine,
          syncStopped: terminal,
          retryAfterMs: Math.max(0, Math.min(error.retryAfterMs || (error.status === 429 ? 60000 : 0), 120000)),
        } : current);
        if (terminal) setError(error.message);
      }
    }, refreshDelay);
    return () => { live = false; clearTimeout(timer); };
  }, [api, projectId, job, access, load, updateProjectSettings, awaitingDispatch, autoSavingLayers, awaitingRefinementSettlement]);

  const persist = useCallback(async next => {
    while (savingEdits.current) await savingEdits.current;
    const serialized = JSON.stringify(next);
    if (!remote.current || saved.current === serialized) return;
    const revision = remote.current.revision;
    setSaving(true);
    const request = api(`/${projectId}`, { method: "PATCH", body: JSON.stringify({ revision, layers: next }) })
      .then(data => {
        remote.current = data.project;
        saved.current = serialized;
        setProject(data.project);
        cacheDesignProject(data);
      });
    savingEdits.current = request;
    try {
      await request;
    } finally {
      savingEdits.current = null;
      setSaving(false);
    }
  }, [api, projectId]);
  useLayoutEffect(() => {
    if (access !== "allowed" || !remote.current || drag.current) return;
    rememberDesignEdits(remote.current, saved.current === JSON.stringify(layers) ? null : layers);
  }, [access, layers, project, historyVersion]);
  const saveLayers = async destination => {
    if (leaving.current) return;
    if (access !== "allowed") {
      if (destination) router.push(destination);
      return;
    }
    leaving.current = Boolean(destination);
    setSaveError(null);
    try {
      await persist(layers);
      if (destination) router.push(destination);
    } catch (err) {
      setSaveError({ destination, message: layerSaveMessage(err) });
    } finally {
      leaving.current = false;
    }
  };
  useEffect(() => {
    if (!project || saveBlocked || error || saveError || drag.current || saved.current === JSON.stringify(layers)) return;
    const timer = setTimeout(() => persist(layers).catch(err => setSaveError({ message: layerSaveMessage(err) })), 1500);
    return () => clearTimeout(timer);
  }, [project, layers, saveBlocked, persist, error, saveError, historyVersion]);
  useEffect(() => {
    const warn = event => { if (access === "allowed" && remote.current && saved.current !== JSON.stringify(layers)) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [layers, access]);
  const change = next => {
    if (disabled) return;
    forgetDesignProject(projectId);
    history.current.past.push(layers); if (history.current.past.length > 40) history.current.past.shift();
    history.current.future = []; setLayers(next); setHistoryVersion(value => value + 1);
  };
  const update = patch => change(layers.map(layer => layer.id === selected ? { ...layer, ...patch } : layer));
  const travel = direction => {
    const from = direction === "undo" ? history.current.past : history.current.future;
    const to = direction === "undo" ? history.current.future : history.current.past;
    if (disabled || !from.length) return;
    forgetDesignProject(projectId);
    to.push(layers); setLayers(from.pop()); setHistoryVersion(value => value + 1);
  };
  const run = async callback => { setError(""); setBusy(true); try { await callback(); } catch (err) { if (err.name !== "AbortError") setError(err.message); } finally { setBusy(false); } };
  const start = kind => run(async () => {
    if (kind === "extract" && extractionComplete) return;
    if (kind === "refine") setCompare(false);
    setView("layout");
    setStartingExtraction(true);
    setLayersPanelPreference(null);
    try {
    await persist(layers);
    const mode = kind === "extract" ? automaticExtraction ? "automatic-white" : qualityReview ? extractionMode : undefined : undefined;
    const data = await api(`/${projectId}`, { method: "POST", body: JSON.stringify({ kind, ...(kind === "refine" && { revision: remote.current.revision }), layerId: null, extractionMode: mode, priceVersion: pricing?.priceVersion, acknowledgedClaws: pricing?.mode === "paid" ? pricing.prices[kind] : 0, idempotencyKey: crypto.randomUUID() }) });
    if (Number.isInteger(data.job?.creditsRemaining)) setPricing(current => current ? { ...current, balance: data.job.creditsRemaining } : current);
    if (data.job?.status === "failed") load(await fetchDesignProject(projectId, true));
    else setJob(data.job);
    setVersions({}); forgetDesignProject(projectId);
    } catch (error) {
      try { load(await fetchDesignProject(projectId, true)); } catch { /* Keep the current document if recovery is offline. */ }
      throw error;
    } finally { setStartingExtraction(false); }
  });
  const review = accept => run(async () => {
    const data = await api(`/${projectId}`, { method: "POST", body: JSON.stringify({ action: accept ? "accept" : "reject", jobId: job.id, versions, draftId, revision: remote.current.revision }) });
    setReviewDraft(null); setReviewBackground("dark");
    const acceptedId = accept && data.project.manifest.layers.some(layer => layer.id === reviewSelected) ? reviewSelected : null;
    load(data); history.current = { past: [], future: [] }; setSelected(acceptedId); setReviewSelected(null); setLayerQuery(""); setLayerFilter("all"); setHistoryVersion(value => value + 1);
  });
  const reviseReview = async (edit, details) => {
    const data = await api(`/${projectId}`, { method: "PATCH", body: JSON.stringify({ action: "quality-review", edit, jobId: job.id, draftId, revision: remote.current.revision, ...details }) });
    setReviewDraft(data);
    if (!data.job.result.layers.some(layer => layer.id === reviewSelected)) {
      const next = data.job.result.layers[0];
      setReviewSelected(next?.id || null);
      if (next) focusLayer(next);
    }
    return true;
  };
  const fetchAsset = async (layer, variant, format, signal, reviewVersion) => {
    const { data: { session } } = await createClient().auth.getSession();
    if (!session) throw new Error("Sign in to read artwork");
    const params = new URLSearchParams({ layer });
    if (variant) params.set("variant", variant);
    if (format) params.set("format", format);
    if (reviewVersion) params.set("review", reviewVersion);
    if (draftId && (variant || reviewVersion)) params.set("draft", draftId);
    const response = await fetch(`/api/design-extract/${projectId}/asset?${params}`, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(65000)]) : AbortSignal.timeout(65000), headers: { Authorization: `Bearer ${session.access_token}` } });
    if (!response.ok) throw new Error("Could not download the layer. Try again.");
    return response.blob();
  };
  const upscaleImage = acknowledgedClaws => run(async () => {
    if(!selection || selection.kind === "svg")return;
    if(alreadyUpscaled(selection))throw new Error("This image is already upscaled.");
    const availability = layerUpscaleAvailability(selection);
    if (!availability.plan) throw new Error(availability.reason);
    const layerId = selection.id;
    setUpscaling(layerId);
    frame(layerBounds(selection, view), 4);
    try {
      await persist(layers);
      const data=await api('/'+projectId+'/upscale',{method:'POST',body:JSON.stringify({layerId,revision:remote.current.revision,acknowledgedClaws})});
      setFinishAllowances(current => current && { ...current, revision: null });
      load({...data,job});setSelected(layerId);history.current={past:[],future:[]};setHistoryVersion(value=>value+1);
    } catch(error) {
      if (error.code === "DESIGN_FINISH_UNLOCK_REQUIRED" && !acknowledgedClaws) { setFinishOffer({ action: "upscale", layerId }); return; }
      try {load(await fetchDesignProject(projectId,true));} catch { /* Preserve the current document while offline. */ }
      throw error;
    } finally {
      if (acknowledgedClaws) await fetchDesignProject(projectId, true).then(updateProjectSettings).catch(() => {});
      setUpscaling(null);
    }
  });
  const removeBackground = () => run(async () => {
    if (!selection || selection.kind === "svg" || selection.locked || selection.backgroundRemoval) return;
    const layerId = selection.id;
    const controller = new AbortController();
    backgroundAbort.current = controller;
    setRemovingBackground(layerId);
    frame(layerBounds(selection, view), 4);
    try {
      await persist(layers);
      const body = JSON.stringify({ layerId, revision: remote.current.revision });
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        controller.signal.throwIfAborted();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(65_000)]);
        const data = await api(`/${projectId}/remove-background`, { method: "POST", body, signal });
        controller.signal.throwIfAborted();
        if (data.pending) {
          await new Promise(resolve => setTimeout(resolve, 3000));
          continue;
        }
        const cutout = data.project.manifest.layers.find(layer => layer.id === data.layerId);
        load({ ...data, job });
        setSelected(data.layerId);
        if (!layers.some(layer => layer.id === data.layerId)) {
          history.current = { past: [...history.current.past, layers], future: [] };
          setHistoryVersion(value => value + 1);
        }
        setLayerQuery("");
        setLayerFilter("all");
        setView("layout");
        requestAnimationFrame(() => {
          if (cutout) frame(layerBounds(cutout, "layout"), 2);
          layerListViewport.current?.scrollTo({ top: 0 });
        });
        return;
      }
      throw new Error("Background removal is still processing. Click Remove background again to check the same request.");
    } finally {
      if (backgroundAbort.current === controller) backgroundAbort.current = null;
      setRemovingBackground(null);
    }
  });
  const convertSvg = acknowledgedClaws => run(async () => {
    if (!selection) return;
    const layer = selection;
    if(layer.kind === "svg"){download(await fetchAsset(layer.id,null,"svg"), `${layer.name.replace(/[^a-zA-Z0-9_-]/g,"_")}.svg`);return;}
    setVectorizing(layer.id);
    try {
      await persist(layers);
      const data = await api(`/${projectId}/svg`, { method: "POST", body: JSON.stringify({ layerId: layer.id, attach: true, revision: remote.current.revision, acknowledgedClaws }) });
      setFinishAllowances(current => current && { ...current, revision: null });
      const before=layers;load({...data,job});setSelected(data.layerId);history.current={past:[...history.current.past,before],future:[]};setHistoryVersion(value=>value+1);setView("layout");
      const nextLayer=data.project.manifest.layers.find(item=>item.id===data.layerId);if(nextLayer&&stage.current){const p=nextLayer.layout;if(p.x*camera.zoom+camera.x<0||(p.x+nextLayer.width*p.scale)*camera.zoom+camera.x>stage.current.clientWidth-312)requestAnimationFrame(()=>frame(artworkBounds(data.project.manifest.layers,"layout",data.project.manifest),4));}
    } catch (error) {
      if (error.code === "DESIGN_FINISH_UNLOCK_REQUIRED" && !acknowledgedClaws) { setFinishOffer({ action: "svg", layerId: layer.id }); return; }
      throw error;
    } finally {
      if (acknowledgedClaws) await fetchDesignProject(projectId, true).then(updateProjectSettings).catch(() => {});
      setVectorizing(null);
    }
  });
  const exportFile = format => {
    if (exportAbort.current) return;
    return run(async () => {
    if (format === "psd") {
      const limit = designPsdLimit({ ...project.manifest, layers });
      if (limit) throw new Error(limit);
    }
    const controller = new AbortController(); exportAbort.current = controller;
    setExporting(format);
    try {
    if (format === "png" && previewing) {
      if (!focusedLayer) return;
      const blob = await fetchAsset(focusedLayer.id, null, null, controller.signal, versions[focusedLayer.id] || "current");
      download(blob, `${focusedLayer.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.png`);
      return;
    }
    await persist(layers);
    controller.signal.throwIfAborted();
    if (format === "png") {
      if (!selection) return;
      const blob = await fetchAsset(selected, null, null, controller.signal);
      const adjusted = selection.kind === "svg" ? blob : await bakeLayerColor(blob, selection.colorAdjustments);
      controller.signal.throwIfAborted();
      download(adjusted, `${selection.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.png`);
      return;
    }
    const files = [];
    let exportBytes = 0;
    for (const layer of layers) {
      const exportSvg = layer.kind === "svg" && (format === "zip" || layer.vector?.psdMode !== "raster");
      const file = await fetchAsset(layer.id, null, exportSvg ? "svg" : undefined, controller.signal);
      exportBytes += file.size;
      if (exportBytes > 256 * 1024 * 1024) throw new Error("This export exceeds browser memory limits. Download individual layers instead.");
      files.push(file);
    }
    const source = format === "psd" ? await fetchAsset("source", null, null, controller.signal) : null;
    if (exportBytes + (source?.size || 0) > 256 * 1024 * 1024) throw new Error("This export exceeds browser memory limits. Download individual layers instead.");
    controller.signal.throwIfAborted();
    await new Promise((resolve, reject) => {
      const exporter = new Worker(new URL("./export.worker.js", import.meta.url)); worker.current = exporter;
      let finished = false;
      const finish = (error, blob) => {
        if (finished) return; finished = true;
        clearTimeout(deadline); controller.signal.removeEventListener("abort", cancel);
        exporter.terminate(); if (worker.current === exporter) worker.current = null;
        if (error) reject(error); else { download(blob, `design-extract.${format}`); resolve(); }
      };
      const cancel = () => finish(new DOMException("Export cancelled", "AbortError"));
      const deadline = setTimeout(() => finish(new Error("Export timed out. Download individual layers or ZIP instead.")), 120000);
      controller.signal.addEventListener("abort", cancel, { once: true });
      exporter.onmessage = ({ data }) => finish(data.error ? new Error(data.error) : null, data.blob);
      exporter.onerror = () => finish(new Error("Export failed. Try PNG/ZIP for large projects."));
      try { exporter.postMessage({ format, manifest: { ...project.manifest, layers }, files, source }); }
      catch (error) { finish(error); }
    });
    } finally { if (exportAbort.current === controller) exportAbort.current = null; setExporting(null); }
    });
  };
  const frame = (bounds, maxZoom = view === "layout" ? 4 : 1) => {
    if (!stage.current) return;
    const inspectorWidth = stage.current.querySelector("[data-design-inspector]")?.getBoundingClientRect().width || 0;
    const next = frameArtwork(bounds, { width: Math.max(160, stage.current.clientWidth - (inspectorWidth ? inspectorWidth + 32 : 0)), height: canvasFitHeight(stage.current) }, maxZoom);
    if (next) setCamera(next);
  };
  const fit = () => { if (project) frame(artworkBounds(canvasLayers, view, project.manifest, [boardElementBounds(startGuide.current)])); };
  const toggleCompare = () => {
    if (!compare) frame({ x: 0, y: 0, width: project.manifest.width, height: project.manifest.height });
    setCompare(value => !value); setView("composition");
  };
  const detailView = () => {
    if (!stage.current) return;
    const bounds = compare || !focusedLayer ? { x: 0, y: 0, width: project.manifest.width, height: project.manifest.height } : layerBounds(focusedLayer, view);
    const detailZoom = compare || !focusedLayer ? 1 : Math.min(maxZoom, 1 / focusedLayer[view].scale);
    setCamera({ zoom: detailZoom, x: stage.current.clientWidth / 2 - (bounds.x + bounds.width / 2) * detailZoom, y: stage.current.clientHeight / 2 - (bounds.y + bounds.height / 2) * detailZoom });
  };
  const focusLayer = layer => { if (layer && layerVisible(layer,view)) frame(layerBounds(layer, view), 2); };
  const selectLayer = id => {
    if (maskEditing) return;
    setSelected(id);
    const target=layers.find(layer=>layer.id===id);
    if(target?.kind==='svg')requestAnimationFrame(()=>{if(!stage.current)return;const b=layerBounds(target,view),inspector=stage.current.querySelector('[data-design-inspector]');const freeWidth=stage.current.clientWidth-(inspector?inspector.getBoundingClientRect().width+32:0);if(b&&(b.x+b.width)*camera.zoom+camera.x>freeWidth)frame(artworkBounds(layers,view,project.manifest));});
    const viewport = layerListViewport.current;
    const row = viewport && [...viewport.querySelectorAll("[data-layer-row]")].find(element => element.dataset.layerRow === id);
    if (!row) return;
    const bounds = row.getBoundingClientRect(), listFrame = viewport.getBoundingClientRect();
    if (bounds.top < listFrame.top) viewport.scrollTop += bounds.top - listFrame.top;
    else if (bounds.bottom > listFrame.bottom) viewport.scrollTop += bounds.bottom - listFrame.bottom;
  };
  const deleteSelection = () => {
    if (!selection || selection.locked || disabled) return;
    change(layers.filter(layer => layer.id !== selected)); setSelected(null);
  };
  useEffect(() => {
    if (!reviewing || !project || framedReview.current === job.id) return;
    const nextJob = job.id;
    const handle = requestAnimationFrame(() => {
      if (!stage.current) return;
      const next = frameArtwork(artworkBounds(job.result?.layers || [], "layout", project.manifest), { width: stage.current.clientWidth, height: stage.current.clientHeight });
      setView("layout"); setReviewSelected(job.result?.layers?.[0]?.id || null);
      if (next) setCamera(next);
      framedReview.current = nextJob;
    });
    return () => cancelAnimationFrame(handle);
  }, [reviewing, job, project, setCamera]);
  useEffect(() => {
    const close = () => { for (const menu of [shortcuts.current]) if (menu) menu.open = false; };
    const outside = event => { for (const menu of [shortcuts.current]) if (menu?.open && !menu.contains(event.target)) menu.open = false; };
    window.addEventListener("resize", close); window.addEventListener("pointerdown", outside);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("pointerdown", outside); };
  }, []);
  useEditorShortcuts({
    canvasLocked, canEdit: !disabled && !maskEditing, canDelete: Boolean(selection && !selection.locked), hasSelection: Boolean(focusedLayer),
    save: () => saveLayers(), travel, fit, focus: () => focusLayer(focusedLayer), remove: deleteSelection,
    escape: () => { setMaskEditing(false); setCompare(false); setSelected(null); setReviewSelected(null); if (shortcuts.current) shortcuts.current.open = false; if (drag.current) { setLayers(drag.current.before); drag.current = null; } },
  });
  const moveOrder = delta => {
    const index = layers.findIndex(layer => layer.id === selected), target = index + delta;
    if (target < 0 || target >= layers.length) return;
    const next = [...layers]; [next[index], next[target]] = [next[target], next[index]]; change(next);
  };
  const showStartGuide = access === "allowed" && view === "layout" && !layers.length && !operationPending && !startingExtraction && (refinedWorkspace ? canRefine : !extractionComplete);
  const introHeight = Math.max(400, 240 * project.manifest.height / project.manifest.width);
  const introWidth = introHeight * project.manifest.width / project.manifest.height;
  return <StudioShell className={"garment-workspace-ui " + styles.shell + (reducedMotion ? " " + styles.reducedMotion : "")} title={refinedWorkspace ? "Design Refined" : "Design Extract"} onHome={() => saveLayers("/")} showCredits credits={pricing?.balance} onCreditsClick={() => saveLayers("/#pricing")} commandBarPosition="bottom" statusLeft={<><span className={styles.documentStatus}>{(busy || saving || exporting) && <Loader2 size={12} className={styles.spinner} />}{access === "checking" ? "Loading document" : exporting ? `Exporting ${exporting.toUpperCase()}…` : saving ? "Saving…" : busy ? "Working…" : job && activeStatuses.includes(job.status) ? connectionLabel || (autoSavingLayers ? (refinedWorkspace ? "Saving options…" : "Saving layers…") : enhancing ? `Enhancing layers · ${enhancementFinished}/${enhancementItems.length}` : (refinedWorkspace && job.status === "processing" ? "Refining design" : refinedWorkspace && job.status === "saving" ? "Saving previews" : operationLabels[job.status])) : (project ? (saved.current === JSON.stringify(layers) ? "All changes saved" : "Unsaved changes") : "Ready to upload")}</span>{project && <span className={styles.navigationHint}>{canvasLocked ? "Auto view · Canvas locked" : "Scroll to zoom · Space + drag to pan · F to focus · Shift+F to fit"}</span>}</>} statusRight={null} commandBar={project && <div className={styles.toolbar} role="toolbar" aria-label="Design editing tools">
    {refinedWorkspace ? canRefine && <button className={styles.refineButton} disabled={disabled || awaitingRefinementSettlement} onClick={() => start("refine")}><Sparkles size={16} />{processing ? "Refining design…" : "Refine design · 2 Claws"}</button> : <ExtractionActions disabled={disabled} processing={processing} paused={Boolean(connectionLabel)} progressLabel={connectionLabel || ( job?.fillingBackground ? "Filling background…" : autoSavingLayers ? "Saving layers…" : enhancing ? "Enhancing layers…" : "Extracting…")} reviewing={reviewing} extractionComplete={extractionComplete} pricing={pricing} guided={guidedCutouts} onExtract={() => start("extract")} />}
    <div className={styles.viewSwitch} role="group" aria-label="Canvas view"><button title="Overview" aria-label="Overview" disabled={!canNavigate || maskEditing} aria-pressed={view === "layout"} onClick={() => setView("layout")}><LayoutGrid solarVariant="duotone" size={16} /></button><button title="Composition" aria-label="Composition" disabled={!canNavigate || maskEditing} aria-pressed={view === "composition"} onClick={() => setView("composition")}><Combine solarVariant="duotone" size={16} /></button></div>
    <div className={styles.controlGroup} role="group" aria-label="Edit history"><button title="Undo" aria-label="Undo" disabled={disabled || !history.current.past.length} onClick={() => travel("undo")}><Undo2 size={15} /></button><button title="Redo" aria-label="Redo" disabled={disabled || !history.current.future.length} onClick={() => travel("redo")}><Redo2 size={15} /></button></div>
    <button className={`${styles.saveAction} ${styles.iconAction}`} aria-label={saving ? "Saving…" : "Save changes"} title="Save changes · Ctrl / ⌘ S" disabled={disabled} aria-busy={saving} onClick={() => saveLayers()}>{saving ? <Loader2 size={14} className={styles.spinner} /> : <Save size={14} />}</button>
    <button disabled={!canNavigate || maskEditing || !canvasLayers.length} aria-pressed={compare} onClick={toggleCompare}>Compare</button><button disabled={!canNavigate} onClick={detailView}>100% detail</button><span className={styles.toolbarMeta}>{project.manifest.width} × {project.manifest.height} px · {canvasLayers.length} {reviewing ? "layers to review" : "layers"}</span>
    <button type="button" aria-expanded={layersPanelOpen} aria-controls="design-layers" disabled={canvasLocked || processing || layersPanelRequired} onClick={() => setLayersPanelPreference(!layersPanelOpen)}><Layers3 solarVariant="duotone" size={15} aria-hidden="true" />Layers</button>
    {automaticExtraction && <button aria-label={exporting === "zip" ? "Exporting ZIP…" : "Quick download ZIP"} disabled={disabled || previewing || !layers.length} aria-busy={exporting === "zip"} onClick={() => exportFile("zip")}>
      {exporting === "zip" ? <Loader2 size={16} className={styles.spinner} /> : <Download size={16} />}<span>Download ZIP</span>
    </button>}
    <button className={styles.quickExport} aria-label={exporting === "psd" ? "Exporting PSD…" : "Quick export PSD"} disabled={disabled || previewing || !layers.length} aria-busy={exporting === "psd"} title={layers.length ? "Advanced feature · Included" : "Extract and accept layers before exporting a PSD"} onClick={() => exportFile("psd")}>
      {exporting === "psd" ? <Loader2 size={18} className={styles.spinner} /> : <Image src="/brand-logos/adobe-photoshop.svg" width={20} height={20} alt="" aria-hidden="true" />}
      <span>{exporting === "psd" ? "Exporting…" : "Export PSD"}</span><Download size={14} />
    </button>
    <div className={styles.zoomGroup} role="group" aria-label="Canvas zoom"><button aria-label="Zoom out" disabled={!canNavigate} onClick={() => setZoom(value => value / 1.2)}><Minus size={14} /></button><span>{canvasLocked ? "Auto" : `${Math.round(zoom * 100)}%`}</span><button aria-label="Zoom in" disabled={!canNavigate} onClick={() => setZoom(value => value * 1.2)}><Plus size={14} /></button><button aria-label="Fit" disabled={!canNavigate || maskEditing} title="Fit all artwork (Shift+F)" onClick={fit}><Scan size={16} /></button><button aria-label="Focus layer" title="Focus selected layer (F)" disabled={processing || !canNavigate || !focusedLayer || !layerVisible(focusedLayer,view)} onClick={() => focusLayer(focusedLayer)}><Focus size={15} /></button></div>
    <button className={styles.iconAction} aria-label="Reset layout" title="Reset layout · Restore overview arrangement" disabled={disabled} onClick={() => change(arrangeOverview(layers, project.manifest))}><RotateCcw size={16} /></button>
    <details className={styles.shortcutMenu} ref={shortcuts} onToggle={event => {
      if (!event.currentTarget.open) return;
      const bounds = event.currentTarget.querySelector("summary").getBoundingClientRect();
      const popover = event.currentTarget.querySelector("[data-shortcut-popover]");
      popover.style.left = Math.max(16, Math.min(window.innerWidth - 316, bounds.right - 300)) + "px";
      const height = popover.offsetHeight;
      const top = bounds.bottom + height + 10 > window.innerHeight - 16 ? bounds.top - height - 10 : bounds.bottom + 10;
      popover.style.top = Math.max(16, top) + "px";
    }}><summary aria-label="Keyboard shortcuts" title="Keyboard shortcuts"><Keyboard size={16} /></summary><div className={styles.shortcutPopover} data-shortcut-popover><h3>Workspace preferences</h3><label className={styles.motionPreference}><input type="checkbox" checked={reducedMotion} onChange={event => { setReducedMotion(event.target.checked); localStorage.setItem("design-extract-reduced-motion", String(event.target.checked)); }} />Reduced Motion</label><h3>Keyboard shortcuts</h3><dl>{[["Save", "Ctrl / ⌘ S"], ["Undo", "Ctrl / ⌘ Z"], ["Redo", "Ctrl / ⌘ Shift Z"], ["Focus selected layer", "F"], ["Fit all artwork", "Shift F"], ["Delete unlocked layer", "Delete"], ["Clear selection / exit tool", "Esc"], ["Pan over an element", "Space + drag"]].map(([label, key]) => <div key={label}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl></div></details>
  </div>}>
    {saveError && access === "allowed" && <WorkspaceNotice message={saveError.message} onDismiss={() => setSaveError(null)} onRetry={() => saveLayers(saveError.destination)} />}
    {error && (!saveError || access !== "allowed") && <WorkspaceNotice key={error} message={error} onDismiss={() => setError("")} onRetry={access !== "allowed" ? () => { setAccess("checking"); setError(""); setReloadKey(value => value + 1); } : undefined} />}
    {finishOffer && <dialog ref={finishDialog} className={styles.finishDialog} aria-labelledby="design-finish-heading" onClose={() => setFinishOffer(null)}>
      <h2 id="design-finish-heading">Unlock Upscale + SVG</h2>
      <p>Pay 1 Claw once for this extraction. Each of up to nine eligible layers gets one upscale and one SVG conversion.</p>
      <div>
        <button className="ui-cancel" type="button" onClick={() => finishDialog.current?.close()}>Cancel</button>
        <button type="button" onClick={() => {
          const offer = finishOffer;
          setFinishOffer(null);
          if (selection?.id !== offer.layerId) return;
          if (offer.action === "upscale") upscaleImage(1);
          else convertSvg(1);
        }}>Unlock · 1 Claw</button>
      </div>
    </dialog>}
    <main className={styles.workspace} data-history-version={historyVersion}>
      <div className={styles.canvasShell}>
      <div className={styles.viewport} ref={stage} data-tracing={canvasLocked} aria-busy={revealing || processing || access === "checking"} role="region" aria-label="Design canvas" tabIndex={0} data-review-background={pilotReview && view === "layout" && !compare ? reviewBackground : undefined} data-panning={navigation.panning} data-pan-ready={navigation.spaceHeld} {...navigation.handlers}>

        {project && (
          <div className={styles.canvasDetails} data-canvas-details aria-live="polite">
              <strong>{revealLayer?.name || focusedLayer?.name || "Source artwork"}</strong>
              <span>{revealLayer ? `Layer ${focus + 1} of ${canvasLayers.length}` : <>{focusedLayer?.kind === "svg" ? "SVG · " : ""}{focusedLayer?.width || project.manifest.width} × {focusedLayer?.height || project.manifest.height} px</>}</span>
          </div>
        )}
        {focusedLayer && !revealing && !maskEditing && !compare && <LayerInspector
          key={focusedLayer.id}
          refinement={refinedWorkspace}
          layer={focusedLayer}
          view={view}
          disabled={disabled}
          pending={previewing}
          acceptPreview={reviewing && !pilotReview ? {
            label: replacesSavedLayers ? "Replace saved layers & edit" : "Accept layers & edit",
            onClick: () => review(true),
          } : undefined}
          downloadDisabled={previewing ? access !== "allowed" || busy || saving : disabled}

          onUpdate={update}
          onForward={() => moveOrder(1)}
          onBackward={() => moveOrder(-1)}
          onDelete={deleteSelection}




          onMask={() => { focusLayer(selection); setMaskEditing(true); setCompare(false); }}
          onVersion={version => run(async () => {
            await persist(layers);
            const data = await api("/" + projectId, { method: "PATCH", body: JSON.stringify({ action: "version", layerId: selected, version, revision: remote.current.revision }) });
            load({ ...data, job });
            history.current = { past: [], future: [] };
          })}
          upscaling={upscaling === focusedLayer.id}
          finishAllowance={finishAllowance}
          checkingFinishAllowance={Boolean(nanoExtraction && finishLayerId && finishAllowance === undefined)}
          onUpscale={() => upscaleImage()}
          removingBackground={removingBackground === focusedLayer.id}
          onRemoveBackground={removeBackground}
          convertingSvg={vectorizing === focusedLayer.id}
          svgReady={focusedLayer.kind === "svg"}
          onConvertSvg={() => convertSvg()}
          onDownload={() => exportFile("png")}
          onClose={deselectLayer}
        />}
        {compare && <label className={styles.compareControl} data-design-inspector>Source / Result<input aria-label="Source result comparison" type="range" min="0" max="100" value={comparison} onChange={event => setComparison(Number(event.target.value))} /></label>}
        {maskEditing && editingLayer && <MaskEditor key={editingLayer.id} layer={editingLayer} view={view} camera={camera} busy={busy} fetchAsset={fetchAsset} onDiscard={() => setMaskEditing(false)} onApply={async (blob, softness, edgeCleanup) => {
          setBusy(true); setError("");
          try {
            await persist(layers);
            const { data: { session } } = await createClient().auth.getSession();
            if (!session) throw new Error("Sign in to apply the mask");
            const maskUrl = await uploadDesignFile({ file: new File([blob], "mask.png", { type: "image/png" }), token: session.access_token });
            if (pilotReview) await reviseReview("mask", { layerId: editingLayer.id, maskUrl, softness, edgeCleanup });
            else {
              const data = await api(`/${projectId}`, { method: "PATCH", body: JSON.stringify({ action: "mask", layerId: selected, maskUrl, softness, edgeCleanup, revision: remote.current.revision }) });
              load({ ...data, job }); history.current = { past: [], future: [] };
            }
            setMaskEditing(false);
          } finally { setBusy(false); }
        }} />}
        {job?.status === "submitting" && !awaitingDispatch && !startingExtraction && <div className={styles.progress} role="status"><strong>Check submission</strong><p>{progressMessage}</p></div>}

        <div>
          <div ref={board} inert={revealing} data-design-board data-preloading={motionEnabled && sourceProcessing && previewing} className={`${styles.board} ${view === "composition" ? styles.composition : ""}`} style={{ "--label-scale": 1 / zoom, width: view === "composition" ? project.manifest.width : 1600, height: view === "composition" ? project.manifest.height : Math.max(700, Math.ceil(layers.length / 4) * 300), transform: `translate(${camera.x}px, ${camera.y}px) scale(${zoom})` }}>
            {(view === "layout" || sourceProcessing) && <figure style={showStartGuide ? { width: introWidth } : undefined} className={styles.reference}>
              <div className={styles.artworkFrame} style={{ aspectRatio: `${project.manifest.width} / ${project.manifest.height}` }}>
                {referencePreview && project.source_url && <img className={styles.referencePreview} src={referencePreview} alt="" aria-hidden="true" />}
                {showSourceGlow && <SourceGlow />}
                <TraceImage onLoad={() => setReferencePreview(null)} hidden={!project.source_url} src={project.source_url || undefined} alt="Original flat design" draggable={false} />
                {(sourceProcessing && drawing || revealing) && <ExtractionTrace source />}
                {sourceProcessing && <ExtractionProgress refinement={refinedWorkspace} status={progressStatus} detail={enhancementProgress} operationId={job?.id} startedAt={job?.created_at} paused={Boolean(connectionLabel)} connectionLabel={connectionLabel} reducedMotion={reducedMotion} />}
              </div>
            </figure>}
            {showStartGuide && <section style={{ left: introWidth + 60, height: introHeight }} className={styles.emptyBoard} ref={startGuide} aria-label={refinedWorkspace ? "Getting started with Design Refined" : "Getting started with Design Extract"}>
              <span className={styles.emptyBoardIcon}><Layers3 solarVariant="duotone" size={22} /></span>
              <span className={styles.eyebrow}>Start with your artwork</span>
              <h2>{refinedWorkspace ? "Clean up your design" : job?.status === "failed" ? <>Your original<br />is safe.</> : automaticExtraction ? "Separate your design" : <>One design.<br />Individual elements.</>}</h2>
              <p>{refinedWorkspace ? "Straighten damaged details and sharpen edges. Compare three versions against your original." : automaticExtraction ? "Separate your artwork into reusable graphics on white and a separate background." : "Automatically separate shapes, logos, text artwork, and design elements into transparent image layers."}</p>
              <span className={styles.startHint}>{job?.recordedDecompositionJobId ? <>Choose <strong>Restore generated artwork</strong> in Layers.</> : refinedWorkspace ? <>Choose <strong>Refine design</strong> to start.</> : automaticExtraction ? <>Choose <strong>Extract elements</strong> to start.</> : job?.status === "failed" ? "Check the Layers panel for recovery options." : <>Choose <strong>Extract elements</strong> to start. No manual selection needed.</>}</span>
            </section>}
            {compare && <img className={styles.comparisonSource} src={project.source_url} alt="Comparison source" style={{ width: project.manifest.width, height: project.manifest.height, clipPath: `inset(0 ${100 - comparison}% 0 0)` }} />}
            {compare && <span className={styles.comparisonDivider} style={{ left: project.manifest.width * comparison / 100, height: project.manifest.height }} />}
            {canvasLayers.map((layer, index) => { const placement = layer[view]; const finishing = layer.id === finishingLayerId; return <div key={layer.id} className={`${styles.element} ${(previewing ? reviewSelected : selected) === layer.id ? styles.selected : ""}`} style={{ left: placement.x, top: placement.y, width: layer.width * placement.scale, height: layer.height * placement.scale, display: (finishing || comparisonLayer || layerVisible(layer,view)) && !(maskEditing && editingLayer?.id === layer.id) ? "block" : "none", clipPath: compare ? `inset(0 0 0 ${Math.max(0, Math.min(100, (project.manifest.width * comparison / 100 - placement.x) / (layer.width * placement.scale) * 100))}%)` : undefined, zIndex: finishing ? canvasLayers.length + 1 : index + 1 }}
              data-design-element title={`${layer.name} · ${layer.width} × ${layer.height} px`} role="button" tabIndex={0} aria-label={`${previewing ? "Inspect generated" : "Select"} ${layer.name}`} aria-pressed={(previewing ? reviewSelected : selected) === layer.id}
              onKeyDown={event => { if (!maskEditing && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); if (previewing) setReviewSelected(layer.id); else selectLayer(layer.id); } }}
              onPointerDown={event => {
                if (event.button !== 0 || maskEditing) return;
                if (previewing) { setReviewSelected(layer.id); return; }
                if (compare || previewing) return;
                if (selected !== layer.id) selectLayer(layer.id);
                if (disabled || layer.locked || drag.current) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = {
                  id: layer.id, pointerId: event.pointerId, view, zoom,
                  x: event.clientX, y: event.clientY, placement, before: layers,
                  corner: event.target.dataset.resizeCorner,
                };
              }}
              onPointerMove={event => {
                const gesture = drag.current;
                if (gesture?.pointerId !== event.pointerId || gesture.id !== layer.id) return;
                const dx = (event.clientX - gesture.x) / gesture.zoom;
                const dy = (event.clientY - gesture.y) / gesture.zoom;
                const next = gesture.corner
                  ? scaleLayerFromCorner(gesture.placement, layer.width, layer.height, gesture.corner, dx, dy)
                  : { ...gesture.placement, x: gesture.placement.x + dx, y: gesture.placement.y + dy };
                gesture.changed = ["x", "y", "scale"].some(key => next[key] !== gesture.placement[key]);
                setLayers(gesture.changed ? gesture.before.map(item => item.id === gesture.id ? { ...item, [gesture.view]: next } : item) : gesture.before);
              }}
              onPointerUp={event => {
                const gesture = drag.current;
                if (gesture?.pointerId !== event.pointerId) return;
                drag.current = null;
                if (gesture.changed) {
                  forgetDesignProject(projectId);
                  history.current.past.push(gesture.before);
                  if (history.current.past.length > 40) history.current.past.shift();
                  history.current.future = [];
                }
                setHistoryVersion(value => value + 1);
              }}
              onLostPointerCapture={event => {
                if (drag.current?.pointerId !== event.pointerId) return;
                setLayers(drag.current.before);
                drag.current = null;
                setHistoryVersion(value => value + 1);
              }}>
              <TraceImage src={layer.url} alt={layer.name} draggable={false} style={{ filter: layer.kind === "svg" ? undefined : layerColorFilter(layer.colorAdjustments) }} />
              {revealing && <>
                <ExtractionTrace index={index} />
                <canvas data-layer-glow="" aria-hidden="true" width="1" height="1" className={styles.layerGlow} />
              </>}
              {selected === layer.id && !previewing && !compare && !disabled && !layer.locked &&
                ["nw", "ne", "sw", "se"].map(corner => <span key={corner} className={styles.resizeHandle} data-resize-corner={corner} aria-hidden="true" />)}
              {upscaling === layer.id && <ExtractionProgress status="upscaling" operationId={`upscale-${layer.id}`} compact />}
              {removingBackground === layer.id && <ExtractionProgress status="removing-background" operationId={`remove-bg-${layer.id}`} compact />}
              {vectorizing === layer.id && <ExtractionProgress status="vectorizing" operationId={`svg-${layer.id}`} compact />}
              {processing && !sourceProcessing && targetLayerId === layer.id && <ExtractionProgress status={progressStatus} detail={enhancementProgress} operationId={job?.id} startedAt={job?.created_at} paused={Boolean(connectionLabel)} connectionLabel={connectionLabel} compact />}
            </div>; })}
          </div>
        </div>
      </div>
      </div>
      <div className={styles.layersDock} data-retracted={!layersPanelOpen} inert={!layersPanelOpen || revealing}>
      <aside id="design-layers" className={styles.panel} data-recovery={recoveryView} aria-label="Layers">
        <header className={styles.panelHeading}>
          <h2><Layers3 solarVariant="duotone" size={18} />Layers</h2>
          <span aria-live="polite">
            {!previewing && (layerQuery.trim() || layerFilter !== "all")
              ? <>{filteredLayers.length} <small>of {layers.length}</small></>
              : <>{previewing ? canvasLayers.length : layers.length}<small>{reviewing ? " new" : " / 32"}</small></>}
          </span>
        </header>


        {access === "checking" && openingPlaceholder && <div className={styles.openingSkeleton} role="status" aria-label="Loading layers"><span /><span /><span /></div>}
        {job?.canRestoreNanoLayers && <button disabled={disabled} onClick={() => run(async () => {
          await persist(layers);
          const data = await api(`/${projectId}`, { method: "POST", body: JSON.stringify({
            action: "restore-nano-layers", jobId: job.id, revision: remote.current.revision,
          }) });
          load(data);
          history.current = { past: [], future: [] };
          setHistoryVersion(value => value + 1);
          deselectLayer();
          setView("layout"); setCompare(false); setLayerQuery(""); setLayerFilter("all");
          frame(artworkBounds(data.project.manifest.layers, "layout", data.project.manifest));
        })}><RotateCcw size={14} />Restore missing layers · Free</button>}
        {job?.status === "accepted" && job.result?.warnings?.length > 0 && <details className={styles.extractionNote}><ThemedDisclosure>Extraction notes</ThemedDisclosure>{job.result.warnings.map((warning, index) => <p key={index}>{warning.replaceAll("before accepting", "before production")}</p>)}</details>}
        {canReconcile && job?.status === "submitting" && !awaitingDispatch && <section className={styles.properties}><p role="status">Submission needs reconciliation. Find this operation in fal history by its source image and creation time. No automatic resubmission.</p><label>fal request ID<input value={requestId} onChange={event => setRequestId(event.target.value)} /></label><button disabled={busy || !requestId} onClick={() => run(async () => { const data = await api(`/${projectId}`, { method: "POST", body: JSON.stringify({ action: "reconcile", jobId: job.id, requestId }) }); setJob(data.job); })}>Reconnect existing request</button></section>}
        {showingFailure && <section className={styles.failedResult}>
          <h3>{refinedWorkspace ? "Refinement needs attention" : "Extraction needs attention"}</h3><p role="alert">{job.recordedDecompositionJobId ? "Your layers finished processing but were saved in a different order." : job.error}</p>
          <p>{refinedWorkspace ? job.billing_state === "refunded" ? "2 Claws refunded. Your original is available for another attempt." : "Your original is still available." : job.recordedDecompositionJobId ? "Restore the original result without spending more Claws." : job.recordedBackgroundJobId ? "Restore the saved cutouts and background from the existing request." : job.recordedCutoutJobId ? "Restore the completed cutouts for review." : extractionComplete ? "Your saved layers are available." : job.automaticSeparation ? "You can try Extract elements again." : job.guided ? "Use Extract elements to process the artwork." : job.qualityPilot ? "Choose an extraction method and try again." : "Your original artwork is safe. Recover the existing result before starting another extraction."}</p>
          {!refinedWorkspace && (recordedRecoveryId || !job.guided && !job.qualityPilot && (job.canRecover || job.request_id)) && <button disabled={busy || saving} onClick={() => run(async () => {
            const data = await api(`/${projectId}`, { method: "POST", body: JSON.stringify({ action: "recover", jobId: recordedRecoveryId || job.id }) });
            if (data.project) load(data);
            else setJob(data.job);
          })}>{busy ? <Loader2 size={14} className={styles.spinner} /> : <RotateCcw size={14} />}{busy ? "Recovering result…" : recordedRecoveryId ? "Restore generated artwork" : "Recover existing result"}</button>}
          {refinedWorkspace && canRefine && <button disabled={disabled || awaitingRefinementSettlement} onClick={() => start("refine")}>Try again · 2 Claws</button>}
          {!refinedWorkspace && (recordedRecoveryId || !job.guided && !job.qualityPilot) && <small>Recovery does not start a new AI generation.</small>}
          {layers.length > 0 && <button disabled={busy} onClick={() => setDismissedFailure(job.id)}>Show saved layers</button>}
        </section>}
        {job?.status === "failed" && !showingFailure && <button className={styles.issueToggle} onClick={() => setDismissedFailure(null)}>View extraction issue</button>}

        {!refinedWorkspace && qualityReview && !guidedCutouts && !layers.length && !operationPending && <label className={styles.pilotMode}>Extraction method
          <ThemedSelect aria-label="Extraction method" value={extractionMode} disabled={disabled} onChange={event => setExtractionMode(event.target.value)}><option value="review">SAM 2 · Review cutouts</option><option value="baseline">SAM 2 · Auto-accept</option>{qualityPilot && <option value="pilot">Grouped cutouts · Experimental</option>}</ThemedSelect>
        </label>}
        {savedOptionsAvailable && <button onClick={() => run(async () => {
          await persist(layers);
          const data = await api(`/${projectId}`, { method: "POST", body: JSON.stringify({ action: "restore-refinement", jobId: job.id, revision: remote.current.revision }) });
          load(data);
          setView("layout"); setCompare(false);
        })}>Restore generated options</button>}
        {refinedWorkspace && job?.status === "accepted" && job.kind === "refine" && job.billing_state === "refunded" && <p className={styles.reviewWarning}>{job.result?.layers?.length} of 3 options saved. 2 Claws refunded.</p>}
        {reviewing && <ExtractionReview key={job.id} job={{ ...job, result: { ...reviewResult, layers: canvasLayers } }} versions={versions} onVersion={(id, version) => setVersions(current => ({ ...current, [id]: version }))} selectedId={reviewSelected} busy={busy || maskEditing} onPreview={layer => { setReviewSelected(layer.id); focusLayer(layer); }} onAccept={() => review(true)} onDiscard={() => review(false)}
          replaceSavedLayers={replacesSavedLayers}
          background={reviewBackground} onBackground={background => { setView("layout"); setCompare(false); setReviewBackground(background); }}
          onRefine={layer => { focusLayer(layer); setMaskEditing(true); setCompare(false); }}
          onReset={layerId => run(() => reviseReview("reset", { layerId }))}
          onRegroup={pilotReview && !reviewResult?.groupedByColor && !draftId ? () => run(async () => {
            await reviseReview("regroup-colors");
            setVersions({});
          }) : undefined}
          onRestoreSuggestions={pilotReview && draftId && reviewResult?.groupedByColor && !job.result?.groupedByColor ? () => {
            setReviewDraft(null);
            const first = job.result?.layers[0];
            setReviewSelected(first?.id || null);
            if (first) focusLayer(first);
          } : undefined}
          onGroup={async layerIds => {
            let applied = false;
            await run(async () => { applied = await reviseReview("group", { layerIds }); });
            return applied;
          }}

        />}
        {processing && <div className={styles.pendingLayers} role="status">{connectionLabel ? <Layers3 size={16} /> : <Loader2 size={16} className={styles.spinner} />}<div><strong>{connectionLabel || (job?.fillingBackground ? "Filling the background" : enhancing ? "Enhancing your layers" : refinedWorkspace ? job?.status === "saving" ? "Saving previews" : "Refining design" : job?.status === "saving" ? "Saving your layers" : "Extraction in progress")}</strong><p>{job?.syncStopped ? "Reopen this project to check its status." : connectionLabel ? "Checking resumes automatically." : enhancing ? `${enhancementProgress}. Your elements keep their transparency and placement.` : "Previews appear here when the result is ready. You can return to this project later."}</p></div></div>}
        {enhancing && previewing && <section className={styles.basePreviews} aria-label="Available layer previews"><small>Base previews · Enhancement in progress</small><div>{canvasLayers.map(layer => <button key={layer.id} onClick={() => { setReviewSelected(layer.id); focusLayer(layer); }}><img src={layer.url} alt="" /><span>{layer.name}<small>{layer.baseVariant?.width || layer.width} × {layer.baseVariant?.height || layer.height} px base</small></span></button>)}</div></section>}
        {!previewing && layers.length > 0 && <div className={styles.layerTools}>
          <label className={styles.layerSearch}><Search size={16} aria-hidden="true" /><input aria-label="Search layers" placeholder="Search layers…" value={layerQuery} onChange={event => { setLayerQuery(event.target.value); layerListViewport.current?.scrollTo({ top: 0 }); }} /></label>
          <ThemedSelect aria-label="Filter layers" value={layerFilter} onChange={event => { setLayerFilter(event.target.value); layerListViewport.current?.scrollTo({ top: 0 }); }}>
            <option value="all">All layers</option>
            <option value="visible">Visible only</option>
            <option value="hidden">Hidden only</option>
          </ThemedSelect>
        </div>}
        {!previewing && layers.length > 0 && <div className={`${styles.layerListViewport} ${styles.scrollableLayerList}`} ref={layerListViewport} data-layer-scroll role="region" aria-label="Layer list" tabIndex={0}><div className={styles.layerList}>{filteredLayers.map(layer => <div key={layer.id} data-layer-row={layer.id} className={selected === layer.id ? styles.activeRow : styles.row}>
          <button className={styles.layerSelect} disabled={maskEditing} title="Select layer; double-click to focus on canvas" aria-pressed={selected === layer.id} aria-busy={upscaling === layer.id || removingBackground === layer.id} onClick={() => selectLayer(layer.id)} onDoubleClick={() => focusLayer(layer)}>
            <span className={styles.thumbnail} data-waiting={revealing && canvasLayers.indexOf(layer) >= shown}><img src={layer.kind === "svg" ? layer.previewUrl : layer.url} alt="" />
              {(upscaling === layer.id || removingBackground === layer.id) && <span className={styles.thumbnailProgress} aria-hidden="true"><Loader2 size={16} className={styles.spinner} /></span>}
            </span>
            <span className={styles.layerCopy}><strong>{layer.name}</strong><small>{layer.kind === "svg" ? "SVG · " : ""}{layer.width} × {layer.height} px{layer.enhancement ? ` · ${Number(layer.enhancement.scale.toFixed(2))}× enhanced` : ""}{layer.locked ? " · Locked" : ""}</small></span>
          </button>
          <label className={styles.visibility} title={`${layerVisible(layer,view) ? "Hide" : "Show"} in ${view === "layout" ? "Overview" : "Composition"}`}><input aria-label={`Show ${layer.name}`} type="checkbox" checked={layerVisible(layer,view)} disabled={disabled} onChange={event => change(layers.map(item => item.id === layer.id ? { ...item, visible: view === "composition" ? event.target.checked : item.visible, visibility: { overview: layerVisible(item,"layout"), composition: layerVisible(item,"composition"), [view === "layout" ? "overview" : "composition"]: event.target.checked } } : item))} />{layerVisible(layer,view) ? <Eye size={15} /> : <EyeOff size={15} />}</label>
        </div>)}</div>
        {!filteredLayers.length && <div className={styles.noLayerMatches}><strong>No matching layers</strong><button onClick={() => { setLayerQuery(""); setLayerFilter("all"); layerListViewport.current?.scrollTo({ top: 0 }); }}>Clear filters</button></div>}
        </div>}
        {!refinedWorkspace && access === "allowed" && !layers.length && !operationPending && job?.status !== "failed" && <div className={styles.emptyLayers}><Layers3 size={26} /><strong>No layers yet</strong><p>Your extracted elements will appear here.</p><ol className={styles.quickSteps}><li><span>1</span>Extract your design</li><li><span>2</span>Review and accept layers</li><li><span>3</span>Arrange and export</li></ol></div>}
        {!previewing && layers.length > 0 && <div className={styles.exports}>
          <h3>Export artwork</h3>
          <button disabled={disabled} onClick={() => exportFile("zip")}><FileZipIcon size={18} />Download all · ZIP</button>
          <button disabled={disabled} onClick={() => exportFile("psd")}><Image src="/brand-logos/adobe-photoshop.svg" width={18} height={18} alt="" aria-hidden="true" />Export layered PSD</button>
        </div>}
      </aside>
      </div>
    </main>
    {access === "allowed" && <ExtractionIntro key={projectId} refinement={refinedWorkspace} />}
  </StudioShell>;
}
