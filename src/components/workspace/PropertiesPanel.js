"use client";

import Image from "next/image";
import { memo, useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { computeNudgePlacement } from "@/lib/anchoredNudge";
import { readAccuracy } from "@/lib/garmentAccuracy";
import DesignExtractEntry from "@/components/marketing/DesignExtractEntry";
import {
  CircleNotchIcon as Loader2,
  SparkleIcon as Sparkles,
  XIcon as X,
  CaretDownIcon as ChevronDown,
  CaretRightIcon,
  ArrowUpRightIcon,
  WarningCircleIcon as AlertCircle,
  DownloadIcon as Download,
  CheckIcon,
  ImageSquareIcon as ImagePlus,
  ListChecksIcon as ListChecks,
  PlayCircleIcon,
  PaletteIcon as Palette,
  ColumnsIcon as SplitSquareHorizontal,
  CheckCircleIcon as CheckCircle2,
  CirclesThreeIcon,
  BezierCurveIcon,
  FileZipIcon,
  StackIcon,
} from "@/components/icons";
import GoogleDriveMark from "./integrations/GoogleDriveMark";
import CompareModal from "./CompareModal";
import { exportGarmentPng } from "./exportGarmentPng";
import { canCompareArtwork, pendingOutputLabel, savedRaster } from "./garmentResults";
import PrintReadinessInspector from "./PrintReadinessInspector";
import ReviewButton from "./ReviewButton";
import { ArchiveMark, PaletteMark, CompareMark } from "./GarmentActionIcons";
import { getGoogleDriveConnectUrl, getIntegrationStatus } from "@/lib/integrations/clientApi";
import { GARMENT_CLAWS, getTraceResumePlan } from "@/lib/traceResume";
import { SIDE_EXTENSIONS } from "@/lib/garmentSides";
import { isCompleteDesignProject, isGarmentProject } from "@/lib/artworkEdits";
import aiOutlineStyles from "@/components/ui/AiOutlineButton.module.css";
import panelStyles from "./PropertiesPanel.module.css";

const GOOGLE_DRIVE_RECONNECT_REQUIRED = "GOOGLE_DRIVE_RECONNECT_REQUIRED";

/* ─── Component ───────────────────────────────────────────────────────────── */
const PropertiesPanel = memo(function PropertiesPanel({
  project,
  traceState,
  isSavingCrop,
  isEditingArtwork = false,
  artworkEditingEnabled = false,
  onOpenArtworkEditor,
  userCredits,
  consoleRef,
  onExecuteTrace,
  onReplayExtend,
  onDownloadSvg,
  onDownloadPsd,
  onSaveToDrive,
  onDownloadAll,
  onOpenCompare,
  comparisonOpen = false,
  onCloseCompare,
  onOpenPalettePreview,
  onOpenCrop,
  reviewCrop = false,
  onOpenTopUp,
  onClose,
  closeButtonRef,
  readOnly = false,
  primaryAction,
  outputUnavailable = false,
  compact = false,
}) {
  const [vectorColors, setVectorColors] = useState("auto");
  const [svgEngine, setSvgEngine] = useState("standard");
  const [tier, setTier] = useState(null);
  const [downloading, setDownloading] = useState(null);
  const downloadInFlight = useRef(false);
  const [comparisonMessage, setComparisonMessage] = useState(null);
  const [actionMessage, setActionMessage] = useState(null);
  const actionCallout = useRef(null);
  const cancelHandoff = useRef(null);

  useLayoutEffect(() => {
    if (!actionMessage) return;
    const callout = actionCallout.current;
    const sidebar = actionMessage.anchor.closest(".workspace-properties-panel");
    const dock = sidebar?.closest(".garment-settings-dock") || sidebar;
    const place = () => {
      const trigger = actionMessage.anchor.getBoundingClientRect();
      if (!trigger.width || !dock?.getBoundingClientRect().width || dock.dataset.retracted === "true") {
        callout.style.visibility = "hidden";
        return;
      }
      const { left, top, side, arrowY } = computeNudgePlacement({
        anchor: { left: sidebar.getBoundingClientRect().left, right: trigger.right, top: trigger.top, height: trigger.height },
        nudge: callout.getBoundingClientRect(),
        viewport: { width: window.innerWidth, height: window.innerHeight },
      });
      callout.style.left = `${left}px`;
      callout.style.top = `${top}px`;
      callout.style.setProperty("--action-arrow-y", `${arrowY}px`);
      callout.style.visibility = "visible";
      callout.dataset.arrow = side;
    };
    place();
    if (actionMessage.confirm) cancelHandoff.current?.focus();
    const observer = new ResizeObserver(place);
    if (dock) observer.observe(dock);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [actionMessage]);
  const [integrationStatus, setIntegrationStatus] = useState({ loading: true });
  const [driveRequiresReconnect, setDriveRequiresReconnect] = useState(false);

  const isPatternWorkspace = project?.trace_type === "pattern";
  const isLogoWorkspace = project?.trace_type === "logo";
  const garmentPanel = isGarmentProject(project) && !compact;
  const studioPanel = garmentPanel || (isLogoWorkspace && !compact);
  const completeDesign = isCompleteDesignProject(project);

  const settings = tier && tier.projectId === project?.id ? tier : {};
  const { resolution = "1K", sideExtension = 0 } = settings;
  const locked = garmentPanel ? readAccuracy(project.id, project.original_image_url)?.locks.length : 0;
  const standardPlan = getTraceResumePlan(project, "standard", resolution);
  const precisionPlan = getTraceResumePlan(project, "precision", resolution);
  const retrySvgOnly = standardPlan.resumeVectorization;
  const resumeFromExtract = standardPlan.resumeUpscale;
  const resumeSavedOutput = retrySvgOnly || resumeFromExtract;
  const standardCreditCost = standardPlan.creditCost;
  const precisionCreditCost = precisionPlan.creditCost;
  const creditCost = svgEngine === "precision" ? precisionCreditCost : standardCreditCost;
  const noCredits = userCredits !== null && userCredits < creditCost;
  const isCropped = project?.original_image_url?.includes("crop") || project?.generated_image_url || project?.upscaled_image_url;
  const isBusy = traceState !== "idle" || isSavingCrop || isEditingArtwork;
  const hasSvg = Boolean(project?.svg_url);          // ← permanent gate: SVG already exists
  const pendingOutput = !isBusy && !readOnly && !outputUnavailable && pendingOutputLabel(project);
  const hdPngUrl = studioPanel && !readOnly && !outputUnavailable &&
    project?.upscaled_image_url && project.upscaled_image_url !== "REFUNDED" &&
    project.upscaled_image_url !== project.generated_image_url ? project.upscaled_image_url : null;
  const canUsePaletteStudio = hasSvg;
  const showResolution = garmentPanel && project?.trace_type === "mockup" && !project.garment_pair_role &&
    !readOnly && !outputUnavailable && !hasSvg && !resumeSavedOutput;
  const showPrintingGuide = hasSvg || outputUnavailable;
  const checklistTitle = showPrintingGuide ? "Before printing" : "Before tracing";
  const checklistItems = isPatternWorkspace
    ? showPrintingGuide
      ? ["Check details at print size.", "Check the edges where the pattern repeats."]
      : ["Keep the full repeat inside the crop.", "Line up the crop with the pattern edges."]
    : isLogoWorkspace
    ? showPrintingGuide
      ? ["Check lettering and thin strokes.", "Verify the logo’s proportions."]
      : ["Keep the full logo inside the crop.", "Leave a small margin around the logo."]
    : showPrintingGuide
      ? ["Check details at print size.", "Check fit on your panel template."]
      : showResolution && sideExtension
      ? ["Keep logos inside the crop.", "Check extended edges before printing."]
      : ["Keep the full design inside the crop.", completeDesign || studioPanel ? "Leave room around fine details." : "Leave room around small text and thin lines."];
  const showPsdExport = Boolean(onDownloadPsd || outputUnavailable);
  const brandedActions = isPatternWorkspace || isLogoWorkspace || showPsdExport;

  const cropWarningCopy = isPatternWorkspace
    ? "Crop to the exact artwork boundary before retracing."
    : isLogoWorkspace
    ? "Exclude unrelated marks and text."
    : compact || project?.garment_pair_role
      ? null
      : showResolution && sideExtension
      ? `+${sideExtension}% per side · Same center size.`
      : "Crop one garment side at a time.";
  const hasCurrentDriveExport = String(project?.google_drive_export_signature || "").startsWith("gdrive:v2:");
  const driveFolderUrl = hasCurrentDriveExport ? project?.google_drive_folder_url || "" : "";
  const projectReadyForDrive = Boolean(project?.svg_url || project?.upscaled_image_url || project?.generated_image_url || project?.zip_url);
  const driveStatusLoading = integrationStatus?.loading === true;
  const driveConnected = Boolean(integrationStatus?.googleDrive?.connected);
  const driveConfigured = integrationStatus?.configured?.googleDrive !== false;
  const driveButtonDisabled = driveStatusLoading || !driveConfigured || Boolean(downloading) || (driveConnected && !driveFolderUrl && (!onSaveToDrive || !projectReadyForDrive));

  useEffect(() => {
    let cancelled = false;

    const loadIntegrationStatus = async () => {
      try {
        const data = await getIntegrationStatus();
        if (!cancelled) {
          setIntegrationStatus({ ...data, loading: false });
          setDriveRequiresReconnect(false);
        }
      } catch {
        if (!cancelled) setIntegrationStatus({ loading: false });
      }
    };

    loadIntegrationStatus();
    window.addEventListener("focus", loadIntegrationStatus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", loadIntegrationStatus);
    };
  }, []);

  const handleDownloadClick = async (type, handler, anchor, successMessage = "") => {
    if (downloadInFlight.current) return;
    downloadInFlight.current = true;
    setDownloading(type);
    const notify = message => {
      if (!anchor.isConnected) return;
      if (comparisonOpen) setComparisonMessage(message);
      else setActionMessage({ anchor, ...message });
    };
    setComparisonMessage(null);
    setActionMessage(null);
    try {
      const result = await handler();
      if (successMessage) {
        const count = result?.files?.length;
        notify({ text: result?.persistenceWarning || (count ? `${successMessage} (${count} files).` : successMessage) });
      }
    } catch (error) {
      const needsDriveSetup = error?.code === "GOOGLE_DRIVE_API_DISABLED";
      const needsDriveReconnect =
        error?.code === GOOGLE_DRIVE_RECONNECT_REQUIRED ||
        /expired|revoked|not connected/i.test(error?.message || "");

      if (needsDriveReconnect) {
        setDriveRequiresReconnect(true);
        setIntegrationStatus((current) => ({
          ...current,
          googleDrive: {
            ...(current?.googleDrive || {}),
            connected: false,
            email: null,
            connectedAt: null,
          },
        }));
      }

      const text = needsDriveSetup
        ? "Google Drive API is disabled in Google Cloud. Enable it, wait a minute, then retry."
        : needsDriveReconnect
          ? "Google Drive session expired. Please reconnect Google Drive, then save again."
        : error?.message || "Action failed. Please try again.";
      notify({ text: type === "psd" ? `${text} Try Export as SVG to download the vector artwork.` : text, error: true });
    } finally {
      downloadInFlight.current = false;
      setDownloading(null);
    }
  };

  const handleDriveClick = (event) => {
    if (driveFolderUrl) {
      window.open(driveFolderUrl, "_blank", "noopener,noreferrer");
      return;
    }
    setDriveRequiresReconnect(false);
    if (!driveConfigured) {
      setActionMessage({ anchor: event.currentTarget, text: "Google Drive is not configured on the server yet.", error: true });
      return;
    }
    if (!driveConnected) {
      const nextPath = `${window.location.pathname}${window.location.search || ""}`;
      window.location.href = getGoogleDriveConnectUrl(nextPath);
      return;
    }
    handleDownloadClick("drive", onSaveToDrive, event.currentTarget, "Saved to Google Drive");
  };

  const driveButtonLabel = driveFolderUrl
    ? "Open Drive folder"
    : downloading === "drive"
      ? "Saving to Drive"
      : driveStatusLoading
        ? "Checking Drive"
        : !driveConfigured
          ? "Google Drive unavailable"
          : !driveConnected
            ? driveRequiresReconnect
              ? "Reconnect Google Drive"
              : "Connect Google Drive"
            : "Save to Google Drive";

  const driveButtonText = ({
    "Open Drive folder": "Drive folder",
    "Google Drive unavailable": "Unavailable",
    "Reconnect Google Drive": "Reconnect Drive",
    "Connect Google Drive": "Connect Drive",
    "Save to Google Drive": "Save to Drive",
  })[driveButtonLabel] || driveButtonLabel;

  const traceButtonLabel = hasSvg
    ? "SVG Generated"
    : isSavingCrop
      ? "Saving Crop…"
      : traceState !== "idle"
        ? "Processing…"
        : noCredits
          ? "Get More Claws"
          : !isCropped
            ? "Crop Image First"
              : retrySvgOnly
                ? creditCost === 0 ? "Retry SVG — No Claws" : "Retry Precision SVG  (−1 Claw)"
                : resumeFromExtract
                  ? creditCost === 0 ? "Resume HD + SVG — No Claws" : "Resume HD + Precision SVG  (−1 Claw)"
                : `${isPatternWorkspace ? "Run Pattern Retrace" : "Run Auto-Trace"}  (−${creditCost} Claw${creditCost > 1 ? "s" : ""})`;

  const printChecklist = pendingOutput ? (
    <aside className={panelStyles.printChecklist} aria-label="Saved artwork">
      <h3><CheckCircle2 size={15} aria-hidden="true" /> PNG ready to download</h3>
      <p className={panelStyles.printNote} role="status">{pendingOutput}</p>
      <p className={panelStyles.printNote}>Continue from the saved image without running Flat Extract again.</p>
    </aside>
  ) : (
    <aside className={panelStyles.printChecklist} data-print-ready={showPrintingGuide || undefined} aria-label={checklistTitle}>
      <h3>
        <ListChecks size={15} aria-hidden="true" /> {checklistTitle}
        {showResolution && onReplayExtend && (
          <button type="button" className={panelStyles.extendGuide} onClick={onReplayExtend}
            disabled={isBusy} aria-label="Replay Extend sides demo">
            <PlayCircleIcon size={14} aria-hidden="true" /> Watch demo
          </button>
        )}
        {hasSvg && !outputUnavailable && !readOnly && (
          <PrintReadinessInspector project={project} disabled={isBusy} />
        )}
      </h3>
      <ul role="list">
        {studioPanel && !showPrintingGuide && cropWarningCopy && (
          <li><AlertCircle size={13} color="var(--dc-warning, #D98484)" aria-hidden="true" /><span>{cropWarningCopy}</span></li>
        )}
        {checklistItems.map(item => (
          <li key={item}><CheckIcon size={13} aria-hidden="true" /><span>{item}</span></li>
        ))}
      </ul>
      {showPrintingGuide && <p className={panelStyles.printNote}>Confirm final dimensions with your print shop.</p>}
    </aside>
  );

  // Both views share download locks, Drive state and export eligibility.
  const renderExportTools = comparing => (
    <>
      <div className={comparing || brandedActions || completeDesign ? panelStyles.artworkActions : undefined}>
      {!comparing && completeDesign && !outputUnavailable && <button data-ai-outline className={`pp-svg-btn ${aiOutlineStyles.outline}`} onClick={onOpenArtworkEditor}
        disabled={isBusy || !artworkEditingEnabled || !project?.generated_image_url || project.generated_image_url === "REFUNDED"}
        title={!project?.generated_image_url || project.generated_image_url === "REFUNDED" ? "Available after flat extraction finishes" : !artworkEditingEnabled ? "Artwork editing is not enabled for this account yet" : isBusy ? "Wait for processing to finish" : "Select areas and edit your extracted artwork"}>
        <span className={`pp-edit-artwork-label ${aiOutlineStyles.label}`}><ImagePlus size={16} /> Edit artwork</span>
      </button>}
      {!comparing && studioPanel && <h3 className={panelStyles.exportHeading}>Export &amp; tools</h3>}
      {/* Export as SVG */}
      <button className={comparing ? panelStyles.exportFormat : `pp-svg-btn${brandedActions ? ` ${panelStyles.exportFormat}` : ""}`}
        onClick={event => handleDownloadClick("svg", onDownloadSvg, event.currentTarget)}
        disabled={outputUnavailable || !project?.svg_url || !!downloading}
        style={comparing || completeDesign || brandedActions ? undefined : { marginBottom: "6px" }}>
        {downloading === "svg"
          ? <span className="pp-spin"><Loader2 size={16} /></span>
          : comparing || brandedActions ? <span className={panelStyles.exportMarks} aria-hidden="true">
            <span className={panelStyles.exportMark}><Image src="/brand-logos/adobe-illustrator.svg" width={20} height={20} alt="" /></span>
            <span className={panelStyles.exportMark}><Image src="/brand-logos/coreldraw-color.png" width={20} height={20} alt="" /></span>
          </span> : <Download size={16} />}
        Export as SVG
      </button>
      {showPsdExport && <button className={comparing ? panelStyles.exportFormat : `pp-svg-btn ${panelStyles.exportFormat}`} type="button"
        onClick={event => handleDownloadClick("psd", onDownloadPsd, event.currentTarget)}
        disabled={outputUnavailable || !hasSvg || isBusy || !!downloading}
        aria-busy={downloading === "psd"}
        title="Download the final SVG as a Photoshop document">
        {downloading === "psd"
          ? <span className="pp-spin"><Loader2 size={16} /></span>
          : <span className={panelStyles.exportMark}><Image src="/brand-logos/adobe-photoshop.svg" width={20} height={20} alt="" /></span>}
        Export as PSD
      </button>}
      </div>

      <div className={comparing ? panelStyles.comparisonRows : panelStyles.exportGrid}>
        {!comparing && pendingOutput && !hdPngUrl && (
          <button className="pp-sec" type="button" disabled={Boolean(downloading)}
            onClick={event => handleDownloadClick("png", () => exportGarmentPng(savedRaster(project), project), event.currentTarget)}>
            <ImagePlus size={15} aria-hidden="true" />
            <span>{downloading === "png" ? "Preparing PNG…" : "Download as PNG"}</span>
            <Download className={panelStyles.rowEnd} size={15} aria-hidden="true" />
          </button>
        )}
        <button className={comparing ? undefined : "pp-sec"}
          aria-label="Download all (ZIP)" title="Download all (ZIP)"
          onClick={event => handleDownloadClick("all", onDownloadAll, event.currentTarget)}
          disabled={outputUnavailable || !project?.original_image_url || !!downloading}>
          {downloading === "all" ? <span className="pp-spin"><Loader2 size={15} /></span>
            : comparing || brandedActions ? <ArchiveMark /> : <FileZipIcon solarVariant="duotone" size={15} aria-hidden="true" />}
          <span>Download ZIP</span>
          {(studioPanel || comparing) && <Download className={panelStyles.rowEnd} size={15} aria-hidden="true" />}
        </button>
        <button className={comparing ? undefined : "pp-sec"}
          aria-label={outputUnavailable ? "Save to Drive" : driveButtonLabel}
          title={outputUnavailable ? "Available after extraction" : driveButtonLabel}
          onClick={handleDriveClick}
          disabled={outputUnavailable || driveButtonDisabled}>
          {downloading === "drive"
            ? <span className="pp-spin"><Loader2 size={15} /></span>
            : <GoogleDriveMark className="pp-google-drive-icon" size={17} />}
          <span>{outputUnavailable ? "Save to Drive" : driveButtonText}</span>
          {(studioPanel || comparing) && <ArrowUpRightIcon className={panelStyles.rowEnd} size={15} aria-hidden="true" />}
        </button>
        {(comparing || !pendingOutput) && <button className={comparing ? undefined : "pp-sec"}
          // Anchor target for the "Palette Studio ready" nudge, which measures
          // this button's position instead of using fixed offsets.
          data-palette-preview-anchor={comparing ? undefined : "true"}
          onClick={() => {
            setComparisonMessage(null);
            onOpenPalettePreview();
          }}
          disabled={outputUnavailable || !project?.svg_url}
          title={canUsePaletteStudio ? "Open Palette Studio" : "Generate SVG first"}>
          {brandedActions ? <PaletteMark /> : <Palette solarVariant="duotone" size={15} aria-hidden="true" />}
          <span>{comparing ? "Palette Studio" : "Palette preview"}</span>
          {(studioPanel || comparing) && <CaretRightIcon className={panelStyles.rowEnd} size={15} aria-hidden="true" />}
        </button>}
        {!comparing && <button className="pp-sec"
          aria-label="Before / After Compare"
          onClick={onOpenCompare}
          disabled={outputUnavailable || isBusy || !canCompareArtwork(project)}>
          {brandedActions ? <CompareMark /> : <SplitSquareHorizontal solarVariant="duotone" size={15} aria-hidden="true" />}
          <span>Compare results</span>
          {studioPanel && <CaretRightIcon className={panelStyles.rowEnd} size={15} aria-hidden="true" />}
        </button>}
      </div>
    </>
  );

  return (
    <aside className={`${panelStyles.panel} workspace-properties-panel${completeDesign ? " has-artwork-editor" : ""}${compact ? ` ${panelStyles.compact}` : ""}${studioPanel ? ` ${panelStyles.garment}` : ""}`} style={{
      width: "280px",
      background: "#161616",
      borderLeft: "1px solid #222",
      display: "flex",
      flexDirection: "column",
      justifyContent: "flex-start",
      flexShrink: 0,
      height: "100%",
      overflow: "hidden",
      fontFamily: "var(--font-manrope), 'Segoe UI', Arial, sans-serif",
    }}>

      <style>{`
        .pp-card {
          width: 100%; display: flex; align-items: center; gap: 12px;
          background: transparent; border: 1px solid #333; color: #71717a;
          padding: 8px 12px; cursor: var(--dc-cursor-pointer, pointer); text-align: left;
          transition: border-color .15s, color .15s, background .15s;
          border-radius: 0;
        }
        .pp-mode-options { display: grid; grid-template-columns: minmax(0, 1fr); grid-auto-rows: 1fr; gap: 6px; }
        .pp-mode-options .pp-plan-icon { justify-content: center; }
        .pp-mode-options .pp-plan-copy { min-width: 0; align-self: stretch; }
        .workspace-properties-panel .pp-mode-section .pp-mode-options .pp-plan-title {
          font-size: 12px !important; font-weight: 600 !important;
          line-height: 1.35 !important; letter-spacing: 0 !important;
          text-transform: none !important; color: #ededed !important;
          margin-bottom: 3px;
        }
        .workspace-properties-panel .pp-mode-section .pp-mode-options .pp-plan-meta {
          font-size: 10.5px !important; font-weight: 400 !important;
          line-height: 1.45 !important; letter-spacing: 0 !important;
          color: #a3a3a3 !important;
        }
        .pp-card.on { border-color: #FFD700; color: #e4e4e7; background: rgba(255, 215, 0, 0.04); }
        .pp-card:not(.on):hover { border-color: #555; color: #a1a1aa; }


        .pp-sec {
          background: transparent; border: 1px solid #333; color: #a1a1aa;
          min-height: 42px; padding: 4px;
          font-size: 9px; font-weight: 600;
          text-transform: uppercase; letter-spacing: 0.5px;
          cursor: var(--dc-cursor-pointer, pointer); display: flex; flex-direction: column;
          align-items: center; justify-content: center; gap: 6px;
          transition: all .15s; line-height: 1.3; text-align: center;
          border-radius: 0;
        }
        .pp-sec:not(:disabled):hover { background: #222; border-color: #444; color: #e4e4e7; }
        .pp-sec:disabled { opacity: 0.3; cursor: not-allowed; }

        .pp-svg-btn {
          width: 100%;
          background: #FFD700;
          border: none; color: #000; padding: 8px 14px;
          font-size: 11px; font-weight: 700; text-transform: uppercase;
          letter-spacing: 1.5px; cursor: var(--dc-cursor-pointer, pointer); display: flex;
          align-items: center; justify-content: center; gap: 8px;
          transition: all .15s ease;
          border-radius: 0;
        }
        .pp-svg-btn:not(:disabled):hover {
          background: #f0c900;
          transform: translateY(-1px);
        }
        .pp-svg-btn:disabled {
          background: #2a2a2a; color: #555;
          cursor: not-allowed; transform: none;
        }

        .pp-trace-btn {
          width: 100%; min-height: 42px; margin-bottom: 6px; padding: 9px 14px;
          display: flex; align-items: center; justify-content: center; gap: 8px;
          color: #050505; background: #ffd700; border: 1px solid #ffd700;
          border-radius: 4px; box-shadow: 0 0 16px rgba(255, 215, 0, 0.18);
          font-family: inherit; font-size: 10px; font-weight: 700;
          line-height: 1; letter-spacing: .06em; text-transform: uppercase;
          cursor: var(--dc-cursor-pointer, pointer); transition: background .15s ease, border-color .15s ease, transform .15s ease, box-shadow .15s ease;
        }
        .pp-trace-btn:hover:not(:disabled) {
          background: #f0c900; border-color: #f0c900;
          box-shadow: 0 0 22px rgba(255, 215, 0, 0.28); transform: translateY(-1px);
        }
        .pp-trace-btn:disabled {
          color: #555; background: #242424; border-color: #333;
          box-shadow: none; cursor: not-allowed; transform: none;
        }

        .pp-sel-wrap { position: relative; display: flex; align-items: center; }
        .pp-sel-ico { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); pointer-events: none; z-index: 1; color: #a1a1aa; }
        .pp-sel {
          width: 100%; background: transparent; border: 1px solid #333; color: #e4e4e7;
          padding: 8px 30px 8px 34px;
          font-size: 11px; font-weight: 600; appearance: none;
          cursor: var(--dc-cursor-pointer, pointer); outline: none; transition: border-color .15s;
          border-radius: 0;
        }
        .pp-sel:focus { border-color: #FFD700; }
        .pp-sel-arr { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); color: #a1a1aa; pointer-events: none; }

        .pp-lbl {
          display: block;
          font-size: 9px; font-weight: 600; color: #71717a;
          text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;
        }
        .pp-desc {
          font-size: 10px; color: #52525b; line-height: 1.3; margin-top: 4px;
        }

        .pp-warn {
          background: rgba(239, 68, 68, 0.05); border: 1px solid rgba(239, 68, 68, 0.2);
          padding: 8px; display: flex; gap: 8px; align-items: flex-start;
          border-radius: 0;
        }
        .pp-warn span {
          font-size: 10px; color: #ef4444; line-height: 1.4;
        }

        .pp-row { display: flex; align-items: center; gap: 6px; height: 16px; margin-bottom: 0px;}
        .pp-row-lbl {
          font-size: 10px; color: #a1a1aa; white-space: nowrap;
        }
        .pp-row-val {
          font-size: 10px; font-weight: 500; white-space: nowrap;
        }
        .pp-row-dot { flex: 1; border-bottom: 1px dotted #333; margin: 0 4px; }

        .pp-scroll-region {
          flex: 1 1 auto; min-height: 0; overflow: hidden;
          display: flex; flex-direction: column; justify-content: space-between;
        }

        @keyframes pp-spin { to { transform: rotate(360deg); } }
        .pp-spin { animation: pp-spin .9s linear infinite; display: inline-flex; }
        @keyframes pp-shimmer { 0% { left: -100%; } 100% { left: 200%; } }

        @media (max-height: 840px) {
          .pp-scroll-region { justify-content: flex-start; }
          .pp-color-section { padding: 6px 12px !important; }
          .pp-mode-section, .pp-actions-section { padding: 0 12px 6px !important; }
          .pp-card { padding: 6px 9px; gap: 9px; }
          .pp-desc { margin-top: 3px; font-size: 9px; line-height: 1.25; }
          .pp-trace-btn { min-height: 36px; margin-bottom: 4px; padding-block: 7px; }
          .pp-warn { padding: 6px; }
          .pp-warn span { font-size: 9px; line-height: 1.25; }
          .pp-svg-btn { padding-block: 6px; }
          .pp-sec { min-height: 36px; padding: 3px; gap: 3px; }
        }

        @media (max-height: 700px) {
          .pp-desc { display: none; }
          .pp-color-section { padding-block: 5px !important; }
          .pp-card { padding-block: 5px; }
          .pp-plan-meta { font-size: 8px !important; }
          .pp-warn { margin-bottom: 4px !important; }
          .pp-sec { min-height: 32px; }
        }
      `}</style>

      {/* ── HEADER ───────────────────────────────────────── */}
      <div className="pp-header" style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "8px 14px", borderBottom: "1px solid #222", flexShrink: 0,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <Sparkles size={14} color="#e4e4e7" />
          <span style={{
            fontSize: "11px", fontWeight: "600",
            color: "#fff", letterSpacing: "1px", textTransform: "uppercase",
          }}>{isPatternWorkspace ? "AI Retrace Settings" : isLogoWorkspace ? "Logo Trace Settings" : "AI Trace Settings"}</span>
        </div>
        <button ref={closeButtonRef} type="button" style={{ background: "none", border: "none", cursor: "var(--dc-cursor-pointer, pointer)", padding: "5px", display: "flex", minWidth: 28, minHeight: 28 }}
          onClick={onClose} aria-label="Close panel" aria-expanded="true">
          <X size={14} color="#71717a" />
        </button>
      </div>

      {primaryAction}
      <div className="pp-scroll-region" inert={readOnly} data-output-unavailable={outputUnavailable || undefined}>
      {/* ── COLOR DETAIL ─────────────────────────────────── */}
      <div className="pp-section pp-color-section" style={{ padding: "8px 14px", flexShrink: 0 }}>
        <div className={showResolution ? panelStyles.extractSettings : undefined}>
          <div>
            <label className="pp-lbl" htmlFor="trace-color-detail">Color Detail</label>
            <div className="pp-sel-wrap">
              <span className="pp-sel-ico"><CirclesThreeIcon solarVariant="duotone" size={14} aria-hidden="true" /></span>
              <select id="trace-color-detail" value={vectorColors} onChange={e => setVectorColors(e.target.value)} className="pp-sel" disabled={outputUnavailable}>
                {[
                  ["auto", "Auto", "Precision Balance"],
                  ["16", "16 Colors", "High Details"],
                  ["8", "8 Colors", "Medium Details"],
                  ["4", "4 Colors", "Merges Shadows"],
                  ["2", "2 Colors", "Solid / Line Art"],
                ].map(([value, label, detail]) => (
                  <option key={value} value={value} title={detail} style={{ background: "#1A1C1E" }}>
                    {showResolution ? label : `${label} (${detail})`}
                  </option>
                ))}
              </select>
              <span className="pp-sel-arr"><ChevronDown size={14} /></span>
            </div>
          </div>
          {showResolution && <div>
            <div className={`pp-lbl ${panelStyles.resolutionLabel}`}>
              <span id="resolution-label">Resolution</span>
              <span className={panelStyles.baseCost}>{standardCreditCost} Claw{standardCreditCost > 1 ? "s" : ""}</span>
            </div>
            <div className={panelStyles.resolutionOptions} role="radiogroup" aria-labelledby="resolution-label">
              {Object.entries(GARMENT_CLAWS).map(([size, cost]) => (
                <label key={size} title={`${size} · ${cost} Claw${cost > 1 ? "s" : ""} for extraction`}>
                  <input type="radio" name="trace-resolution" value={size} checked={resolution === size}
                    disabled={isBusy} aria-label={`${size}, ${cost} Claw${cost > 1 ? "s" : ""}`}
                    onChange={() => setTier({ projectId: project.id, resolution: size, sideExtension })} />
                  <span>{size}</span>
                </label>
              ))}
            </div>
          </div>}
          {showResolution && <div>
            <div className={`pp-lbl ${panelStyles.resolutionLabel}`}>
              <label htmlFor="trace-side-extension">Extend sides</label>
              <ReviewButton className={panelStyles.fitButton} disabled={isBusy}
                projectId={project.id} sourceUrl={project.original_image_url} initial={sideExtension}
                onApply={percent => setTier({ projectId: project.id, resolution, sideExtension: percent })}>
                Pattern fit{locked ? " · " + locked + " locked" : ""} <ArrowUpRightIcon size={11} aria-hidden="true" />
              </ReviewButton>
            </div>
            <div className="pp-sel-wrap">
              <span className="pp-sel-ico"><SplitSquareHorizontal size={14} aria-hidden="true" /></span>
              <select id="trace-side-extension" className="pp-sel" value={sideExtension} disabled={isBusy}
                title="Continue edge colors and lines on both sides without stretching the center. Check complex edges before printing."
                onChange={event => setTier({ projectId: project.id, resolution, sideExtension: Number(event.target.value) })}>
                {SIDE_EXTENSIONS.map(percent => (
                  <option key={percent} value={percent}>{percent ? `+${percent}% · ${100 + percent * 2}% wide` : "Off"}</option>
                ))}
              </select>
              <span className="pp-sel-arr"><ChevronDown size={14} /></span>
            </div>
          </div>}
        </div>
        {!showResolution && <p className="pp-desc">{studioPanel ? "Auto balances fine details and file size." : "Automatically balances detail and performance for the best vector output."}</p>}
      </div>

      {/* ── SVG MODE ─────────────────────────────────────── */}
      <div className="pp-section pp-mode-section" style={{ padding: "0 14px 8px", flexShrink: 0 }}>
        <span className="pp-lbl">SVG Mode</span>
        <div className="pp-mode-options">

          {/* Standard */}
          <button type="button" className={`pp-card${svgEngine === "standard" ? " on" : ""}`}
            aria-pressed={svgEngine === "standard"} onClick={() => setSvgEngine("standard")} disabled={outputUnavailable}>
            <div className="pp-plan-icon" style={{ color: svgEngine === "standard" ? "#FFD700" : "#a1a1aa", flexShrink: 0, display: "flex" }}>
              <BezierCurveIcon solarVariant="duotone" size={24} aria-hidden="true" />
            </div>
            <div className="pp-plan-copy" style={{ flex: 1, textAlign: "left" }}>
              <div className="pp-plan-title">
                Standard SVG
              </div>
              <div className="pp-plan-meta">
                {resumeSavedOutput ? (studioPanel ? "Resume · No extra Claws" : "No extra Claws • Resume saved output") : studioPanel ? `${standardCreditCost} Claw${standardCreditCost > 1 ? "s" : ""} · Palette Studio` : "1 Claw • Includes Palette Studio"}
              </div>
            </div>
            <div className="pp-plan-cost" style={{
              width: "22px", height: "22px", border: "1px solid", borderColor: svgEngine === "standard" ? "#FFD700" : "#333",
              background: "transparent", color: svgEngine === "standard" ? "#FFD700" : "#a1a1aa",
              fontSize: "11px", fontWeight: "600", display: "flex", alignItems: "center", justifyContent: "center",
              flexShrink: 0
            }}>{standardCreditCost}</div>
          </button>

          {/* Precision */}
          <button type="button" className={`pp-card${svgEngine === "precision" ? " on" : ""}`}
            title={hdPngUrl ? "Use Precision for fine lettering and curves." : undefined}
            aria-pressed={svgEngine === "precision"} onClick={() => setSvgEngine("precision")} disabled={outputUnavailable}>
            <div className="pp-plan-icon" style={{ color: svgEngine === "precision" ? "#FFD700" : "#a1a1aa", flexShrink: 0, display: "flex" }}>
              <Sparkles size={24} aria-hidden="true" />
            </div>
            <div className="pp-plan-copy" style={{ flex: 1, textAlign: "left" }}>
              <div className="pp-plan-title">
                Precision SVG
              </div>
              <div className="pp-plan-meta">
                {precisionCreditCost} Claw{precisionCreditCost > 1 ? "s" : ""}{studioPanel ? " · Cleaner paths" : " • Cleaner paths + smoother Palette Studio"}
              </div>
            </div>
            <div className="pp-plan-cost" style={{
              width: "22px", height: "22px", border: "1px solid", borderColor: svgEngine === "precision" ? "#FFD700" : "#333",
              background: "transparent", color: svgEngine === "precision" ? "#FFD700" : "#a1a1aa",
              fontSize: "11px", fontWeight: "600", display: "flex", alignItems: "center", justifyContent: "center",
              flexShrink: 0
            }}>{precisionCreditCost}</div>
          </button>
        </div>

        {!hdPngUrl && <p className="pp-desc">
          {isPatternWorkspace
            ? "Precision is best for detailed patterns, small lettering, and tightly registered shapes."
            : isLogoWorkspace
            ? "Use Precision for small text and curves."
            : studioPanel ? "Use Precision for fine lettering and curves."
            : "Precision is best for logos, marks, and clean artwork that needs tighter SVG paths."}
        </p>}
      </div>

      {/* ── ACTIONS ──────────────────────────────────────── */}
      <div className="pp-section pp-actions-section" style={{ padding: "0 14px 8px", flexShrink: 0 }}>
        {!studioPanel && <span className="pp-lbl">Actions</span>}

        {hdPngUrl && (
          <button type="button" className={`pp-trace-btn ${panelStyles.hdPngButton}`}
            disabled={isBusy || Boolean(downloading)}
            aria-busy={downloading === "png"}
            title="Download the saved HD Upscale at its full resolution"
            onClick={event => handleDownloadClick("png", () => exportGarmentPng(hdPngUrl, project), event.currentTarget)}>
            <Download size={16} aria-hidden="true" />
            {downloading === "png" ? "Preparing PNG…" : "Export HD PNG"}
          </button>
        )}

        {/* ── RUN AUTO-TRACE — always visible ── */}
        {isLogoWorkspace && hasSvg && !outputUnavailable ? null : outputUnavailable ? (
          <button className="pp-trace-btn" type="button" disabled>
            <StackIcon solarVariant="duotone" size={15} aria-hidden="true" /> Extract design elements
          </button>
        ) : hasSvg && !isBusy && onDownloadPsd && project.generated_image_url && project.generated_image_url !== "REFUNDED" ? (
          <DesignExtractEntry sourceProjectId={project.id}
            className={studioPanel ? "pp-trace-btn" : `pp-trace-btn ${panelStyles.extractHandoff}`}
            badge={!studioPanel && <span className="ui-new-badge ui-new-badge-overlay" aria-hidden="true">New</span>}
            fallback={<button type="button" className="pp-trace-btn" disabled><CheckCircle2 size={15} />{traceButtonLabel}</button>}
            onRequestOpen={(anchor, confirm) => setActionMessage({ anchor, confirm })}
          />
        ) : reviewCrop ? (
          <button className="pp-trace-btn" type="button" onClick={onOpenCrop} disabled={isBusy}>
            Review crop
          </button>
        ) : <button
          className="pp-trace-btn"
          onClick={() => {
            if (isBusy) return;
            if (noCredits) { onOpenTopUp?.(); return; }
            if (isCropped) onExecuteTrace(vectorColors, svgEngine, resolution, sideExtension);
          }}
          disabled={isBusy || hasSvg || (!isCropped && !noCredits)}
          aria-busy={isBusy}
        >
          {hasSvg
            ? <CheckCircle2 size={15} />
            : isBusy
              ? <span className="pp-spin"><Loader2 size={15} /></span>
              : null}
          {traceButtonLabel}
        </button>}

        {noCredits && !hasSvg && !reviewCrop && <p role="status" style={{ margin: "6px 0", color: "#929591", fontSize: 11, lineHeight: 1.4 }}>
          Requires {creditCost} Claw{creditCost === 1 ? "" : "s"}. Your balance: {userCredits} Claw{userCredits === 1 ? "" : "s"}.
        </p>}

        {!studioPanel && cropWarningCopy && <div className="pp-warn" style={{ marginBottom: "6px" }}>
          <AlertCircle size={14} color="#A3A3A3" style={{ flexShrink: 0, marginTop: "1px" }} /><span>{cropWarningCopy}</span>
        </div>}

        {renderExportTools(false)}
        {actionMessage && createPortal(
          <div ref={actionCallout} className={panelStyles.actionCallout}
            role={actionMessage.confirm ? "dialog" : undefined}
            aria-label={actionMessage.confirm ? "Open Design Extract?" : undefined}
            onKeyDown={event => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              actionMessage.anchor.focus();
              setActionMessage(null);
            }}>
            {actionMessage.confirm ? <section className={panelStyles.handoffConfirmation}>
              <strong>Open Design Extract?</strong>
              <p>Open this artwork in a new project.</p>
              <div>
                <button className="ui-cancel" type="button" ref={cancelHandoff} onClick={() => {
                  actionMessage.anchor.focus();
                  setActionMessage(null);
                }}>Cancel</button>
                <button type="button" disabled={isBusy || !hasSvg} onClick={() => {
                  setActionMessage(null);
                  actionMessage.confirm();
                }}>Continue</button>
              </div>
            </section> : <>
              <div role={actionMessage.error ? "alert" : "status"}>{actionMessage.error && <AlertCircle size={16} aria-hidden="true" />}{actionMessage.text}</div>
              <button type="button" aria-label="Dismiss message" onClick={() => setActionMessage(null)}><X size={14} /></button>
            </>}
          </div>,
          document.body,
        )}
      </div>

        <div className={panelStyles.printChecklistSlot}>
          {printChecklist}
          {!studioPanel && !showPrintingGuide && <p className={panelStyles.printNote}>Confirm the final dimensions with your print shop.</p>}
        </div>
      </div>

      {comparisonOpen && project && createPortal(
        <CompareModal key={project.id} project={project} onClose={() => {
          setComparisonMessage(null);
          onCloseCompare();
        }} message={comparisonMessage}
          downloading={downloading}
          onDownloadPng={isGarmentProject(project) && !outputUnavailable && !readOnly
            ? (url, button, palette) => handleDownloadClick("png", () => exportGarmentPng(url, project, palette), button)
            : undefined}>
          <div className={panelStyles.comparisonTools}>{renderExportTools(true)}</div>
        </CompareModal>,
        document.body,
      )}
    </aside>
  );
});

export default PropertiesPanel;
