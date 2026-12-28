"use client";
import Image from "next/image";
import ThemedSelect from "@/components/icons/ThemedSelect";
import { useState } from "react";
import { SlidersHorizontalIcon as SlidersHorizontal, XIcon as X, LockKeyIcon as LockKeyhole, ArrowUpIcon as ArrowUp, ArrowDownIcon as ArrowDown, TrashIcon as Trash2, DownloadIcon as Download, PenNibIcon as PenTool, CircleNotchIcon as Loader2, ScanIcon as Scan, CheckCircleIcon as CheckCircle2, ScissorsIcon as Scissors } from "@/components/icons";
import styles from "./designExtract.module.css";
import FeatureBadge from "./FeatureBadge";
import LayerColorControls from "./LayerColorControls";
import { ArrowLeftIcon, CaretRightIcon, PaletteIcon } from "@/components/icons";
import { layerUpscaleAvailability } from "@/lib/designExtractUpscalePolicy";
export default function LayerInspector({ refinement = false, layer, view, disabled, pending = false, acceptPreview, downloadDisabled = disabled, upscaling = false, finishAllowance, checkingFinishAllowance = false, onUpscale, removingBackground = false, onRemoveBackground, convertingSvg = false, svgReady = false, onConvertSvg, onUpdate, onForward, onBackward, onDelete, onMask, onVersion, onDownload, onClose }) {
  const [tab, setTab] = useState("properties");
  const [colorLayerId, setColorLayerId] = useState(null);
  const raster = layer.kind !== "svg";
  const showColors = raster && !pending && colorLayerId === layer.id;
  const upscale = layerUpscaleAvailability(layer);
  const quality = `Native layer: ${layer.width} × ${layer.height} px. Enlarged to ${Math.round(layer.composition.scale * 100)}% in the composition; enlargement cannot recover lost detail.`;
  const svgAction = <button disabled={disabled} onClick={onConvertSvg} aria-busy={convertingSvg} title={svgReady ? "Download saved SVG" : "Advanced feature · Included"}>
    <span className={styles.layerActionContent}>{convertingSvg ? <Loader2 size={14} className={styles.spinner} /> : svgReady ? <Download size={14} /> : <PenTool size={14} />}
    <span>{convertingSvg ? "Converting to SVG…" : svgReady ? "Download SVG" : "Convert to SVG"}</span>
    {!convertingSvg && !svgReady && <FeatureBadge />}</span>
  </button>;
  const downloadButton = <button type="button" disabled={downloadDisabled} onClick={onDownload}><span className={styles.layerActionContent}><Download size={14} /><span>{raster ? "Download PNG" : "Download PNG preview"}</span></span></button>;
  return <aside className={styles.inspectorDock} data-design-inspector aria-label={showColors ? "Adjust colors" : "Layer properties"} onPointerDown={event => event.stopPropagation()}>
    {showColors ? <>
      <header className={styles.inspectorHeading}>
        <button type="button" aria-label="Back to layer properties" onClick={() => setColorLayerId(null)}><ArrowLeftIcon size={14} /></button>
        <h3 className={styles.layerColorHeading}>Adjust colors</h3>
        <button type="button" aria-label="Close color adjustments" onClick={() => { setColorLayerId(null); onClose(); }}><X size={14} /></button>
      </header>
      <LayerColorControls key={layer.id} layer={layer} disabled={disabled || layer.locked} onChange={colorAdjustments => onUpdate({ colorAdjustments })} />
    </> : <>
    <header className={styles.inspectorHeading}>
      <h3><SlidersHorizontal size={17} />Layer properties</h3>
      {!pending && <span>{view === "layout" ? "Overview" : "Composition"}</span>}
      <button type="button" aria-label="Close layer properties" onClick={onClose}><X size={16} /></button>
    </header>
    {pending ? <>
      <div className={styles.inspectorRefine}>
        <strong>{layer.name}</strong>
        <p>{layer.width} × {layer.height} px</p>
        <p>{acceptPreview ? "Accept the reviewed layers to edit, upscale, or convert this artwork." : "Editing tools become available after the layers are saved."}</p>
      </div>
      <footer className={styles.layerDownloads}>
        <section aria-label="Preview actions">
          {acceptPreview && <button type="button" onClick={acceptPreview.onClick} disabled={downloadDisabled}><CheckCircle2 size={14} />{acceptPreview.label}</button>}
          {downloadButton}
        </section>
      </footer>
    </> : <>
    {!refinement && <div className={styles.inspectorTabs} role="group" aria-label="Inspector tools">
      <button type="button" aria-pressed={tab === "properties" || !raster} onClick={() => setTab("properties")}>Properties</button>
      <button type="button" aria-label="Refine layer" aria-pressed={tab === "refine" && raster} onClick={() => setTab("refine")} disabled={!raster}>Refine</button>
    </div>}
    {tab === "properties" || !raster ? <div className={styles.properties}>
      <div className={styles.layerMetadata}>
        <label htmlFor="design-layer-name">Layer name</label>
        <label className={styles.lockControl}><span><LockKeyhole size={13} />Lock layer</span><input type="checkbox" checked={layer.locked} disabled={disabled} onChange={event => onUpdate({ locked: event.target.checked })} /></label>
        <input id="design-layer-name" value={layer.name} disabled={disabled} onChange={event => onUpdate({ name: event.target.value })} />
        <p className={styles.inspectorQuality} title={raster && layer.composition.scale > 1.05 ? quality : undefined}>
          {!raster && <span className={styles.svgBadge}>SVG</span>} {layer.width} × {layer.height} px
          {raster && layer.composition.scale > 1.05 && ` · ${Math.round(layer.composition.scale * 100)}% in composition`}
        </p>
      </div>
      <div className={styles.transformFields}>{["x", "y", "scale"].map(key => <label key={key}><span>{key === "scale" ? "Scale (×)" : `${key.toUpperCase()} position`}</span><input aria-label={`${view === "layout" ? "Overview" : "Composition"} ${key}`} type="number" step={key === "scale" ? .05 : 1} min={key === "scale" ? .01 : -32768} max={key === "scale" ? 20 : 32768} value={Math.round(layer[view][key] * 100) / 100} disabled={disabled || layer.locked} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value) && (key !== "scale" || value >= .01 && value <= 20)) onUpdate({ [view]: { ...layer[view], [key]: value } }); }} /></label>)}</div>
      <div className={styles.buttons}><button title="Bring forward" disabled={disabled || layer.locked} onClick={onForward}><ArrowUp size={14} />Forward</button><button title="Send backward" disabled={disabled || layer.locked} onClick={onBackward}><ArrowDown size={14} />Backward</button><button aria-label="Delete layer" title="Delete layer" disabled={disabled || layer.locked} onClick={onDelete}><Trash2 size={14} /></button></div>
      {!raster && <p className={styles.inspectorQuality}>{layer.vector?.psdMode === "raster" ? "SVG · Exports to PSD as pixels" : "SVG · Scalable vector paths"}</p>}
    </div> : null}
    {raster && (tab === "refine" || refinement || layer.baseVariant) && <div className={styles.inspectorRefine}>
      {(tab === "refine" || refinement) && <button disabled={disabled || layer.locked} onClick={onMask}>Refine mask</button>}
      {layer.baseVariant && <label className={styles.artworkVersion}>Artwork version<ThemedSelect aria-label="Artwork version" disabled={disabled || layer.locked} value={layer.acceptedVersion || "enhanced"} onChange={event => onVersion(event.target.value)}><option value="base">Base · native extraction</option>{layer.enhancedVariant && <option value="enhanced">Enhanced · enlarged</option>}{layer.maskedVariant && <option value="mask">Accepted mask edit</option>}</ThemedSelect></label>}
    </div>}
    {raster && <button type="button" className={styles.layerColorTrigger} disabled={disabled || layer.locked} onClick={() => setColorLayerId(layer.id)}>
      <PaletteIcon size={16} aria-hidden="true" /> Adjust colors <CaretRightIcon size={14} aria-hidden="true" />
    </button>}
    <footer className={styles.layerDownloads}>
      {(raster || !svgReady) && <section aria-label="Layer actions">
        <h4>Layer tools</h4>
        <div className={styles.layerToolGroup}>
          {raster && (finishAllowance || checkingFinishAllowance) && <div className={styles.finishAllowance} aria-live="polite" aria-busy={checkingFinishAllowance}>
            <p>{checkingFinishAllowance ? "Checking allowance…" : finishAllowance.state === "unlocked" ? "Unlocked for this extraction" : finishAllowance.state === "held" ? "Unlock in progress" : <>
              <span>Unlock both once</span>{" "}<span><Image src="/new-logo/claw-credit-v2.svg" alt="" width={14} height={14} />1 Claw</span>
            </>}</p>
            <div>
              {["upscale", "svg"].map(action => <span key={action}>
                <span>{action === "upscale" ? "Upscale" : "SVG"}</span>
                <strong>{checkingFinishAllowance ? "—" : `${finishAllowance.remaining[action]} ${finishAllowance.state === "locked" ? "included" : "left"}`}</strong>
              </span>)}
            </div>
          </div>}
          {raster && <>
            <button disabled={disabled || layer.locked || !upscale.plan} aria-busy={upscaling} aria-describedby="layer-upscale-details" onClick={onUpscale} title={upscale.reason}>
              <span className={styles.layerActionContent}>
                {upscaling ? <Loader2 size={16} className={styles.spinner} /> : <Scan size={16} />}
                <span>{upscaling ? "Upscaling image…" : upscale.label}
                  <small id="layer-upscale-details" aria-hidden="true" className={styles.upscaleDetails}>{upscale.reason}</small>
                </span>
                {!upscaling && upscale.plan && <FeatureBadge />}
              </span>
            </button>
            {!layer.backgroundRemoval && <button type="button" disabled={disabled || layer.locked} aria-busy={removingBackground} onClick={onRemoveBackground}>
              <span className={styles.layerActionContent}>
                {removingBackground ? <Loader2 size={16} className={styles.spinner} /> : <Scissors size={16} />}
                <span>{removingBackground ? "Removing background…" : "Remove background"}</span>
                {!removingBackground && <FeatureBadge />}
              </span>
            </button>}
          </>}
          {!svgReady && svgAction}
        </div>
      </section>}
      <section aria-label="Layer downloads">
        {svgReady && svgAction}
        {downloadButton}
      </section>
    </footer>
    </>}
    </>}
  </aside>;
}
