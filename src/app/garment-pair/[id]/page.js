"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CheckCircleIcon, ClockIcon, DownloadIcon, WarningCircleIcon } from "@/components/icons";
import { createClient } from "@/utils/supabase/client";
import StudioShell from "@/components/shared/StudioShell";
import SplitViewCanvas from "@/components/workspace/SplitViewCanvas";
import PropertiesPanel from "@/components/workspace/PropertiesPanel";
import ReviewButton from "@/components/workspace/ReviewButton";
import ImageToolSettingsToggle from "@/components/image-tools/ImageToolSettingsToggle";
import Workspace from "../../workspace/[id]/page";
import { useAppRouter } from "@/hooks/useAppRouter";
import { useProjectOpeningReady } from "@/hooks/useProjectOpening";
import "../../workspace/[id]/garment-workspace.css";
import styles from "./results.module.css";

const statusLabels = {
  processing: "Queued or processing",
  completed: "Ready",
  refunded: "Could not extract · 1 Claw refunded",
  refund_pending: "Could not extract · Refund pending",
};

export default function GarmentPairResults() {
  const { id } = useParams();
  const router = useAppRouter();
  const [sides, setSides] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");
  const [sidebarPhase, setSidebarPhase] = useState("open");
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [showDuringExtraction, setShowDuringExtraction] = useState(false);
  const [pollVersion, setPollVersion] = useState(0);
  const [retryingSide, setRetryingSide] = useState(null);
  const [retryError, setRetryError] = useState(null);

  useEffect(() => {
    const requestedSide = new URLSearchParams(window.location.search).get("side");
    setSelected(["front", "back"].includes(requestedSide) ? requestedSide : null);
    let active = true;
    let timer;
    const controller = new AbortController();
    async function poll() {
      try {
        const { data } = await createClient().auth.getSession();
        const token = data.session?.access_token;
        if (!token) throw new Error("Sign in to view your extraction.");
        const response = await fetch(`/api/garment-pair?id=${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (!active) return;
        setError("");
        setSides(result.sides);
        const retryAt = Math.min(...result.sides.map(side => side.moderation?.retryAt ?? Infinity));
        if (result.sides.some(side => side.finishStage || ["processing", "refund_pending"].includes(side.status))) {
          timer = setTimeout(poll, 5000);
        } else if (Number.isFinite(retryAt)) {
          timer = setTimeout(poll, Math.max(1000, retryAt - Date.now()));
        }
      } catch (err) {
        if (!active) return;
        setError(err.message || "Could not load extraction status.");
        timer = setTimeout(poll, 10000);
      }
    }
    poll();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [id, pollVersion]);

  const processing = sides.find(side => side.status === "processing");
  const isProcessing = Boolean(processing);
  useEffect(() => {
    if (!isProcessing) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const retract = window.setTimeout(() => setSidebarPhase("retracting"), 1000);
    const finish = window.setTimeout(() => setSidebarPhase("retracted"), reduced ? 1000 : 1560);
    return () => {
      window.clearTimeout(retract);
      window.clearTimeout(finish);
      setSidebarPhase("open");
    };
  }, [id, isProcessing]);
  const current = sides.find(side => side.side === selected) || processing || sides.find(side => side.finishStage) || sides[0];
  const extractedSide = sides.find(side => side.side !== current?.side && side.status === "completed" &&
    side.project?.generated_image_url && side.project.generated_image_url !== "REFUNDED");
  const showCompletedWorkspace = current?.status === "completed" && Boolean(current.projectId);
  useProjectOpeningReady(Boolean(error || current) && !showCompletedWorkspace);
  const retractSidebar = Boolean(processing && processing === current && sidebarPhase !== "open" && !showDuringExtraction);
  const status = current ? statusLabels[current.status] : "Loading extraction status…";
  const failedSide = ["refunded", "refund_pending"].includes(current?.status);
  const savedCrop = failedSide ? current.project?.original_image_url : null;
  const cropExtension = savedCrop?.match(/\.(png|jpe?g|webp)(?:$|\?)/i)?.[1] || "png";
  const sideName = current?.side === "front" ? "Front" : "Back";
  const moderation = current?.moderation;
  const canRetry = savedCrop && current.status === "refunded" && current.attemptId && !moderation?.retryAt;
  const failureMessage = failedSide && [
    moderation ? `The AI provider's automated content check stopped ${sideName.toLowerCase()} extraction.` : `${sideName} extraction failed.`,
    current.status === "refunded" ? "1 Claw refunded." : "Refund pending.",
    moderation?.retryAt && "The same crop was declined twice. Retry will be available in a few minutes.",
    moderation?.reference && `Reference: ${moderation.reference}.`,
  ].filter(Boolean).join(" ");
  async function retrySide() {
    if (retryingSide || !canRetry) return;
    const { side, attemptId } = current;
    setRetryingSide(side);
    setRetryError(null);
    try {
      const { data } = await createClient().auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in to retry extraction.");
      const response = await fetch("/api/garment-pair", {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id, side, attemptId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409 || result.retryAt) setPollVersion(version => version + 1);
        throw new Error(result.error || "Could not confirm the retry. Try again to resume this request.");
      }
      setSides(previous => previous.map(item => item.attemptId === attemptId
        ? { ...item, attemptId: result.attemptId, status: "processing", url: null, moderation: null }
        : item));
      setPollVersion(version => version + 1);
    } catch (err) {
      setRetryError({ side, message: err.message });
    } finally {
      setRetryingSide(null);
    }
  }
  const failureActions = failedSide && <div className={styles.failureActions}>
    {canRetry && (
      <button className={styles.failureAction} type="button" disabled={Boolean(retryingSide)} onClick={retrySide}>
        {retryingSide === current.side ? `Starting ${sideName} retry…` : `Retry ${sideName} · 1 Claw`}
      </button>
    )}
    {savedCrop && <a className={styles.failureAction}
      href={`/api/proxy?url=${encodeURIComponent(savedCrop)}&download=garment-${current.side}-crop.${cropExtension}`}>
      Download {current.side} crop
    </a>}
    {moderation && <a className={styles.failureAction} href="mailto:support@desaynclaw.com">Contact support</a>}
    <Link href="/#start" className={styles.failureAction}>Return to projects</Link>
    {retryError?.side === current.side && <span role="alert">{retryError.message}</span>}
  </div>;
  const closeSettings = () => {
    setSettingsOpen(false);
    setShowDuringExtraction(false);
  };
  const download = failedSide ? <div className={styles.sidebarDownload}>
    <button type="button" disabled><DownloadIcon size={16} aria-hidden="true" /> Download {current.side}</button>
  </div> : current?.status === "completed" && current.url && (
    <div className={styles.sidebarDownload}>
      <a href={`/api/proxy?url=${encodeURIComponent(current.url)}&download=garment-${current.side}.${/\.jpe?g(?:$|\?)/i.test(current.url) ? "jpg" : "png"}`}>
        <DownloadIcon size={16} aria-hidden="true" />
        Download {current.side}
      </a>
    </div>
  );
  const sideControls = (disabled = false) => <div className={styles.sides} aria-label="Garment side" role="group">
    {sides.map(({ side, status: sideStatus, finishStage, finishFailed }) => {
      const Icon = finishFailed ? WarningCircleIcon : finishStage || sideStatus === "processing" ? ClockIcon
        : sideStatus === "completed" ? CheckCircleIcon : WarningCircleIcon;
      const description = finishFailed ? "Flat Extract ready · HD or SVG needs a retry"
        : finishStage === "step2" ? "HD Upscale" : finishStage === "step3" ? "Vector SVG" : statusLabels[sideStatus] || "Status unavailable";
      return <button key={side} type="button" disabled={disabled} aria-pressed={current?.side === side}
        aria-description={description} title={description} data-status={sideStatus}
        onClick={() => {
          const url = new URL(window.location.href);
          url.searchParams.set("side", side);
          window.history.replaceState(null, "", url);
          setSelected(side);
        }}>
        <Icon size={14} weight="duotone" aria-hidden="true" />
        {side === "front" ? "Front" : "Back"}
      </button>;
    })}
  </div>;
  const flatFor = side => {
    const item = sides.find(entry => entry.side === side && entry.status === "completed");
    return item?.project?.generated_image_url || item?.url;
  };
  const front = flatFor("front"), back = flatFor("back");
  const renderPairActions = disabled => <div className={styles.sidebarActions}>
    {sideControls(disabled)}{download}
    {front && back && <ReviewButton pair className={styles.seamButton}
      disabled={disabled} sourceUrl={front} resultUrl={back}>Check side seams</ReviewButton>}
  </div>;

  if (showCompletedWorkspace) {
    return <Workspace pairedSide={current} renderPairActions={renderPairActions} />;
  }

  return <StudioShell className="garment-workspace-ui garment-pair-workspace" title="Garment Extract · Front + Back"
    onHome={() => router.push("/")} showCredits={false}
    statusLeft={<span role={error ? "alert" : "status"}>{error || status}</span>}>
    <main className="main-workspace" style={{ padding: 0 }}>
      <div className="canvas-area" style={{ padding: 0 }}>
        {current?.project ? <SplitViewCanvas key={current.projectId} project={current.project}
          traceState={processing === current && sidebarPhase === "retracted" ? "step1" : "idle"}
          flatExtractLabel={current.side === "front" ? "Front Flat Extract" : "Back Flat Extract"}
          extractedSide={extractedSide?.side}
          nodeErrors={failedSide ? { step1: failureMessage } : undefined}
          failureActions={failureActions} />
          : <div className="empty-state"><h3>{status}</h3>{failureActions}</div>}
      </div>
      {(current?.project || failedSide) && <div className={`garment-settings-dock ${styles.pairSidebar}`}
        aria-label="AI Trace Settings" data-retracted={retractSidebar ? "true" : undefined}
        inert={retractSidebar} hidden={!settingsOpen}>
        <PropertiesPanel project={current.project} traceState={isProcessing ? "step1" : "idle"}
          userCredits={null} readOnly={!failedSide} compact outputUnavailable={failedSide} onClose={closeSettings}
          primaryAction={renderPairActions(false)} />
      </div>}
      {(!settingsOpen || retractSidebar) && <ImageToolSettingsToggle title="AI Trace Settings" onOpen={() => {
        setSettingsOpen(true);
        setShowDuringExtraction(true);
      }} />}
    </main>
  </StudioShell>;
}
