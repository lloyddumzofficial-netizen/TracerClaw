"use client";

// ─── React & Routing ──────────────────────────────────────────────────────────
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useAppRouter } from "@/hooks/useAppRouter";
import { uploadDesignFile } from "@/features/design-extract/upload";
import { cacheDesignProject, seedDesignPreview, prefetchDesignProject, clearDesignProjects, forgetDesignProject } from "@/features/design-extract/projectClient";
import useHomepageMotion from "@/hooks/useHomepageMotion";
import motionStyles from "@/components/marketing/HomepageMotion.module.css";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";

// ─── Data & Auth ──────────────────────────────────────────────────────────────
import { createClient } from "@/utils/supabase/client";
import { toast } from "@/components/ui/Toast";
import WelcomeTrialNotice from "@/components/shared/WelcomeTrialNotice";
import { compressImageClientSide } from "@/utils/imageUtils";
import { analytics } from "@/lib/analytics";
import { formatUploadLimit, resolveImageUploadLimit } from "@/lib/uploadLimits";
import { checkUploadRateLimit } from "@/lib/uploadRetry";
import { projectNameFromFilename } from "@/lib/projectNaming";
import { stageUpscaleFile } from "@/lib/upscaleHandoff";
import { useIsMobileDevice } from "@/hooks/useIsMobileDevice";
import { safeJson } from "@/lib/safeJson";
import { getProjectWorkspacePath } from "@/lib/projectNavigation";
import { deleteGarmentPairDraft, listGarmentPairDrafts, saveGarmentPairDraft } from "@/lib/garmentPairDrafts";

import { ImageIcon as ImageIcon, MonitorIcon as Monitor, TrashIcon as Trash2, CheckCircleIcon as CheckCircle2, XIcon as X, ScanIcon as Scan, ScissorsIcon as Scissors, MagnifyingGlassIcon as Search, StackIcon as Layers, LightningIcon as Zap, ArrowUpRightIcon as ArrowUpRight, CaretLeftIcon as ChevronLeft, CaretRightIcon as ChevronRight, PrinterIcon, StarIcon, ShieldCheckIcon, MagicWandIcon } from "@/components/icons";

// ─── Styles ───────────────────────────────────────────────────────────────────
import "./home.css";
import actionStyles from "@/components/marketing/HomepageAction.module.css";
import projectDashboardStyles from "@/components/marketing/ProjectDashboard.module.css";
import dashboardStyles from "@/components/marketing/MemberDashboard.module.css";

// ─── Components ───────────────────────────────────────────────────────────────
import LoginModal from "@/components/marketing/LoginModal";
import NewProjectModal from "@/components/marketing/NewProjectModal";
import WorkspaceToolThumbnail from "@/components/marketing/WorkspaceToolThumbnail";
import toolsShelfStyles from "@/components/marketing/DesktopToolsShelf.module.css";
import OnboardingModal from "@/components/marketing/OnboardingModal";
import MemberProjectDashboard from "@/components/marketing/MemberProjectDashboard";
import { GOOGLE_HOME_PENDING_KEY, HOME_VIEW_HINT_KEY } from "@/lib/homeViewHint";
import LogoLoader from "@/components/ui/LogoLoader";
import OrbitAnnouncement from "@/components/marketing/OrbitAnnouncement";
import BeforeAfterSlider from "@/components/marketing/BeforeAfterSlider";
import FAQSection from "@/components/marketing/FAQSection";
import AIDisclaimerModal from "@/components/marketing/AIDisclaimerModal";
import WorkflowExamplesSection from "@/components/marketing/WorkflowExamplesSection";
import GuestHomepageHero, { GuestHomepageConversionSections } from "@/components/marketing/GuestHomepageHero";
import WorkspaceFeatureGrid from "@/components/marketing/WorkspaceFeatureGrid";
import ProductionOverview from "@/components/marketing/ProductionOverview";
import ProductFeaturesSection from "@/components/marketing/ProductFeaturesSection";
import GarmentSamplePreview from "@/components/marketing/GarmentSamplePreview";
import HomepageTutorialSection from "@/components/marketing/HomepageTutorialSection";
import WorkspaceShowcase from "@/components/marketing/WorkspaceShowcase";
import ReferralModal from "@/components/marketing/ReferralModal";
import ReferralPromptController from "@/components/marketing/ReferralPromptController";
import ClawRewardNotice from "@/components/shared/ClawRewardNotice";
import { markReferralPromptSeen } from "@/lib/referralPrompt";

const TopUpModal = dynamic(() => import("@/components/ui/TopUpModal"), { ssr: false });
const QRCode = dynamic(() => import("react-qr-code"), { ssr: false });
const PUBLIC_STATS_CACHE_KEY = "desaynclaw-public-stats-v2";

function isDashboardImage({ type }) {
  return type === "image/png" || type === "image/jpeg" || type === "image/webp";
}
// Keep only a presentation hint across client-side workspace navigation.
let lastHomeViewWasMember = false;
let homeDashboardSnapshot = null;
let dashboardReturnPosition = null;

async function uploadFileToPresignedUrl(uploadUrl, file) {
  let lastError;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
        signal: AbortSignal.timeout(90000),
      });

      checkUploadRateLimit(response);
      if (response.ok) return response;
      if (response.status !== 408 && response.status < 500) return response;
      lastError = new Error(`Storage upload failed with ${response.status}`);
    } catch (error) {
      if (error.retryAt !== undefined || error.name === "TimeoutError") throw error;
      lastError = error;
    }

    if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 700));
  }

  throw lastError || new Error("Failed to upload image to storage");
}

async function uploadFileThroughServer({ token, file, purpose }) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("purpose", purpose);

  const response = await fetch("/api/upload-direct", {
    method: "POST",
    headers: { "Authorization": `Bearer ${token}` },
    body: formData,
    signal: AbortSignal.timeout(65000),
  });
  checkUploadRateLimit(response);
  const data = await safeJson(response, "Fallback upload failed");

  if (!response.ok || !data.publicUrl) {
    throw new Error(data.error || "Fallback upload failed");
  }

  return data.publicUrl;
}

async function uploadImageToStorage({ token, file, purpose }) {
  const urlRes = await fetch("/api/upload-url", {
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
    body: JSON.stringify({
      fileName: file.name,
      contentType: file.type,
      fileSize: file.size,
      purpose,
    })
  });

  checkUploadRateLimit(urlRes);
  const urlData = await safeJson(urlRes, "Failed to get upload URL");
  if (!urlRes.ok || !urlData.uploadUrl) throw new Error(urlData.error || "Failed to get upload URL");

  try {
    const putRes = await uploadFileToPresignedUrl(urlData.uploadUrl, file);
    if (!putRes.ok) throw new Error("Failed to upload image to storage");
    return urlData.publicUrl;
  } catch (error) {
    if (error.retryAt !== undefined || error.name === "TimeoutError") throw error;
    console.warn("Direct R2 upload failed, retrying through server:", error);
    return uploadFileThroughServer({ token, file, purpose });
  }
}

function DesktopToolsShelf({ onGarment, onLogo, onPattern, onBgRemover, onDesignExtract, designExtractEnabled = false, designRefined = false }) {
  const trackRef = useRef(null);
  const tools = [
    {
      title: "Garment Extract",
      description: "Extract clean production artwork from garment mockups.",
      tool: "garment",
      onClick: onGarment,
    },
    {
      title: "Logo Vectorizer",
      description: "Convert logos and wordmarks into accurate editable vectors.",
      tool: "logo",
      onClick: onLogo,
    },
    {
      title: "Pattern Rebuilder",
      description: "Reconstruct flat patterns as clean, editable SVG files.",
      tool: "pattern",
      onClick: onPattern,
    },
    {
      title: "Background Remover",
      description: "Create clean transparent cutouts for products and graphics.",
      tool: "bg_remover",
      onClick: onBgRemover,
    },
  ];

  if (designExtractEnabled) tools.splice(1, 0, { title: designRefined ? "Design Refined" : "Design Extract", description: designRefined ? "Clean up flat artwork and compare three refined versions." : "Separate flat artwork into reusable layers.", tool: "design_extract", onClick: onDesignExtract });

  const scrollTools = (direction) => {
    trackRef.current?.scrollBy({
      left: direction * Math.min(trackRef.current.clientWidth * 0.82, 440),
      behavior: "smooth",
    });
  };

  return (
    <section id="workspace-tools" className={`desktop-tools-shelf ${toolsShelfStyles.shelf}`} aria-labelledby="desktop-tools-title">
      <header className="desktop-tools-heading">
        <div className="desktop-tools-heading-copy">
          <span className="desktop-tools-kicker">DesaynClaw workspaces</span>
          <h2 id="desktop-tools-title">Tools</h2>
        </div>
        <div className="desktop-tools-controls" aria-label="Browse tools">
          <button type="button" onClick={() => scrollTools(-1)} aria-label="Previous tools">
            <ChevronLeft size={19} />
          </button>
          <button type="button" onClick={() => scrollTools(1)} aria-label="Next tools">
            <ChevronRight size={19} />
          </button>
        </div>
      </header>

      <div className="desktop-tools-track" ref={trackRef} role="list">
        {tools.map((tool) => (
          <article className={toolsShelfStyles.card} key={tool.title} role="listitem">
            <WorkspaceToolThumbnail tool={tool.tool} className={toolsShelfStyles.artwork} />
            <div className={toolsShelfStyles.copy}>
              <h3>{tool.title}</h3>
              <p>{tool.description}</p>
              <button className={`${actionStyles.action} ${actionStyles.compact}`} type="button" onClick={tool.onClick}>
                Open workspace
                <ArrowUpRight size={15} />
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function usePublicDesignExtractAvailability(initialAvailability) {
  const [available, setAvailable] = useState(initialAvailability);

  useEffect(() => {
    const cacheKey = "desaynclaw:design-extract-availability";
    const controller = new AbortController();
    let retryTimer;
    let checking = false;
    let failures = 0;

    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey));
      if (cached?.enabled === true && cached.expiresAt > Date.now()) setAvailable(true);
    } catch {
      // Storage can be unavailable in private or restricted browser contexts.
    }

    const refresh = async () => {
      if (checking || controller.signal.aborted) return;
      clearTimeout(retryTimer);
      checking = true;
      try {
        const response = await fetch("/api/design-extract?scope=availability", {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error("Workspace availability check failed");
        const { enabled } = await response.json();
        if (controller.signal.aborted) return;
        if (typeof enabled !== "boolean") throw new Error("Invalid workspace availability");
        failures = 0;
        setAvailable(enabled);
        try {
          if (enabled) localStorage.setItem(cacheKey, JSON.stringify({ enabled, expiresAt: Date.now() + 86_400_000 }));
          else localStorage.removeItem(cacheKey);
        } catch {
          // The live result still applies when storage is unavailable.
        }
      } catch {
        if (!controller.signal.aborted) {
          retryTimer = setTimeout(refresh, Math.min(1000 * 2 ** failures, 30_000));
          failures += 1;
        }
      } finally {
        checking = false;
      }
    };

    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      clearTimeout(retryTimer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return available;
}

function HowItWorksSection() {
  const steps = [
    {
      icon: Search,
      title: "Upload your source",
      body: "Start with a logo, jersey mockup, product photo, or raster artwork you need cleaned for production.",
      bullets: [
        "PNG, JPG, JPEG, and WebP support",
        "Desktop upload or phone scan",
        "Optional AI noise cleanup",
      ],
    },
    {
      icon: Layers,
      title: "Choose the right tool",
      body: "Pick the workflow that fits the job: vector tracing, background removal, image upscale, or crop-to-extract.",
      bullets: [
        "Flat extract for apparel mockups",
        "Precision SVG for logos and marks",
        "4K upscale and transparent cutouts",
      ],
    },
    {
      icon: Zap,
      title: "Export production files",
      body: "Download clean output files ready for editing, printing, client delivery, or handoff to your production team.",
      bullets: [
        "Editable SVG and high-res PNG",
        "ZIP package for complete delivery",
        "Auto-deletes after 3 days",
      ],
    },
  ];

  return (
    <section id="process" className="how-it-works-section" aria-label="How DesaynClaw works">
      <div className="how-it-works-heading">
        <h2>How it works</h2>
        <p>Turn messy raster artwork into clean, scalable production files in a focused three-step workflow.</p>
      </div>

      <div className="how-step-line" aria-hidden="true">
        <span>1</span>
        <span>2</span>
        <span>3</span>
      </div>

      <div className="how-steps-grid">
        {steps.map((step) => {
          const Icon = step.icon;
          return (
            <article className="how-step-card" key={step.title}>
              <div className="how-step-icon"><Icon size={23} /></div>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
              <ul>
                {step.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export default function StartScreen({ initialDesignExtractAvailable, publicArtworkBase }) {
  const router = useAppRouter();
  const supabase = useMemo(() => createClient(), []);
  const isMobileDevice = useIsMobileDevice();
  const fileInputRef = useRef(null);
  const designFileInputRef = useRef(null);
  const tutorialDialog = useRef(null);
  const homeRootRef = useRef(null);
  const publicStatsFetchRef = useRef({ inFlight: false, lastFetchAt: 0 });
  const projectLoadRef = useRef({ generation: 0, owner: null });
  const deletedProjectIds = useRef(new Set());
  const paymentReturnHandledRef = useRef(false);

  const [syncSessionId, setSyncSessionId] = useState("");
  const [showQrModal, setShowQrModal] = useState(false);
  const [isQrConnected, setIsQrConnected] = useState(false);

  // ─── Data State ─────────────────────────────────────────────────────────────
  const [recentProjects, setRecentProjects] = useState([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  const [projectListErrors, setProjectListErrors] = useState([]);
  const [user, setUser] = useState(null);
  const [pairDrafts, setPairDrafts] = useState([]);
  const [initialPairDraft, setInitialPairDraft] = useState(null);
  const [showOrbit, setShowOrbit] = useState(false);
  const ownerId = user?.id;
  const localPairDrafts = pairDrafts.filter(draft => draft.owner === ownerId);

  useEffect(() => {
    if (!ownerId) return;
    let active = true;
    listGarmentPairDrafts(ownerId).then(drafts => {
      if (active) setPairDrafts(current => [...drafts.filter(draft => !current.some(item => item.id === draft.id)), ...current]);
    }).catch(() => {});
    return () => { active = false; };
  }, [ownerId]);

  const persistPairDraft = useCallback(async draft => {
    if (!ownerId) return;
    const project = {
      ...draft,
      owner: ownerId,
      name: draft.name?.trim() || "Untitled Design",
      expires_at: new Date(Date.parse(draft.created_at) + 3 * 24 * 60 * 60 * 1000).toISOString(),
      trace_type: "mockup",
      pairDraft: true,
    };
    await saveGarmentPairDraft(project);
    setPairDrafts(current => [...current.filter(item => item.id !== project.id || item.owner !== ownerId), project]);
  }, [ownerId]);

  const removePairDraft = useCallback(async id => {
    if (!ownerId) return;
    await deleteGarmentPairDraft(ownerId, id);
    setPairDrafts(current => current.filter(draft => draft.id !== id || draft.owner !== ownerId));
  }, [ownerId]);

  const dashboardProjects = [
    ...recentProjects,
    ...localPairDrafts.filter(draft => !recentProjects.some(project => project.id === draft.id)),
  ].sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at));
  const [returningToDashboard] = useState(() => lastHomeViewWasMember);
  const showDashboardPlaceholder = returningToDashboard && !user && isLoadingProjects;
  useEffect(() => {
    if (!user && isLoadingProjects) return;
    lastHomeViewWasMember = Boolean(user);
    delete document.documentElement.dataset.memberHomePending;
    try { sessionStorage.removeItem(GOOGLE_HOME_PENDING_KEY); } catch {}
    try {
      if (user) localStorage.setItem(HOME_VIEW_HINT_KEY, "1");
      else localStorage.removeItem(HOME_VIEW_HINT_KEY);
    } catch {}
  }, [user, isLoadingProjects]);
  const [designExtractAccess, setDesignExtractAccess] = useState(null);
  const publicDesignExtractAvailable = usePublicDesignExtractAvailability(initialDesignExtractAvailable);
  const designExtractEnabled = designExtractAccess ?? publicDesignExtractAvailable;
  const [designRefined, setDesignRefined] = useState(false);
  const [credits, setCredits] = useState(null);
  useEffect(() => {
    if (!user || projectLoadRef.current.owner !== user.id) return;
    const previous = homeDashboardSnapshot?.owner === user.id ? homeDashboardSnapshot : null;
    homeDashboardSnapshot = {
      owner: user.id,
      projects: isLoadingProjects ? previous?.projects ?? null : recentProjects,
      credits,
    };
  }, [user, recentProjects, isLoadingProjects, credits]);

  // ─── UI State ───────────────────────────────────────────────────────────────
  const [isUploading, setIsUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState("Preparing your workspace");
  const uploadInFlight = useRef(false);
  const uploadNavigationTimer = useRef(null);
  const [uploadFailure, setUploadFailure] = useState(null);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const activeUploadFailure = uploadFailure?.attempt.owner === ownerId ? uploadFailure : null;
  useEffect(() => () => window.clearTimeout(uploadNavigationTimer.current), []);

  useEffect(() => {
    if (!activeUploadFailure?.retryAt) return;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((activeUploadFailure.retryAt - Date.now()) / 1000));
      setRetrySeconds(seconds);
      if (seconds === 0) window.clearInterval(timer);
    };
    const timer = window.setInterval(tick, 250);
    tick();
    return () => window.clearInterval(timer);
  }, [activeUploadFailure]);
  const [isDraggingUpload, setIsDraggingUpload] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [initialProjectCategory, setInitialProjectCategory] = useState(null);
  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showReferralModal, setShowReferralModal] = useState(false);
  const [isReferralProgramEnabled, setIsReferralProgramEnabled] = useState(false);
  const [topUpInitialTab, setTopUpInitialTab] = useState("plans");
  const [unreadReferralRewards, setUnreadReferralRewards] = useState(0);
  const loginTriggerRef = useRef(null);
  const [showOnboarding, setShowOnboarding] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).get("onboarding") === "1") {
      setShowOnboarding(true);
    }
  }, []);
  const [pendingFile, setPendingFile] = useState(null); // holds file waiting for type selection

  const openReferralModal = useCallback(() => {
    if (!isReferralProgramEnabled) return;
    if (user?.id) markReferralPromptSeen(user.id);
    setShowReferralModal(true);
  }, [isReferralProgramEnabled, user?.id]);

  useEffect(() => {
    if (!user?.id) {
      setIsReferralProgramEnabled(false);
      setShowReferralModal(false);
      return undefined;
    }

    const controller = new AbortController();
    const loadReferralStatus = async () => {
      try {
        const response = await fetch("/api/referrals/status", {
          cache: "no-store",
          signal: controller.signal,
        });
        const result = await safeJson(response, "Could not load referral availability");
        const enabled = response.ok && result.enabled === true;
        if (!controller.signal.aborted) {
          setIsReferralProgramEnabled(enabled);
          if (!enabled) setShowReferralModal(false);
        }
      } catch (error) {
        if (error?.name !== "AbortError") {
          setIsReferralProgramEnabled(false);
          setShowReferralModal(false);
        }
      }
    };

    loadReferralStatus();
    return () => controller.abort();
  }, [user?.id]);

  // ─── Modal Specific State ───────────────────────────────────────────────────
  const [modalProjectName, setModalProjectName] = useState(null);
  const [modalTraceType, setModalTraceType] = useState("mockup_erase");
  const [projectToDelete, setProjectToDelete] = useState(null);
  const deleteInFlight = useRef(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  // ─── Public Stats State ─────────────────────────────────────────────────────
  const [publicStats, setPublicStats] = useState({ totalUsers: 0, reviewCount: 0, avatars: [] });
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const renameInFlight = useRef(false);
  const [openMenuId, setOpenMenuId] = useState(null);

  // ─── Initialization ─────────────────────────────────────────────────────────

  useHomepageMotion({
    rootRef: homeRootRef,
    view: showDashboardPlaceholder ? "returning" : user ? "member" : "guest",
    blocked: Boolean(showModal || showTopUpModal || showLoginModal || showReferralModal
      || showOnboarding || showQrModal || projectToDelete || isUploading || isDraggingUpload),
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") !== "auth-failed") return;

    const authError = params.get("auth_error") || "";
    const authDescription = params.get("auth_error_description") || "";
    const lowerMessage = `${authError} ${authDescription}`.toLowerCase();
    let message = "Sign in failed. Please try again.";

    if (lowerMessage.includes("expired") || lowerMessage.includes("otp_expired")) {
      message = "Your sign-in link expired. Please request a new one.";
    } else if (lowerMessage.includes("missing_code")) {
      message = "That sign-in link is incomplete. Please start sign in again.";
    } else if (lowerMessage.includes("invalid_request") || lowerMessage.includes("redirect")) {
      message = "Sign in redirect is not allowed. Please check the Supabase redirect URL settings.";
    } else if (authDescription) {
      message = `Sign in failed: ${authDescription}`;
    }

    toast.error(message);
    setShowLoginModal(true);

    params.delete("error");
    params.delete("auth_error");
    params.delete("auth_error_description");
    const cleanQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", cleanUrl);
  }, []);

  useEffect(() => {
    let live = true;
    const fetchSession = async () => {
      const generation = projectLoadRef.current.generation;
      const { data: { session } } = await supabase.auth.getSession();
      if (!live || generation !== projectLoadRef.current.generation) return;
      if (session) {
        const snapshot = homeDashboardSnapshot?.owner === session.user.id ? homeDashboardSnapshot : null;
        if (snapshot) {
          const cutoff = Date.now() - 3 * 24 * 60 * 60 * 1000;
          setRecentProjects(snapshot.projects?.filter(project => project.expires_at
            ? Date.parse(project.expires_at) > Date.now()
            : Date.parse(project.created_at) >= cutoff) ?? []);
          setCredits(snapshot.credits);
          if (snapshot.projects) setIsLoadingProjects(false);
        }
        setUser(session.user);
        analytics.authSession(session.user, { source: "home" });
        fetchRecentProjects(session.user.id);
        fetchCredits(session.user.id);
      } else {
        homeDashboardSnapshot = null;
        dashboardReturnPosition = null;
        setIsLoadingProjects(false);
      }
    };
    fetchSession();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const owner = projectLoadRef.current.owner;
      if (event === 'SIGNED_OUT' || owner && session?.user?.id !== owner) {
        projectLoadRef.current = { generation: projectLoadRef.current.generation + 1, owner: null };
        deletedProjectIds.current.clear();
        setProjectToDelete(null);
        setUploadFailure(null);
        homeDashboardSnapshot = null;
        dashboardReturnPosition = null;
        clearDesignProjects(); setRecentProjects([]); setProjectListErrors([]); setDesignExtractAccess(null); setDesignRefined(false); setIsLoadingProjects(false); setCredits(null); setUser(null);
      }
    });

    return () => {
      live = false;
      projectLoadRef.current = { generation: projectLoadRef.current.generation + 1, owner: null };
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user || paymentReturnHandledRef.current) return;

    const params = new URLSearchParams(window.location.search);
    const topUpResult = params.get("topup");
    if (!["dodo-return", "dodo-cancelled", "polar-return"].includes(topUpResult)) return;
    const provider = topUpResult === "polar-return" ? "polar" : "dodo";

    paymentReturnHandledRef.current = true;
    let cancelled = false;

    const clearReturnParams = () => {
      params.delete("topup");
      params.delete("paymentId");
      const query = params.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
      );
    };

    if (topUpResult === "dodo-cancelled") {
      toast.info("Dodo checkout was cancelled. No Claws were charged.");
      clearReturnParams();
      return;
    }

    const paymentId = params.get("paymentId");
    if (!paymentId) {
      toast.info("Payment confirmation is still processing. Your Claws will appear automatically.");
      clearReturnParams();
      return;
    }

    const reconcilePayment = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) throw new Error("Your session expired. Please sign in again.");

        for (let attempt = 0; attempt < 10 && !cancelled; attempt += 1) {
          const response = await fetch(
            `/api/payments/${provider}/status?paymentId=${encodeURIComponent(paymentId)}`,
            { headers: { Authorization: `Bearer ${session.access_token}` } },
          );
          const result = await safeJson(response, "Failed to confirm payment");

          if (response.ok && result.status === "paid") {
            if (result.wallet === "upscale") {
              toast.success(`${result.credits} Upscale Credits added successfully.`);
              clearReturnParams();
              return;
            }
            if (Number.isFinite(result.balance)) setCredits(result.balance);
            else fetchCredits(user.id);
            toast.success(`${result.credits} Claws added successfully.`);
            clearReturnParams();
            return;
          }
          if (response.ok && result.status === "failed") {
            toast.error("Dodo payment was not completed. No Claws were charged.");
            clearReturnParams();
            return;
          }
          if (!response.ok && response.status < 500) {
            throw new Error(result.error || "Failed to confirm payment");
          }

          await new Promise(resolve => setTimeout(resolve, 1500));
        }

        if (!cancelled) {
          toast.info("Payment is still confirming. Your Claws will be added automatically once payment clears.");
          clearReturnParams();
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Payment return reconciliation failed:", error);
          toast.error(error.message || "Could not confirm the payment yet. Please refresh shortly.");
          clearReturnParams();
        }
      }
    };

    reconcilePayment();
    return () => { cancelled = true; };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("topup")?.startsWith("dodo-")) return;

    const recoveryKey = `dodo-payment-recovery:${user.id}`;
    if (sessionStorage.getItem(recoveryKey) === "1") return;
    sessionStorage.setItem(recoveryKey, "1");
    let cancelled = false;

    const recoverPendingPayments = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;

        const requestRecovery = (accessToken) => fetch("/api/payments/dodo/status", {
          headers: { Authorization: `Bearer ${accessToken}` },
        });

        let response = await requestRecovery(session.access_token);

        // This is a best-effort background repair. The cached browser session
        // can expire between hydration and this request, so refresh once before
        // treating the response as a real reconciliation failure.
        if (response.status === 401 && !cancelled) {
          const { data: { session: refreshedSession }, error: refreshError } = await supabase.auth.refreshSession();
          if (refreshError || !refreshedSession?.access_token) {
            sessionStorage.removeItem(recoveryKey);
            return;
          }
          response = await requestRecovery(refreshedSession.access_token);
        }

        // A signed-out or invalidated session is not a payment error. A future
        // authenticated page load can safely retry the idempotent recovery.
        if (response.status === 401) {
          sessionStorage.removeItem(recoveryKey);
          return;
        }

        const result = await safeJson(response, "Failed to recover Dodo payments");
        if (!response.ok) throw new Error(result.error || "Failed to recover Dodo payments");
        if (!cancelled && result.status === "paid" && result.credits > 0) {
          if (Number.isFinite(result.balance)) setCredits(result.balance);
          else fetchCredits(user.id);
          toast.success(`Recovered ${result.credits} Claws from your completed Dodo payment.`);
        }
      } catch (error) {
        sessionStorage.removeItem(recoveryKey);
        console.warn("Dodo pending-payment recovery was deferred:", error);
      }
    };

    recoverPendingPayments();
    return () => { cancelled = true; };
  }, [user]);

  // Handle QR Sync Session Generation
  useEffect(() => {
    if (typeof window !== "undefined") {
      let syncId = localStorage.getItem("globalSyncSessionId");
      if (!syncId) {
        syncId = crypto.randomUUID();
        localStorage.setItem("globalSyncSessionId", syncId);
      }
      setSyncSessionId(syncId);
    }
  }, []);

  // Handle Routed Mobile Image
  useEffect(() => {
    const checkPendingImage = async () => {
      const pendingUrl = sessionStorage.getItem("pendingMobileImage");
      if (pendingUrl && user) {
        sessionStorage.removeItem("pendingMobileImage");
        setIsQrConnected(true);
        setShowQrModal(false);

        try {
          const response = await fetch(pendingUrl);
          const blob = await response.blob();
          const mimeType = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg";
          const file = new File([blob], "mobile-upload.jpg", { type: mimeType });

          const mobileTraceType = sessionStorage.getItem("mobileTraceType");
          if (mobileTraceType) {
            sessionStorage.removeItem("mobileTraceType");
            handleFileUpload(file, mobileTraceType === "bg_remover", mobileTraceType);
          } else {
            handleFileUpload(file);
          }
        } catch (error) {
          console.error("Failed to process routed mobile upload:", error);
          analytics.error(error, { area: "mobile_upload_routing" });
          toast.error("Failed to load received image.");
        }
      }
    };

    checkPendingImage();
    const handleEvent = () => checkPendingImage();
    window.addEventListener("mobileImageRouted", handleEvent);

    return () => {
      window.removeEventListener("mobileImageRouted", handleEvent);
    };
  }, [user]);

  // Fetch Public Stats — re-fetch whenever user returns to this tab/page
  useEffect(() => {
    const fetchStats = () => {
      const now = Date.now();
      if (publicStatsFetchRef.current.inFlight || now - publicStatsFetchRef.current.lastFetchAt < 60_000) {
        return;
      }
      publicStatsFetchRef.current.inFlight = true;
      publicStatsFetchRef.current.lastFetchAt = now;

      const statsController = new AbortController();
      const statsTimeout = setTimeout(() => statsController.abort(), 6500);

      const applyCachedStats = () => {
        try {
          const cached = JSON.parse(localStorage.getItem(PUBLIC_STATS_CACHE_KEY) || "null");
          if (cached && Number.isFinite(cached.totalUsers)) {
            setPublicStats({
              totalUsers: cached.totalUsers || 0,
              reviewCount: cached.reviewCount || 0,
              avatars: cached.avatars || []
            });
            return true;
          }
        } catch (cacheError) {
          console.warn("Failed to read cached public stats", cacheError);
        }
        return false;
      };

      fetch('/api/public-stats', { signal: statsController.signal })
        .then(res => {
          if (!res.ok) return { success: false };
          return safeJson(res, "Failed to load public stats");
        })
        .then(data => {
          if (data.success) {
            const nextStats = {
              totalUsers: data.totalUsers || 0,
              reviewCount: data.reviewCount || 0,
              avatars: data.avatars || []
            };
            setPublicStats(nextStats);
            localStorage.setItem(PUBLIC_STATS_CACHE_KEY, JSON.stringify(nextStats));
          } else {
            applyCachedStats();
          }
        })
        .catch((error) => {
          if (error?.name !== "AbortError") applyCachedStats();
        })
        .finally(() => {
          clearTimeout(statsTimeout);
          publicStatsFetchRef.current.inFlight = false;
        });
    };

    fetchStats(); // initial load

    // Re-fetch when user switches back to this tab (catches new sign-ups immediately)
    const handleVisibility = () => { if (document.visibilityState === "visible") fetchStats(); };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", fetchStats);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", fetchStats);
    };
  }, []);

  const fetchCredits = async (userId) => {
    const { data } = await supabase.from("profiles").select("credits, created_at").eq("id", userId).single();
    if (data && projectLoadRef.current.owner === userId) {
      setCredits(data.credits);
      const isNew = data.created_at && (Date.now() - new Date(data.created_at).getTime()) < 60000;
      if (isNew && !localStorage.getItem("onboarding_seen")) {
        setShowOnboarding(true);
        localStorage.setItem("onboarding_seen", "1");
      }
    }
  };

  const fetchRecentProjects = async (userId, sources = ["standard", "design"]) => {
    if (!userId) return;
    const generation = ++projectLoadRef.current.generation;
    projectLoadRef.current.owner = userId;
    setIsLoadingProjects(true);
    setProjectListErrors(previous => previous.filter(source => !sources.includes(source)));
    const isCurrent = () => generation === projectLoadRef.current.generation && projectLoadRef.current.owner === userId;

    const loadDesignProjects = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id !== userId || !isCurrent()) return null;

        const request = (path) => fetch(path, {
          signal: AbortSignal.timeout(20000), headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const access = await request("/api/design-extract?scope=access");
        if (!isCurrent()) return null;
        if ([403, 404].includes(access.status)) {
          setDesignExtractAccess(false);
          return [];
        }
        // A stale session can fail this request while the paid workspace is live.
        // Upload still requires a fresh successful access check before it starts.
        const capability = access.ok ? await access.json() : null;
        if (!capability || !isCurrent()) return null;
        if (capability.enabled === false) {
          setDesignExtractAccess(false);
          return [];
        }
        if (!capability.enabled) return null;
        setDesignRefined(Boolean(capability.refinement));

        setDesignExtractAccess(true);
        const projects = [];
        for (let offset = 0; isCurrent(); offset += 50) {
          const response = await request(`/api/design-extract?offset=${offset}`);
          // The access endpoint controls tool visibility. Failure to list
          // recent projects must not hide an already authorized tool.
          if (!response.ok) return null;
          const { projects: page } = await response.json();
          if (!Array.isArray(page)) return null;
          projects.push(...page);
          if (page.length < 50) return projects;
        }
        return null;
      } catch (err) {
        console.warn("Could not check Design Extract projects", err);
        return null;
      }
    };
    // Only fetch projects from the last 3 days since R2 objects are auto-deleted after 3 days
    const threeDaysAgo = new Date();
    threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);

    const loadStandardProjects = async () => {
      const projects = [];
      const signal = AbortSignal.timeout(20000);
      for (let offset = 0; isCurrent(); offset += 50) {
        const { data, error } = await supabase
          .from("projects")
          .select("*")
          .eq("user_id", userId)
          .gte("created_at", threeDaysAgo.toISOString())
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(offset, offset + 49)
          .abortSignal(signal);
        if (error || !Array.isArray(data)) return null;
        projects.push(...data);
        if (data.length < 50) return projects;
      }
      return null;
    };
    await Promise.all(sources.map(async source => {
      const load = source === "design" ? loadDesignProjects : loadStandardProjects;
      const projects = await load().catch(() => null);
      if (!isCurrent()) return;
      if (!projects) {
        setProjectListErrors(previous => [...previous, source]);
        return;
      }
      setRecentProjects(previous => [
        ...previous.filter(project => (project.trace_type === "design_extract") !== (source === "design")),
        ...projects.filter(project => !deletedProjectIds.current.has(project.id)),
      ]);
    }));
    if (isCurrent()) setIsLoadingProjects(false);
  };

  // ─── Auth Handlers ──────────────────────────────────────────────────────────
  const handleLogin = (event) => {
    if (event?.currentTarget instanceof HTMLElement) {
      loginTriggerRef.current = event.currentTarget;
    }
    setShowLoginModal(true);
  };

  const handleLogout = async () => {
    projectLoadRef.current = { generation: projectLoadRef.current.generation + 1, owner: null };
    deletedProjectIds.current.clear();
    setProjectToDelete(null);
    setUploadFailure(null);
    homeDashboardSnapshot = null;
    dashboardReturnPosition = null;
    setRecentProjects([]); setProjectListErrors([]); setDesignExtractAccess(null); setDesignRefined(false); setIsLoadingProjects(false);
    clearDesignProjects();
    await supabase.auth.signOut();
    analytics.reset();
    setUser(null);
    setRecentProjects([]);
  };

  // ─── Project Actions ────────────────────────────────────────────────────────
  const saveRename = async (e, id) => {
    e.stopPropagation();
    if (renameInFlight.current) return;
    const name = editValue.trim();
    if (!name) {
      setRenameError("Enter a project name.");
      return;
    }
    const project = dashboardProjects.find(item => item.id === id);
    if (!project) return;
    if (name === project.name) {
      setEditingId(null);
      return;
    }
    renameInFlight.current = true;
    setRenameSaving(true);
    setRenameError("");
    try {
      if (project.pairDraft) {
        await persistPairDraft({ ...project, name });
        setEditingId(null);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      const isDesignExtract = project.trace_type === "design_extract";
      const res = await fetch(isDesignExtract ? `/api/design-extract/${id}` : "/api/project", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "Authorization": `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ projectId: id, newName: name, ...(isDesignExtract ? { action: "rename" } : {}) })
      });
      if (!res.ok) {
        const data = await safeJson(res, "Could not rename the project. Try again.");
        setRenameError(data.error || "Could not rename the project. Try again.");
        return;
      }
      setRecentProjects(prev => prev.map(p => p.id === id ? { ...p, name } : p));
      setEditingId(null);
    } catch (err) {
      analytics.error(err, { area: "project_rename" });
      setRenameError("Could not rename the project. Try again.");
    } finally {
      renameInFlight.current = false;
      setRenameSaving(false);
    }
  };

  const deleteProject = async () => {
    if (!projectToDelete || deleteInFlight.current) return;
    const { id, pairDraft, trace_type } = projectToDelete;
    const owner = user?.id;
    deleteInFlight.current = true;
    setDeletingProject(true);
    setDeleteError("");
    try {
      if (pairDraft) {
        await removePairDraft(id);
      } else {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id !== owner || !session?.access_token) throw new Error("Sign in again before deleting this project.");
        const response = await fetch(trace_type === "design_extract" ? `/api/design-extract/${encodeURIComponent(id)}` : `/api/project?id=${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${session.access_token}` },
          signal: AbortSignal.timeout(25000),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => null);
          throw new Error(data?.error || "Couldn’t confirm deletion. Try again.");
        }
        if (projectLoadRef.current.owner !== owner) return;
        deletedProjectIds.current.add(id);
        if (trace_type === "design_extract") forgetDesignProject(id);
        setRecentProjects(previous => previous.filter(project => project.id !== id));
      }
      setProjectToDelete(null);
      setOpenMenuId(null);
    } catch (err) {
      analytics.error(err, { area: "project_delete" });
      if (projectLoadRef.current.owner === owner) setDeleteError(err.name === "TimeoutError"
        ? "Couldn’t confirm deletion. Try again."
        : err.message || "Couldn’t delete this project. Try again.");
    } finally {
      deleteInFlight.current = false;
      setDeletingProject(false);
    }
  };

  // ─── Upload Logic ───────────────────────────────────────────────────────────
  const handleDesignExtractUpload = async (file, enteredName = "") => {
    if (!designExtractEnabled || !file || isUploading || uploadInFlight.current || requireDesktopTool()) return;
    const purpose = "design_extract";
    const maxUploadBytes = resolveImageUploadLimit({ purpose });
    if (!isDashboardImage(file) || file.size > maxUploadBytes) {
      toast.error(`Use PNG, JPG or WebP up to ${formatUploadLimit(maxUploadBytes)}.`);
      return;
    }
    setShowModal(false);
    setPendingFile(null);
    setModalProjectName(null);
    const projectName = enteredName?.trim() || projectNameFromFilename(file.name);
    await runProjectUpload({ owner: ownerId, file, requestId: crypto.randomUUID(), projectName, purpose, traceType: purpose, maxUploadBytes });
  };
  const handleFileUpload = async (file, isBgRemover = false, mobileTraceType = null) => {
    if (!file || !file.type.startsWith("image/")) return;
    if (isMobileDevice) {
      toast.info("Desktop required: please use a computer or laptop to process designs.");
      return;
    }

    const finalTraceType = isBgRemover ? "bg_remover" : (mobileTraceType || modalTraceType);
    const uploadPurpose = finalTraceType === "bg_remover" ? "bg_remover" : "standard";
    const maxUploadBytes = resolveImageUploadLimit({ purpose: uploadPurpose });
    if (file.size > maxUploadBytes) {
      toast.error(`File is too large! Maximum allowed size is ${formatUploadLimit(maxUploadBytes)}.`);
      return;
    }

    if (isUploading || uploadInFlight.current) return;
    const attempt = {
      owner: ownerId,
      file,
      requestId: crypto.randomUUID(),
      projectName: (file === pendingFile && modalProjectName?.trim()) || projectNameFromFilename(file.name),
      traceType: finalTraceType,
      purpose: uploadPurpose,
      maxUploadBytes,
    };
    setShowModal(false);
    setPendingFile(null);
    setModalProjectName(null);
    await runProjectUpload(attempt);
  };

  const runProjectUpload = async attempt => {
    if (uploadInFlight.current || isUploading) return;
    uploadInFlight.current = true;
    setUploadFailure(null);
    setIsUploading(true);
    setUploadStage(attempt.imageUrl ? "Opening workspace" : "Preparing image");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session || session.user.id !== attempt.owner) {
        handleLogin();
        throw new Error("Sign in again to continue this upload.");
      }
      const token = session.access_token;

      const design = attempt.purpose === "design_extract";
      if (design && !attempt.imageUrl && !attempt.destination) {
        setUploadStage("Checking workspace access");
        const access = await fetch("/api/design-extract?scope=access", {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(20000),
        });
        checkUploadRateLimit(access);
        const data = await safeJson(access, "Could not verify Design Extract access");
        if (!access.ok || data.enabled !== true) throw new Error(data.error || "Design Extract is unavailable. Try again.");
        setUploadStage("Uploading artwork");
        attempt.imageUrl = await uploadDesignFile({ file: attempt.file, token });
      } else if (!attempt.imageUrl && !attempt.destination) {
        if (!attempt.preparedFile) {
          try {
            attempt.preparedFile = await compressImageClientSide(attempt.file, 2048, 0.85);
          } catch {
            attempt.preparedFile = attempt.file;
          }
        }
        if (attempt.preparedFile.size > attempt.maxUploadBytes) {
          toast.error(`Image is too large. Choose a file under ${formatUploadLimit(attempt.maxUploadBytes)}.`);
          return;
        }

        setUploadStage("Uploading artwork");
        attempt.imageUrl = await uploadImageToStorage({
          token,
          file: attempt.preparedFile,
          purpose: attempt.purpose,
        });
      }

      setUploadStage("Opening workspace");
      if (!attempt.destination) {
        const response = await fetch(design ? "/api/design-extract" : "/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            imageUrl: attempt.imageUrl,
            requestId: attempt.requestId,
            projectName: attempt.projectName,
            ...(!design && { traceType: attempt.traceType }),
          }),
          signal: AbortSignal.timeout(design ? 65000 : 25000),
        });
        checkUploadRateLimit(response);
        const data = await safeJson(response, "Project creation failed");
        const id = design ? data.project?.id : data.projectId;
        if (!response.ok || !id) throw new Error(data.error || "Project creation failed");
        if (projectLoadRef.current.owner !== attempt.owner) return;
        if (design) {
          const { manifest, source_url } = data.project;
          seedDesignPreview(session.user.id, { id, trace_type: "design_extract", workspaceMode: manifest?.workspaceMode, original_image_url: source_url, width: manifest?.width, height: manifest?.height });
          cacheDesignProject({ project: data.project, job: null });
        }
        const workspace = design ? "design-extract" : attempt.traceType === "bg_remover" ? "bg-remover" : "workspace";
        attempt.destination = `/${workspace}/${encodeURIComponent(id)}`;
      }
      if (projectLoadRef.current.owner !== attempt.owner) return;
      router.push(attempt.destination);
      uploadNavigationTimer.current = window.setTimeout(() => {
        uploadNavigationTimer.current = null;
        uploadInFlight.current = false;
        setIsUploading(false);
        if (projectLoadRef.current.owner === attempt.owner) setUploadFailure({ attempt, retryAt: 0 });
      }, 12000);
    } catch (error) {
      analytics.error(error, { area: "project_upload", trace_type: attempt.traceType });
      if (projectLoadRef.current.owner === attempt.owner) {
        const retryAt = error.retryAt ?? 0;
        setRetrySeconds(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)));
        setUploadFailure({ attempt, retryAt });
      }
    } finally {
      if (uploadNavigationTimer.current === null) {
        uploadInFlight.current = false;
        setIsUploading(false);
        setUploadStage("Preparing your workspace");
      }
    }
  };

  const preventOutsideFileDrop = event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
    setIsDraggingUpload(false);
  };

  const handleUploadDrag = event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    // File contents are unavailable until drop. Some browsers omit MIME types here.
    const files = Array.from(event.dataTransfer.items).filter(item => item.kind === "file");
    const supported = !isUploading && (!files.length || files.some(item => !item.type || isDashboardImage(item)));
    event.dataTransfer.dropEffect = supported ? "copy" : "none";
    setIsDraggingUpload(supported);
  };

  // Open type-selection modal with a pre-selected file (from drop or file picker)
  const openModalWithFile = (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    if (isMobileDevice) {
      toast.info("Desktop required: workspace tools are available on computer or laptop only.");
      return;
    }
    if (!user) { setShowLoginModal(true); return; }
    const maxUploadBytes = resolveImageUploadLimit({ purpose: "design_extract" });
    if (file.size > maxUploadBytes) {
      toast.error(`File is too large! Maximum allowed size is ${formatUploadLimit(maxUploadBytes)}.`);
      return;
    }
    setPendingFile(file);
    setInitialProjectCategory(null);
    setShowModal(true);
  };

  const requireDesktopTool = () => {
    if (!isMobileDevice) return false;
    toast.info("Desktop required: please use a computer or laptop to open DesaynClaw tools.");
    return true;
  };

  // ─── Render ─────────────────────────────────────────────────────────────────
  const sessionLoader = <>
    <span className={dashboardStyles.loadingEmblem}><LogoLoader size={54} filled animated={false} decorative /></span>
    <span>Opening your workspace</span>
  </>;
  if (showDashboardPlaceholder) {
    return <div className={dashboardStyles.returning} role="status">{sessionLoader}</div>;
  }

  return (
    <>
    {!user && <div className={`${dashboardStyles.returning} ${dashboardStyles.sessionPending}`} role="status">{sessionLoader}</div>}
    <div ref={homeRootRef} id="start" className={`start-screen-container ${motionStyles.root}${user ? " has-member-dashboard" : " has-guest-home"}`} onDragOver={preventOutsideFileDrop} onDrop={preventOutsideFileDrop} onClick={() => setOpenMenuId(null)}>
      {user ? (
        <MemberProjectDashboard
          key={`dashboard:${user.id}`}
          user={user}
          returnPosition={dashboardReturnPosition?.owner === user.id ? dashboardReturnPosition : null}
          onRestorePosition={position => {
            if (dashboardReturnPosition === position) dashboardReturnPosition = null;
          }}
          credits={credits}
          unreadReferralRewards={unreadReferralRewards}
          designExtractEnabled={designExtractEnabled}
          isReferralProgramEnabled={isReferralProgramEnabled}
          isUploading={isUploading}
          uploadRecovery={activeUploadFailure && {
            message: activeUploadFailure.attempt.destination
              ? "Your project is saved. Reopen it to continue."
              : activeUploadFailure.retryAt
              ? "Upload temporarily paused. Your image is ready to retry."
              : activeUploadFailure.attempt.imageUrl
                ? "Couldn’t open the workspace. Your image is already uploaded."
                : "Couldn’t upload the image. Your file is ready to retry.",
            retrySeconds,
            retryLabel: activeUploadFailure.attempt.destination ? "Open workspace" : "Retry upload",
            onRetry: () => {
              if (Date.now() >= activeUploadFailure.retryAt) runProjectUpload(activeUploadFailure.attempt);
            },
            onDismiss: () => setUploadFailure(null),
          }}
          onNewProject={() => {
            if (requireDesktopTool()) return;
            setInitialProjectCategory(null);
            setShowModal(true);
          }}
          onStartFeature={category => {
            if (requireDesktopTool()) return;
            setInitialProjectCategory(category);
            setShowModal(true);
          }}
          designRefined={designRefined}
          onUpload={() => { if (!requireDesktopTool()) fileInputRef.current?.click(); }}
          onDesignExtract={() => { if (!requireDesktopTool()) designFileInputRef.current?.click(); }}
          onTutorial={() => tutorialDialog.current?.showModal()}
          onOrbit={() => setShowOrbit(true)}
          onUpscale={() => { if (!requireDesktopTool()) router.push("/upscale"); }}
          onReferral={openReferralModal}
          onTopUp={() => { setTopUpInitialTab("plans"); setShowTopUpModal(true); }}
          onLogout={handleLogout}
          uploadDropZone={{
            "data-drag-active": isDraggingUpload,
            onDragEnter: handleUploadDrag,
            onDragOver: handleUploadDrag,
            onDragLeave: event => {
              if (!event.currentTarget.contains(event.relatedTarget)) setIsDraggingUpload(false);
            },
            onDrop: event => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              event.stopPropagation();
              setIsDraggingUpload(false);
              if (isUploading) return;
              const file = Array.from(event.dataTransfer.files).find(isDashboardImage);
              if (file) openModalWithFile(file);
            },
          }}
          projectManager={{
            publicArtworkBase,
            isLoadingProjects,
            projectListErrors,
            onRetryProjects: () => {
              if (!isLoadingProjects && projectListErrors.length) fetchRecentProjects(user.id, projectListErrors);
            },
            recentProjects: dashboardProjects,
            editingId,
            editValue,
            setEditValue: value => { setEditValue(value); setRenameError(""); },
            renameSaving,
            renameError,
            openMenuId,
            setOpenMenuId,
            onNavigate: (project, workspace, position) => {
              if (project.pairDraft) {
                if (requireDesktopTool()) return;
                setModalProjectName(project.name);
                setModalTraceType(project.mode);
                setInitialPairDraft(project);
                setShowModal(true);
                return;
              }
              if (project.trace_type === "design_extract") seedDesignPreview(user.id, project);
              if (router.openProject(getProjectWorkspacePath(project), { name: project.name || "Untitled Design", workspace })) {
                dashboardReturnPosition = { ...position, owner: user.id, projectId: project.id };
              }
            },
            onPrefetch: project => {
              if (project.trace_type !== "design_extract") return;
              router.prefetch(getProjectWorkspacePath(project));
              prefetchDesignProject(user.id, project);
            },
            onStartEditing: (event, project) => {
              event.stopPropagation();
              if (renameInFlight.current) return;
              setOpenMenuId(null);
              setEditingId(project.id);
              setEditValue(project.name || "Untitled Design");
              setRenameError("");
            },
            onCancelEditing: event => {
              event.stopPropagation();
              if (!renameInFlight.current) setEditingId(null);
            },
            onSaveRename: saveRename,
            onConfirmDelete: (event, project) => {
              event.stopPropagation();
              setDeleteError("");
              setProjectToDelete(project);
            },
          }}
        />
      ) : (
        <GuestHomepageHero onStart={handleLogin} publicStats={publicStats} />
      )}

      {/* Main Content Wrapper (For the rest of the page) */}
      {!user && (<main
        className={`home-content-frame${showQrModal ? " has-qr-sync-modal" : ""}`}
        style={{ maxWidth: "1200px", margin: "0 auto", padding: "0 20px", width: "100%" }}
      >

{!user && (
          <DesktopToolsShelf designExtractEnabled={publicDesignExtractAvailable} onDesignExtract={event => { if (!requireDesktopTool()) handleLogin(event); }}
            onGarment={(e) => {
              e?.stopPropagation?.();
              if (requireDesktopTool()) return;
              setShowLoginModal(true);
            }}
            onLogo={(e) => {
              e?.stopPropagation?.();
              if (requireDesktopTool()) return;
              setShowLoginModal(true);
            }}
            onPattern={(e) => {
              e?.stopPropagation?.();
              if (requireDesktopTool()) return;
              setShowLoginModal(true);
            }}
            onBgRemover={(e) => {
              e?.stopPropagation?.();
              if (requireDesktopTool()) return;
              setShowLoginModal(true);
            }}
          />
        )}


        {!user && <WorkspaceFeatureGrid />}
        {!user && <ProductionOverview />}

        {/* Maya — Garment Panel Agent */}
        <section id="preview" className="tool-showcase-section section-line-accent">
          <div className="tool-showcase-copy">
            <span className="section-kicker">Maya · Panel Agent</span>
            <h2>Extract Clean Garment Artwork</h2>
            <p>
              Maya isolates production artwork from jersey and apparel mockups, then
              prepares clean panels your team can refine and send to production.
            </p>
            <button
              className={`tool-showcase-button ${actionStyles.action}`}
              onClick={(e) => { e.stopPropagation(); if (requireDesktopTool()) return; if (!user) { setShowLoginModal(true); return; } setInitialProjectCategory("garment"); setShowModal(true); }}
            >
              <Scan size={18} />
              Try Garment Extract
            </button>
          </div>
          <div className="tool-showcase-media tool-extraction-preview">
            <figure className="tool-preview-frame">
              <GarmentSamplePreview />
              <figcaption>Garment Extract <span>Drag to compare</span></figcaption>
            </figure>
          </div>
        </section>

        {/* Victor — Logo Vector Agent */}
        <section className="tool-showcase-section is-reversed section-line-accent">
          <div className="tool-showcase-copy">
            <span className="section-kicker">Victor · Vector Agent</span>
            <h2>Turn Logos Into Clean Vectors</h2>
            <p>
              Victor rebuilds logos and wordmarks as sharp, scalable artwork that stays
              clean across uniforms, merchandise, signage, and large-format production.
            </p>
            <button
              className={`tool-showcase-button ${actionStyles.action}`}
              onClick={(e) => { e.stopPropagation(); if (requireDesktopTool()) return; if (!user) { setShowLoginModal(true); return; } setInitialProjectCategory("logo"); setShowModal(true); }}
            >
              <ImageIcon size={18} />
              Try Logo Vectorizer
            </button>
          </div>
          <div className="tool-showcase-media">
            <figure className="tool-preview-frame">
              <div className="tool-preview-art">
                <Image
                  src="/marketing/features/vector.webp"
                  alt="Side-by-side detail of cleaned vector edges and the original phoenix artwork"
                  fill
                  sizes="(max-width: 760px) 92vw, 560px"
                />
              </div>
              <figcaption>Logo Vectorizer <span>Edge detail comparison</span></figcaption>
            </figure>
          </div>
        </section>

        {/* Tess — Pattern Motif Agent */}
        <section className="tool-showcase-section section-line-accent">
          <div className="tool-showcase-copy">
            <span className="section-kicker">Tess · Motif Agent</span>
            <h2>Rebuild Every Pattern Detail</h2>
            <p>
              Tess reconstructs flat patterns, repeats, and graphic motifs while keeping
              the original rhythm, spacing, color relationships, and production intent.
            </p>
            <button
              className={`tool-showcase-button ${actionStyles.action}`}
              onClick={(e) => { e.stopPropagation(); if (requireDesktopTool()) return; if (!user) { setShowLoginModal(true); return; } setInitialProjectCategory("pattern"); setShowModal(true); }}
            >
              <Layers size={18} />
              Try Pattern Rebuilder
            </button>
          </div>
          <div className="tool-showcase-media">
            <figure className="tool-preview-frame">
              <div
                className="tool-preview-art tool-preview-repeat"
                role="img"
                aria-label="Seamless geometric textile repeat with interlocking charcoal, soft white, and gold bands"
              />
              <figcaption>Pattern Rebuilder <span>Seamless repeat example</span></figcaption>
            </figure>
          </div>
        </section>

        {/* Cora — Background Remover Agent */}
        <section className="tool-showcase-section is-reversed section-line-accent">
          <div className="tool-showcase-copy">
            <span className="section-kicker">Cora · Cutout Agent</span>
            <h2>Flawless Subject Cutouts</h2>
            <p>
              Cora creates clean transparent cutouts from difficult edges, fine hair,
              products, portraits, and graphics without slow manual tracing.
            </p>
            <button
              className={`tool-showcase-button ${actionStyles.action}`}
              onClick={(e) => { e.stopPropagation(); if (requireDesktopTool()) return; if (!user) { setShowLoginModal(true); return; } router.push("/bg-remover"); }}
            >
              <Scissors size={18} />
              Try Background Remover
            </button>
          </div>
          <div className="tool-showcase-media tool-extraction-preview tool-cutout-preview">
            <figure className="tool-preview-frame">
              <BeforeAfterSlider
                rasterUrl="/samples/f3fe3b3f-bf6f-4182-9cc8-79a5a8204c6c.webp"
                vectorUrl="/samples/DesaynClaw_f3fe3b3f-bf6f-4182-9cc8-79a5a8204c6c_Transparent.png"
                rasterAlt="Original fashion portrait with its studio background"
                vectorAlt="Transparent portrait cutout with the background removed"
                aspectRatio="1 / 1"
                showCheckerboard
                leftLabel="Transparent cutout"
                rightLabel="Original photo"
                description=""
              />
              <figcaption>Background Remover <span>Drag to compare</span></figcaption>
            </figure>
          </div>
        </section>

        <HowItWorksSection />

        <HomepageTutorialSection />

        {!user && <WorkspaceShowcase onOpen={handleLogin} />}

        <ProductFeaturesSection
          onNewProject={(e) => {
            e?.stopPropagation?.();
            if (requireDesktopTool()) return;
            if (!user) { setShowLoginModal(true); return; }
            setInitialProjectCategory(null);
            setShowModal(true);
          }}
          onUpscale={(e) => {
            e?.stopPropagation?.();
            if (requireDesktopTool()) return;
            if (!user) { setShowLoginModal(true); return; }
            router.push('/upscale');
          }}
          onBgRemover={(e) => {
            e?.stopPropagation?.();
            if (requireDesktopTool()) return;
            if (!user) { setShowLoginModal(true); return; }
            router.push("/bg-remover");
          }}
        />

        {/* ─── GREAT FOR SECTION ────────────────────────────────────────────── */}
        <section className="great-for-section section-line-accent">

          {/* Section Header */}
          <div className="great-for-heading">
            <span className="section-kicker">
              <span className="great-for-kicker-dot" />
              Great For
            </span>
            <h2>Built for <em>everyday production</em> work</h2>
            <p className="great-for-subtitle">
              From sublimation print shops to freelance designers — DesaynClaw handles the heavy lifting so you can focus on delivering clean, production-ready files faster.
            </p>
          </div>

          {/* Cards Grid */}
          <div className="great-for-grid">

            {/* Card 1 — Sublimation Print Shops */}
            <article className="great-for-card">
              <div className="great-for-card-top">
                <div className="great-for-icon">
                  <PrinterIcon size={20} weight="duotone" aria-hidden="true" />
                </div>
                <span className="great-for-tag">Print Ready</span>
              </div>
              <div className="great-for-card-body">
                <h3>Sublimation Print Shops</h3>
                <p>Extract flat sublimation-ready files from jersey mockups. Save hours of manual Photoshop work. Output clean, print-ready rectangles straight to your RIP software.</p>
              </div>
            </article>

            {/* Card 2 — Logos & Branding */}
            <article className="great-for-card">
              <div className="great-for-card-top">
                <div className="great-for-icon">
                  <StarIcon size={20} weight="duotone" aria-hidden="true" />
                </div>
                <span className="great-for-tag">SVG Export</span>
              </div>
              <div className="great-for-card-body">
                <h3>Logos &amp; Branding</h3>
                <p>Vectorize low-resolution logos into crisp, scalable SVGs. Enhance old or blurry brand marks into professional vector files ready for Illustrator, CorelDRAW, or embroidery.</p>
              </div>
            </article>

            {/* Card 3 — School & Sports Uniforms */}
            <article className="great-for-card">
              <div className="great-for-card-top">
                <div className="great-for-icon">
                  <ShieldCheckIcon size={20} weight="duotone" aria-hidden="true" />
                </div>
                <span className="great-for-tag">Team Orders</span>
              </div>
              <div className="great-for-card-body">
                <h3>School &amp; Sports Uniforms</h3>
                <p>Reproduce barangay, basketball, volleyball, and school uniform designs from mockup photos. Get editable flat files for any sport without touching the original artwork.</p>
              </div>
            </article>

            {/* Card 4 — Freelance Designers */}
            <article className="great-for-card">
              <div className="great-for-card-top">
                <div className="great-for-icon">
                  <MagicWandIcon size={20} weight="duotone" aria-hidden="true" />
                </div>
                <span className="great-for-tag">Freelance</span>
              </div>
              <div className="great-for-card-body">
                <h3>Freelance Designers</h3>
                <p>Remove backgrounds, upscale to 4K, and vectorize client artwork in minutes. Take on more orders and deliver faster without sacrificing quality.</p>
              </div>
            </article>

          </div>

        </section>

        <WorkflowExamplesSection />

        {!user && <GuestHomepageConversionSections onStart={handleLogin} />}

        <div className="site-closing-surface">
        <FAQSection />

        {/* ────────────────────────────────────────────────────────────────────── */}

        <section className="prefooter-cta" aria-labelledby="prefooter-cta-heading">
          <Image className="prefooter-cta-logo" src="/new-logo/wordmark-logo.png" alt="DesaynClaw" width={220} height={51} />
          <span className="prefooter-cta-kicker">Production tools for real artwork</span>
          <h2 id="prefooter-cta-heading">Turn rough artwork into production-ready files.</h2>
          <p>Trace, clean up, remove backgrounds, and upscale client artwork in one focused workspace.</p>
          <button className={actionStyles.action} type="button" onClick={() => { if (!user) { setShowLoginModal(true); return; } setInitialProjectCategory(null); setShowModal(true); }}>
            Start designing
          </button>
          <small>Private by default <i aria-hidden="true" /> No subscription required <i aria-hidden="true" /> Auto-deleted after 3 days</small>
        </section>
        <footer className="site-footer">
          <div className="site-footer-main">
            <div className="site-footer-brand">
              <img src="/new-logo/wordmark-logo.png" alt="DesaynClaw Logo" />
              <p>AI-powered production tools for clean SVG tracing, background removal, upscaling, and print-ready artwork delivery.</p>
              <address className="site-footer-address">
                <strong>Headquarters</strong>
                <span>Guihing, Hagonoy</span>
                <span>Davao del Sur 8006, Philippines</span>
              </address>
              <div className="site-footer-socials" aria-label="DesaynClaw social links">
                <a href="https://www.facebook.com/profile.php?id=61564332563389" target="_blank" rel="noreferrer" aria-label="Follow DesaynClaw on Facebook" title="Facebook">
                  <Image src="/social/facebook.svg" alt="" width={18} height={18} aria-hidden="true" />
                </a>
                <a href="https://www.instagram.com/desaynclaw/" target="_blank" rel="noreferrer" aria-label="Follow DesaynClaw on Instagram" title="Instagram">
                  <Image src="/social/instagram.svg" alt="" width={18} height={18} aria-hidden="true" />
                </a>
                <a href="https://ph.linkedin.com/in/lloyd-dumz-a8a754370" target="_blank" rel="noreferrer" aria-label="Follow DesaynClaw founder on LinkedIn" title="LinkedIn">
                  <Image src="/social/linkedin.svg" alt="" width={18} height={18} aria-hidden="true" />
                </a>
              </div>
            </div>

            <nav className="site-footer-links" aria-label="Footer links">
              <div>
                <h3>Resources</h3>
                <Link href="/privacy">Privacy Policy</Link>
                <Link href="/terms">Terms of Service</Link>
                <Link href="/refunds">Refund Policy</Link>
                <Link href="/#faq">FAQ</Link>
              </div>
              <div>
                <h3>Company</h3>
                <Link href="/team">Team</Link>
                <a href="https://m.me/105884602605306" target="_blank" rel="noreferrer">Contact</a>
                <a href="https://m.me/105884602605306" target="_blank" rel="noreferrer">Customer Support</a>
                <Link href="/#start">Start Workspace</Link>
                <Link href="/upscale">Image Upscale</Link>
              </div>
            </nav>
          </div>

          <div className="site-footer-bottom">
            <span>© DesaynClaw. All rights reserved 2024-2026</span>
          </div>
        </footer>
        </div>

      </main>)}

        {/* Hidden File Input — shows type-selector modal before uploading */}
        <input type="file" ref={fileInputRef} onChange={(e) => { if (e.target.files[0]) openModalWithFile(e.target.files[0]); e.target.value = ""; }} accept="image/*" style={{ display: "none" }} />
        <input type="file" ref={designFileInputRef} aria-label="Upload Design Extract artwork" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} onChange={event => { handleDesignExtractUpload(event.target.files?.[0]); event.target.value = ""; }} />

        {/* ─── Modals ────────────────────────────────────────────────────────── */}
        <NewProjectModal
          show={showModal}
          designExtractEnabled={designExtractEnabled}
          designRefined={designRefined}
          projectName={modalProjectName} setProjectName={setModalProjectName}
          suggestedName={pendingFile ? projectNameFromFilename(pendingFile.name) : ""}
          traceType={modalTraceType} setTraceType={setModalTraceType}
          initialCategory={initialProjectCategory}
          initialPairDraft={initialPairDraft?.owner === ownerId ? initialPairDraft : null}
          onSavePairDraft={persistPairDraft}
          onRemovePairDraft={removePairDraft}
          isUploading={isUploading}
          onClose={() => { setShowModal(false); setPendingFile(null); setModalProjectName(null); setInitialProjectCategory(null); setInitialPairDraft(null); }}
          onSelectImage={() => {
            if (requireDesktopTool()) return;
            if (pendingFile) {
              handleFileUpload(pendingFile);
            } else {
              fileInputRef.current.click();
            }
          }}
          onSelectUpscale={() => {
            if (requireDesktopTool()) return;
            stageUpscaleFile(pendingFile);
            router.push("/upscale?new=1");
          }}
          onSelectBgRemover={() => {
            if (requireDesktopTool()) return;
            if (pendingFile) handleFileUpload(pendingFile, true);
            else router.push("/bg-remover");
          }}
          onSelectDesignExtract={() => { if (requireDesktopTool()) return; if (pendingFile) handleDesignExtractUpload(pendingFile, modalProjectName); else designFileInputRef.current?.click(); }}
        />

        <OnboardingModal
          show={showOnboarding}
          onClose={() => setShowOnboarding(false)}
        />

        {showTopUpModal && (
          <TopUpModal
            show={showTopUpModal}
            user={user}
            supabase={supabase}
            initialTab={topUpInitialTab}
            onClose={() => setShowTopUpModal(false)}
            onLoginRequired={() => { setShowTopUpModal(false); setShowLoginModal(true); }}
          />
        )}

        <LoginModal
          show={showLoginModal}
          onClose={() => setShowLoginModal(false)}
          supabase={supabase}
          returnFocusRef={loginTriggerRef}
        />

        {isReferralProgramEnabled && (
          <>
            <ReferralModal
              show={showReferralModal}
              onClose={() => setShowReferralModal(false)}
              supabase={supabase}
            />

            <ReferralPromptController
              user={user}
              supabase={supabase}
              blocked={Boolean(
                showReferralModal || showModal || showTopUpModal || showLoginModal
                || showOnboarding || showQrModal || isUploading
              )}
              onOpen={openReferralModal}
            />
          </>
        )}

        <ClawRewardNotice
          user={user}
          supabase={supabase}
          blocked={Boolean(
            showReferralModal || showModal || showTopUpModal || showLoginModal
            || showOnboarding || showQrModal || isUploading
          )}
          onBalanceChange={setCredits}
          onUnreadChange={setUnreadReferralRewards}
          onViewActivity={() => {
            setTopUpInitialTab("history");
            setShowTopUpModal(true);
          }}
        />

        {user && showOrbit && <OrbitAnnouncement key={`orbit:${user.id}`} onClose={() => setShowOrbit(false)}
          onTools={() => { if (!requireDesktopTool()) { setInitialProjectCategory(null); setShowModal(true); } }}
          onTutorial={() => tutorialDialog.current?.showModal()} />}

        <WelcomeTrialNotice user={user} supabase={supabase} onBalanceChange={setCredits}
          onGoogleSignIn={() => setShowLoginModal(true)}
          blocked={Boolean(showReferralModal || showModal || showTopUpModal || showLoginModal || showOnboarding || showQrModal || isUploading)} />

        {/* Delete Confirmation Modal */}
        {projectToDelete && (
          <div className="modal-overlay">
            <div className="modal-content" style={{ maxWidth: "400px", textAlign: "center" }} aria-busy={deletingProject}>
              <div className="modal-icon text-danger" style={{ marginBottom: "15px" }}>
                <Trash2 size={48} weight="duotone" color="#D98484" />
              </div>
              <h3 style={{ marginBottom: "10px" }}>Delete Project?</h3>
              <p style={{ color: "#888", marginBottom: "25px", fontSize: "13px" }}>
                Are you sure you want to delete <strong>"{projectToDelete.name}"</strong>? {projectToDelete.pairDraft
                  ? "This will permanently remove the draft from this device."
                  : "This will permanently remove the project and its files from the cloud."} This action cannot be undone.
              </p>
              {deleteError && <p role="alert" style={{ color: "var(--dc-warning)", marginBottom: 12 }}>{deleteError}</p>}
              <div className="modal-actions" style={{ justifyContent: "center" }}>
                <button className="ui-cancel btn-secondary" onClick={() => setProjectToDelete(null)} disabled={deletingProject}>Cancel</button>
                <button className="btn-primary bg-danger" style={{ backgroundColor: "#ff4444", color: "#fff" }} onClick={deleteProject} disabled={deletingProject}>
                  {deletingProject ? "Deleting…" : deleteError ? "Retry delete" : "Delete Forever"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* QR Sync Modal */}
        {showQrModal && (
          <div className="modal-overlay qr-sync-overlay" onClick={() => setShowQrModal(false)}>
            <div className="modal-content qr-sync-modal" onClick={(e) => e.stopPropagation()}>

              {/* Minimal Close Button */}
              <button
                onClick={() => setShowQrModal(false)}
                className="qr-sync-close"
                style={{
                  position: "absolute",
                  top: "16px",
                  right: "16px",
                  background: "none",
                  border: "none",
                  color: "#666",
                  cursor: "var(--dc-cursor-pointer, pointer)",
                  padding: "4px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "50%",
                  transition: "all 0.2s"
                }}
                onMouseEnter={(e) => { e.currentTarget.style.color = "#fff"; e.currentTarget.style.background = "rgba(255,255,255,0.1)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = "#666"; e.currentTarget.style.background = "none"; }}
              >
                <X size={20} />
              </button>

              <h3 className="qr-sync-title">Scan to Upload</h3>
              <p className="qr-sync-copy">
                Point your phone's camera at this QR code. Take a picture of your logo or business card, and it will magically appear here.
              </p>

              <div className="qr-sync-code">
                <QRCode
                  value={`${typeof window !== 'undefined' ? window.location.origin : ''}/mobile?sync=${syncSessionId}`}
                  size={220}
                  bgColor="#ffffff"
                  fgColor="#000000"
                  level="H"
                />
              </div>

              {isQrConnected ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", color: "#22c55e" }}>
                  <CheckCircle2 size={18} /> <span style={{ fontWeight: "bold" }}>Receiving Image...</span>
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", color: "#888" }}>
                  <Monitor size={16} className="animate-pulse" /> <span>Waiting for your phone...</span>
                </div>
              )}

            </div>
          </div>
        )}

        {/* Uploading Overlay */}
        {isUploading && !showModal && (
          <div className="modal-overlay workspace-opening-overlay" style={{ zIndex: 9999 }}>
            <section className="workspace-opening-card" role="status" aria-live="polite" aria-busy="true">
              <span className="workspace-opening-icon" aria-hidden="true"><span /><img src="/favicon-feature.png" width={30} height={30} alt="" /></span>
              <div><small>DESAYNCLAW · WORKSPACE</small><h2>{uploadStage}</h2><p>Preparing your artwork for the editor.</p></div>
              <div className="workspace-opening-track" aria-hidden="true"><span /></div>
            </section>
          </div>
        )}





      {user && <dialog ref={tutorialDialog} className={projectDashboardStyles.tutorialDialog}
        aria-label="Tutorial" data-home-native-scroll
        onClose={event => event.currentTarget.querySelector("video")?.pause()}>
        <button type="button" className={projectDashboardStyles.tutorialClose}
          onClick={() => tutorialDialog.current.close()} aria-label="Close tutorial"><X size={18} /></button>
        <HomepageTutorialSection />
      </dialog>}

      {/* AI Guidelines Popup */}
      <AIDisclaimerModal />

      {/* ─── SEO: FAQ Structured Data (JSON-LD) ─────────────────────────────── */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            "mainEntity": [
              {
                "@type": "Question",
                "name": "What is DesaynClaw?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "DesaynClaw is an AI-powered tool for sublimation jersey design extraction, vector auto-tracing, logo enhancement, background removal, and 4K image upscaling. It's built specifically for print shops and apparel designers who need clean, print-ready files fast.",
                },
              },
              {
                "@type": "Question",
                "name": "How do I extract a flat sublimation design from a jersey mockup?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "Simply upload your jersey mockup image to DesaynClaw, choose 'Flat Extract' mode, and our AI will automatically remove the 3D shirt shape, correct the perspective, and output a clean flat rectangular sublimation print file ready for production.",
                },
              },
              {
                "@type": "Question",
                "name": "Can DesaynClaw convert my logo to SVG vector?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "Yes! DesaynClaw can auto-trace your PNG or JPG logo into a clean, scalable SVG vector file. It removes compression artifacts, enhances the design, and outputs a production-ready SVG you can open in Adobe Illustrator, CorelDRAW, or Inkscape.",
                },
              },
              {
                "@type": "Question",
                "name": "Does DesaynClaw support background removal for sublimation designs?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "Yes. DesaynClaw has a built-in AI background remover that can cleanly cut out jersey designs, logos, and product photos to produce transparent PNG files — no Photoshop required.",
                },
              },
              {
                "@type": "Question",
                "name": "Can I upscale a low-resolution sublimation design?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "Absolutely. DesaynClaw's AI upscaler can enhance any low-resolution sublimation design, jersey artwork, or logo to 4K quality — making it suitable for large format printing without quality loss.",
                },
              },
              {
                "@type": "Question",
                "name": "Is DesaynClaw free to use?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "DesaynClaw offers free credits on sign up so you can try all the tools. Additional credits can be purchased at an affordable rate, making it accessible for small print shops and solo designers.",
                },
              },
              {
                "@type": "Question",
                "name": "What file formats does DesaynClaw support?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "DesaynClaw accepts PNG and JPG image uploads. It outputs SVG vector files, 4K PNG images, and transparent PNG cutouts depending on the tool you use.",
                },
              },
            ],
          }),
        }}
      />
      {/* ─── SEO: HowTo Structured Data ─────────────────────────────────────── */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "HowTo",
            "name": "How to Extract a Flat Sublimation Design from a Jersey Mockup",
            "description":
              "Use DesaynClaw's AI to extract a clean, flat sublimation print file from any jersey photo or mockup in minutes.",
            "totalTime": "PT2M",
            "tool": {
              "@type": "HowToTool",
              "name": "DesaynClaw AI Tracer",
            },
            "step": [
              {
                "@type": "HowToStep",
                "position": 1,
                "name": "Upload Your Jersey Image",
                "text": "Upload a photo or mockup of the jersey you want to extract. Supported formats: PNG, JPG.",
                "url": "https://desaynclaw.com",
              },
              {
                "@type": "HowToStep",
                "position": 2,
                "name": "Choose Flat Extract Mode",
                "text": "Select the 'Flat Extract' or 'Auto-Trace' option and let the AI remove the 3D shirt shape and correct perspective.",
                "url": "https://desaynclaw.com",
              },
              {
                "@type": "HowToStep",
                "position": 3,
                "name": "Review and Upscale",
                "text": "Review the AI-generated flat design and optionally upscale it to 4K for high-resolution sublimation printing.",
                "url": "https://desaynclaw.com",
              },
              {
                "@type": "HowToStep",
                "position": 4,
                "name": "Export as SVG or PNG",
                "text": "Download your clean, print-ready flat design as an SVG vector or 4K PNG file.",
                "url": "https://desaynclaw.com",
              },
            ],
          }),
        }}
      />
    </div>
    </>
  );
}
