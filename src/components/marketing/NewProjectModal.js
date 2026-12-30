"use client";

import { memo, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TShirtIcon as Shirt, XIcon as X, CaretLeftIcon as ChevronLeft, ArrowRightIcon as ArrowRight, PenNibIcon as LogoIcon, GridFourIcon as PatternIcon, solarIconsEnabled } from "@/components/icons";
import useDialogFocus from "@/hooks/useDialogFocus";
import modalStyles from "./NewProjectModal.module.css";
import WorkspaceToolThumbnail from "./WorkspaceToolThumbnail";
import WorkspaceChooserIcon from "./WorkspaceChooserIcon";
import GarmentPairCrops from "./GarmentPairCrops";
import { createClient } from "@/utils/supabase/client";
import ArtworkTransfer from "./ArtworkTransfer";
import { uploadDesignFile } from "@/features/design-extract/upload";
import { useAppRouter } from "@/hooks/useAppRouter";
import { DEFAULT_PROJECT_NAME, projectNameFromFilename } from "@/lib/projectNaming";

function activateOnKeyboard(event, activate) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    activate();
  }
}

/* ─── Radio option card (details step) ─────────────────────── */
function TraceOptionCard({ value, current, onChange, title, description, badge, featureNote }) {
  const active = current === value;
  return (
    <div
      className={`new-project-trace-option ${modalStyles.keyboardOption}${active ? " is-active" : ""}`}
      onClick={() => onChange(value)}
      role="button"
      tabIndex={0}
      aria-label={title}
      aria-pressed={active}
      onKeyDown={event => activateOnKeyboard(event, () => onChange(value))}
      style={{
        display: "flex", alignItems: "flex-start", gap: "13px",
        padding: "13px 16px",
        border: active ? "1.5px solid rgba(255,255,255,0.5)" : "1.5px solid #2e2e2e",
        borderRadius: "10px", cursor: "var(--dc-cursor-pointer, pointer)",
        background: active
          ? "linear-gradient(135deg, rgba(255,255,255,0.075), rgba(255,255,255,0.018))"
          : "rgba(255,255,255,0.02)",
        transition: "all 0.18s ease",
        boxShadow: active ? "0 0 0 1px rgba(255,255,255,0.08) inset" : "none",
      }}
      onMouseEnter={(e) => {
        if (!active) {
          e.currentTarget.style.background = "rgba(255,255,255,0.04)";
        }
      }}
      onMouseLeave={(e) => {
        if (!active) {
          e.currentTarget.style.background = "rgba(255,255,255,0.02)";
        }
      }}
    >
      {/* Radio dot */}
      <div className="new-project-trace-radio" style={{
        width: 18, height: 18, borderRadius: "50%", flexShrink: 0, marginTop: 2,
        border: active ? "5px solid #161616" : "1.5px solid #505050",
        background: active ? "#f0f0ed" : "transparent",
        outline: active ? "2px solid rgba(255,255,255,0.72)" : "none",
        transition: "all 0.18s ease",
        boxShadow: active ? "0 0 0 3px rgba(255,255,255,0.04)" : "none",
      }} />
      <div className={modalStyles.traceOptionCopy}>
        <div className={modalStyles.traceOptionTitle}>
          <p style={{ margin: "0 0 3px 0", color: active ? "#fff" : "#bbb", fontSize: "13px", fontWeight: 600, transition: "color 0.18s" }}>{title}</p>
          {badge && <span className={modalStyles.featureBadge}>{badge}</span>}
        </div>
        <p style={{ margin: 0, fontSize: "11.5px", color: "#666", lineHeight: 1.6 }}>{description}</p>
        {featureNote && <p className={modalStyles.featureNote}>{featureNote}</p>}
      </div>
    </div>
  );
}

/* ─── Category card (step 1) ────────────────────────────────── */
function CategoryCard({ onClick, artwork, title, description, badge }) {
  const descriptionId = useId();
  return (
    <div
      className={`${modalStyles.categoryCard} ${modalStyles.keyboardOption}`}
      data-workspace-card={artwork}
      onClick={onClick}
      role="button"
      tabIndex={0}
      aria-label={title}
      aria-describedby={descriptionId}
      onKeyDown={event => activateOnKeyboard(event, onClick)}
    >
      {badge && <span className={`${modalStyles.featureBadge} ${modalStyles.badge}`}>{badge}</span>}
      <WorkspaceToolThumbnail tool={artwork} className={modalStyles.artwork}>
        {solarIconsEnabled && <WorkspaceChooserIcon tool={artwork} />}
      </WorkspaceToolThumbnail>
      <div className={modalStyles.cardCopy}>
        <h3 className={modalStyles.cardTitle}>{title}</h3>
        <p id={descriptionId} className={modalStyles.cardDescription}>{description}</p>
      </div>
      <span className={modalStyles.cardAction} aria-hidden="true">
        Open workspace <ArrowRight size={13} />
      </span>
    </div>
  );
}

/* ─── Main Modal ─────────────────────────────────────────────── */
const NewProjectModal = memo(function NewProjectModal({
  show,
  projectName: enteredName,
  suggestedName,
  setProjectName,
  traceType,
  setTraceType,
  initialCategory = null,
  isUploading,
  onClose,
  onSelectImage,
  onSelectBgRemover,
  onSelectUpscale,
  onSelectDesignExtract,
  designExtractEnabled = false,
  designRefined = false,
  initialPairDraft,
  onSavePairDraft,
  onRemovePairDraft,
}) {
  const [step, setStep] = useState("category");
  const [category, setCategory] = useState(null);
  const [garmentSides, setGarmentSides] = useState("single");
  const [pairCropOpen, setPairCropOpen] = useState(false);
  const [pairCrops, setPairCrops] = useState(null);
  const [frontFilename, setFrontFilename] = useState("");
  const [pairStage, setPairStage] = useState(null);
  const pairSubmitting = Boolean(pairStage);
  const [pairError, setPairError] = useState("");
  const [draftStatus, setDraftStatus] = useState("");
  const pairRequest = useRef(null);
  const submitting = useRef(false);
  const router = useAppRouter();
  const showPairCrops = step === "details" && category === "garment" && garmentSides === "pair";
  const autoName = showPairCrops && pairCrops?.front && frontFilename
    ? projectNameFromFilename(frontFilename)
    : suggestedName;
  const projectName = enteredName?.trim() || autoName || DEFAULT_PROJECT_NAME;
  const [mounted, setMounted] = useState(false);
  const projectNameId = useId();
  const dialogRef = useRef(null);
  const draftIdentity = useRef(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!show || !initialPairDraft) return;
    const { id, created_at, crops } = initialPairDraft;
    draftIdentity.current = { id, created_at };
    setCategory("garment");
    setGarmentSides("pair");
    setPairCrops(crops);
    setStep("details");
  }, [show, initialPairDraft]);

  useEffect(() => {
    if (!showPairCrops || !show || !pairCrops?.front || !onSavePairDraft) return;
    const identity = draftIdentity.current ??= { id: crypto.randomUUID(), created_at: new Date().toISOString() };
    let active = true;
    setDraftStatus("Saving draft…");
    onSavePairDraft({ ...identity, name: projectName, mode: traceType, crops: pairCrops }).then(() => {
      if (active) setDraftStatus("Draft saved on this device.");
    }).catch(() => {
      if (active) setDraftStatus("Could not save this draft. Keep this window open to finish your crops.");
    });
    return () => { active = false; };
  }, [show, showPairCrops, pairCrops, projectName, traceType, onSavePairDraft]);

  useEffect(() => {
    if (!show || !initialCategory || initialPairDraft) return;

    setCategory(initialCategory);
    if (initialCategory === "logo") {
      setTraceType("logo");
    } else if (initialCategory === "pattern") {
      setTraceType("pattern_clean");
    } else {
      setTraceType("mockup_erase");
    }
    setStep("details");
  }, [initialCategory, initialPairDraft, setTraceType, show]);

  const handleCategorySelect = (cat) => {
    setCategory(cat);
    if (cat === "bg_remover") {
      // Skip details step — trigger file upload immediately
      onSelectBgRemover?.();
      handleClose();
      return;
    }
    if (cat === "logo") {
      setTraceType("logo");
    } else if (cat === "pattern") {
      setTraceType("pattern_clean");
    } else {
      setTraceType("mockup_erase");
    }
    setStep("details");
  };

  const handleBack = () => {
    if (submitting.current) return;
    setPairCrops(null);
    setFrontFilename("");
    draftIdentity.current = null;
    pairRequest.current = null;
    setGarmentSides("single");
    setStep("category");
    setCategory(null);
  };

  const handleClose = () => {
    if (submitting.current) return;
    setPairCrops(null);
    setFrontFilename("");
    draftIdentity.current = null;
    pairRequest.current = null;
    setPairError("");
    setPairCropOpen(false);
    setGarmentSides("single");
    setStep("category");
    setCategory(null);
    onClose();
  };

  function requestClose() {
    if (!submitting.current && !pairCropOpen) handleClose();
  }

  function updateCrops(crops, filename) {
    if (!crops && draftIdentity.current) {
      onRemovePairDraft?.(draftIdentity.current.id).catch(() => setPairError("Could not remove the saved draft."));
      draftIdentity.current = null;
      pairRequest.current = null;
    }
    if (!crops || filename) setFrontFilename(filename || "");
    setPairCrops(crops);
  }

  async function generatePair() {
    if (!showPairCrops || !pairCrops?.back || pairCropOpen || isUploading || submitting.current) return;
    submitting.current = true;
    setPairStage("prepare");
    setPairError("");
    try {
      const { data } = await createClient().auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in to generate both sides.");
      if (pairRequest.current?.crops !== pairCrops) {
        pairRequest.current = { id: draftIdentity.current?.id || crypto.randomUUID(), crops: pairCrops };
      }
      const draft = pairRequest.current;
      if (!draft.urls) {
        setPairStage("upload");
        draft.urls = await Promise.all(["front", "back"].map(side => uploadDesignFile({
          token, purpose: "standard", file: new File([pairCrops[side]], `garment-${side}.jpg`, { type: "image/jpeg" }),
        })));
      }
      setPairStage("open");
      const response = await fetch("/api/garment-pair", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id: draft.id, name: projectName, mode: traceType, front: draft.urls[0], back: draft.urls[1] }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start paired extraction.");
      await onRemovePairDraft?.(draft.id).catch(() => {});
      submitting.current = false;
      handleClose();
      router.push(`/garment-pair/${result.id}`);
    } catch (error) {
      setPairError(error.message || "Could not generate both sides.");
    } finally {
      submitting.current = false;
      setPairStage(null);
    }
  }

  useDialogFocus(show && mounted, dialogRef, requestClose);
  useEffect(() => {
    if (!show || !mounted) return;
    const selector = step === "details" ? "input:not([disabled])" : "[data-workspace-card]";
    dialogRef.current?.querySelector(selector)?.focus({ preventScroll: true });
  }, [show, mounted, step]);
  if (!show || !mounted) return null;

  return createPortal(
    <div
      className="modal-overlay"
      onClick={requestClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2147483000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
        background: "rgba(0, 0, 0, 0.92)",
        backdropFilter: "blur(10px)",
      }}
    >
      {pairSubmitting && <ArtworkTransfer pair stage={pairStage} />}
      <div
        className={`modal-content new-project-modal ${modalStyles.dialog}`}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        inert={pairCropOpen}
        aria-label={step === "category" ? "Choose a workspace" : "New project details"}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: step === "category" || showPairCrops ? 960 : 480,
          position: "relative",
          width: "calc(100vw - 32px)",
          padding: "26px 26px 24px",
          background: "#111213",
          border: "1px solid #343638",
          borderRadius: 0,
          boxShadow: "0 24px 80px rgba(0,0,0,0.7)",
        }}
      >
        {/* Close button */}
        <button
          onClick={requestClose}
          type="button"
          aria-label="Close workspace chooser"
          style={{
            position: "absolute", top: 14, right: 14,
            background: "none", border: "1.5px solid transparent",
            color: "#929591", cursor: "var(--dc-cursor-pointer, pointer)",
            display: "flex", borderRadius: "8px", padding: 8,
            transition: "all 0.2s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = "#ccc";
            e.currentTarget.style.background = "rgba(255,255,255,0.05)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = "#929591";
            e.currentTarget.style.background = "none";
          }}
        >
          <X size={16} />
        </button>

        {/* ── STEP 1: Category ─────────────────────────────── */}
        {step === "category" && (
          <>
            <div className={modalStyles.chooserHeader}>
              <h2>
                What are you creating?
              </h2>
              <p>
                Choose a workspace to get started.
              </p>
            </div>

            <div className={"new-project-category-grid " + modalStyles.categoryGrid}>
              <CategoryCard
                onClick={() => handleCategorySelect("garment")}
                artwork="garment"
                title="Garment Extract"
                description="Turn a shirt or jersey mockup into flat artwork. Keep the full design or remove names, numbers, and logos to reuse the pattern."
              />
              {designExtractEnabled && (
                <CategoryCard
                  onClick={() => { onSelectDesignExtract?.(); handleClose(); }}
                  artwork="design_extract"
                  title={designRefined ? "Design Refined" : "Design Extract"}
                  description={designRefined
                    ? "Sharpen edges and clean up details in your artwork. Compare three versions with the original and export your favorite."
                    : "Separate logos and graphics from a single image. Move or resize each one, then export a layered Photoshop file (PSD)."}
                />
              )}
              <CategoryCard
                onClick={() => { onSelectUpscale(); handleClose(); }}
                artwork="upscale"
                title="Upscale Studio"
                description="Enlarge a photo or design to 2K or 4K and save it as a PNG."
                badge="New"
              />
              <CategoryCard
                onClick={() => handleCategorySelect("logo")}
                artwork="logo"
                title="Logo Vectorizer"
                description="Convert a logo to SVG so it stays sharp on a shirt or a full-size banner."
              />
              <CategoryCard
                onClick={() => handleCategorySelect("pattern")}
                artwork="pattern"
                title="Pattern Rebuilder"
                description="Rebuild a flat pattern as an editable SVG you can recolor for any team."
              />
              <CategoryCard
                onClick={() => handleCategorySelect("bg_remover")}
                artwork="bg_remover"
                title="Background Remover"
                description="Cut out a product or logo and save it as a transparent PNG."
                badge="AI"
              />
            </div>

          </>
        )}

        {/* ── STEP 2: Details ──────────────────────────────── */}
        {step === "details" && (
          <>
            <div className={category === "garment" ? modalStyles.pairHeader : undefined}>
            <button
              onClick={handleBack}
              style={{
                background: "none", border: "none", color: "#555", cursor: "var(--dc-cursor-pointer, pointer)",
                fontSize: "11px", padding: category === "garment" ? "6px 0" : "0 0 18px 0",
                display: "flex", alignItems: "center", gap: 5,
                textTransform: "uppercase", letterSpacing: "0.8px", fontWeight: 700,
                transition: "color 0.18s",
              }}
              onMouseEnter={(e) => e.currentTarget.style.color = "#bbb"}
              onMouseLeave={(e) => e.currentTarget.style.color = "#555"}
            >
              <ChevronLeft size={13} weight="bold" />
              Back
            </button>

            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: category === "garment" ? 0 : 22 }}>
              <div className="new-project-detail-icon" style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                width: 34, height: 34, borderRadius: 9,
                background: "rgba(255,255,255,0.06)",
                color: "#ecece8", flexShrink: 0,
              }}>
                {category === "logo"
                  ? <LogoIcon size={19} weight="duotone" />
                  : category === "pattern"
                    ? <PatternIcon size={19} weight="duotone" />
                    : <Shirt size={19} weight="duotone" />}
              </div>
              <h2 style={{ margin: 0, fontSize: "17px", fontWeight: 700, letterSpacing: "-0.3px", color: "#fff" }}>
                {category === "logo" ? "Logo Vectorizer" : category === "pattern" ? "Pattern Rebuilder" : "Garment Extract"}
              </h2>
            </div>
            </div>

            <div className={showPairCrops ? modalStyles.pairLayout : undefined}>
            <div className={showPairCrops ? modalStyles.pairSettings : undefined}>
            <div className="form-group" style={{ marginBottom: 18 }}>
              <label htmlFor={projectNameId} style={{
                display: "block", marginBottom: 8, color: "#555",
                fontSize: "10.5px", textTransform: "uppercase", letterSpacing: "1px", fontWeight: 700,
              }}>
                Project Name
              </label>
              <input
                id={projectNameId}
                type="text"
                disabled={pairSubmitting}
                value={enteredName ?? autoName ?? ""}
                maxLength={100}
                onChange={(e) => setProjectName(e.target.value)}
                className="modal-input"
                placeholder="e.g. Guardians Jersey 2025"
                autoFocus
              />
            </div>

            {category === "garment" && (
              <fieldset className={modalStyles.garmentSides}>
                <legend>Garment sides</legend>
                <div>
                  <button type="button" disabled={pairSubmitting} aria-pressed={garmentSides === "single"} onClick={() => { setGarmentSides("single"); setPairCrops(null); draftIdentity.current = null; pairRequest.current = null; setPairError(""); }}>Single side</button>
                  <button type="button" disabled={pairSubmitting} aria-pressed={garmentSides === "pair"} onClick={() => setGarmentSides("pair")}>Front + Back</button>
                </div>
              </fieldset>
            )}

            {category === "garment" && (
              <div className="form-group" style={{ marginBottom: 18 }}>
                <label style={{
                  display: "block", marginBottom: 10, color: "#555",
                  fontSize: "10.5px", textTransform: "uppercase", letterSpacing: "1px", fontWeight: 700,
                }}>
                  Extraction Mode
                </label>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <TraceOptionCard
                    value="mockup_erase"
                    current={traceType}
                    onChange={value => { if (!pairSubmitting) setTraceType(value); }}
                    title="Clean Pattern Only (Recommended)"
                    description="Most-used mode. Removes logos, text, and numbers, then rebuilds the clean pattern underneath."
                  />
                  <TraceOptionCard
                    value="mockup_preserve"
                    current={traceType}
                    onChange={value => { if (!pairSubmitting) setTraceType(value); }}
                    title="Keep Complete Design"
                    description="Best for customer mockups. Keeps names, numbers, logos, text, badges, and all visible artwork."
                    badge="New"
                    featureNote="Edit selected areas after extraction."
                  />
                </div>
              </div>
            )}

            {category === "logo" && (
              <div className="new-project-logo-note" style={{
                background: "rgba(255,255,255,0.035)",
                border: "1px solid rgba(255,255,255,0.13)",
                borderRadius: 10, padding: "11px 14px", marginBottom: 18,
              }}>
                <p style={{ margin: 0, fontSize: "11.5px", color: "#777", lineHeight: 1.65 }}>
                  Works for{" "}
                  <strong>icons, emblems, combined logos, and text-only wordmarks.</strong>{" "}
                  All text and colors will be preserved exactly as in the reference.
                </p>
              </div>
            )}

            {category === "pattern" && (
              <div className="form-group" style={{ marginBottom: 18 }}>
                <label style={{
                  display: "block", marginBottom: 10, color: "#555",
                  fontSize: "10.5px", textTransform: "uppercase", letterSpacing: "1px", fontWeight: 700,
                }}>
                  Retrace Mode
                </label>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <TraceOptionCard
                    value="pattern_clean"
                    current={traceType}
                    onChange={setTraceType}
                    title="Clean Pattern Only (Recommended)"
                    description="Removes text, names, numbers, logos, badges, sponsors, and branding while rebuilding the underlying pattern."
                  />
                  <TraceOptionCard
                    value="pattern_preserve"
                    current={traceType}
                    onChange={setTraceType}
                    title="Keep Complete Design"
                    description="Preserves the full flat artwork, including text, logos, gradients, colors, graphics, positions, and proportions."
                  />
                </div>
              </div>
            )}

            </div>
            {showPairCrops && <div className={modalStyles.pairReveal}>
              <GarmentPairCrops crops={pairCrops} onCropOpenChange={setPairCropOpen} onCropsReady={updateCrops} submitting={pairSubmitting} />
            </div>}
            </div>
            <div className={category === "garment" ? `modal-actions ${modalStyles.pairFooter}` : "modal-actions"}>
              {showPairCrops && pairError && <p role="alert" className={modalStyles.pairStatus}>{pairError}</p>}
              {showPairCrops && pairCrops?.front && <p role="status" className={modalStyles.draftStatus}>{draftStatus}</p>}
              <button className="ui-cancel btn-cancel" onClick={requestClose}>{showPairCrops && pairCrops?.front ? "Close draft" : "Cancel"}</button>
              <button type="button" className="btn-primary" onClick={showPairCrops ? generatePair : onSelectImage}
                disabled={isUploading || (showPairCrops && (!pairCrops?.back || pairCropOpen || pairSubmitting))}>
                {showPairCrops ? pairSubmitting ? "Starting extraction…" : "Generate both · 2 Claws" : isUploading ? "Uploading…" : solarIconsEnabled ? <>Select Image &amp; Create <ArrowRight size={13} aria-hidden="true" /></> : "Select Image & Create →"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
});

export default NewProjectModal;
