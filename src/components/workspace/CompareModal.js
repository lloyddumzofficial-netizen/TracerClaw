"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckCircleIcon, XIcon, CaretLeftIcon, CaretRightIcon, DownloadIcon, ArrowsOutSimpleIcon } from "@/components/icons";
import SafeInlineSVG from "@/components/shared/SafeInlineSVG";
import { CompareMark } from "./GarmentActionIcons";
import ReviewButton from "./ReviewButton";
import { pendingOutputLabel, savedRaster } from "./garmentResults";
import { garmentWidthFactor } from "@/lib/garmentSides";
import styles from "./CompareModal.module.css";

// Load cached artwork directly. Only retry through the proxy when a direct URL fails.
function retryThroughProxy(event, onFailure) {
  const image = event.currentTarget;
  if (image.dataset.viaProxy) return onFailure();
  image.dataset.viaProxy = "1";
  image.src = `/api/proxy?url=${encodeURIComponent(image.src)}`;
}

function imageInfo(image) {
  return { url: image.currentSrc, width: image.naturalWidth, height: image.naturalHeight };
}

function validDimensions(image) {
  return Number.isFinite(image?.width) && image.width > 0 &&
    Number.isFinite(image.height) && image.height > 0;
}

function megapixels(image) {
  if (!validDimensions(image)) return "—";
  const mp = image.width * image.height / 1_000_000;
  if (!Number.isFinite(mp)) return "—";
  if (mp < 0.01) return "<0.01 MP";
  return `${Number(mp.toFixed(mp < 1 ? 2 : 1))} MP`;
}

function ResolutionGain({ original, result }) {
  const ready = validDimensions(original) && validDimensions(result);
  const widthScale = ready ? result.width / original.width : 0;
  const heightScale = ready ? result.height / original.height : 0;
  const matched = ready && Math.abs(widthScale - heightScale) <=
    Math.max(widthScale, heightScale) * 0.01;
  const formatScale = value => `${Number(value.toFixed(value < 0.1 ? 3 : 1))}×`;
  return (
    <section className={styles.resolution} aria-label="Resolution gain">
      <h3>Resolution gain <ArrowsOutSimpleIcon size={14} aria-hidden="true" /></h3>
      <dl className={styles.resolutionStats}>
        <div>
          <dt>{matched && widthScale > 1 ? "Larger dimensions" : ready && !matched ? "Dimension scaling" : "Dimension scale"}</dt>
          <dd>{!ready ? "—" : matched ? formatScale(widthScale) : (
            <span className={styles.axisScales}><span>W {formatScale(widthScale)}</span><span>H {formatScale(heightScale)}</span></span>
          )}</dd>
        </div>
        <div>
          <dt>Output resolution</dt>
          <dd>{megapixels(result)}</dd>
        </div>
      </dl>
      <p>Original: {megapixels(original)}</p>
    </section>
  );
}

function ArtworkDetails({ original, result, output }) {
  return (
    <section className={styles.details} aria-label="Artwork details">
      <h3>Artwork details</h3>
      <dl>
        {[["Original", original], [output, result]].map(([label, image]) => (
          <div key={label}>
            <dt>{image?.url && <img src={image.url} alt="" draggable={false} />}{label}</dt>
            <dd>{image?.url ? `${image.width} × ${image.height} px` : image?.failed ? "Unavailable" : "Loading…"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ComparisonViewer({ project, ratio, raster, output, onOriginal, onResult, palette, onPalette }) {
  const [split, setSplit] = useState(50);
  const views = [[100, "Original"], [50, "Split"], [0, output]];

  return (
    <section className={styles.viewer} aria-label="Artwork preview">
      <div className={styles.stage}>
        <div className={styles.canvas} id="compare-container"
          style={{ "--split": `${split}%`, "--ratio": ratio || 1, visibility: ratio ? "visible" : "hidden" }}>
          {raster ? (
            <img src={raster} alt="After" className={styles.image} decoding="async" hidden={Boolean(palette)}
              draggable={false} onError={event => retryThroughProxy(event, () => onResult({ failed: true }))}
              onLoad={event => onResult(imageInfo(event.currentTarget))} />
          ) : (
            <SafeInlineSVG url={project.svg_url ? `/api/proxy?url=${encodeURIComponent(project.svg_url)}` : null}
              className={styles.image} />
          )}
          {palette?.url && <img src={palette.url} alt="Palette colors" className={styles.image}
            draggable={false} onError={() => onPalette({ failed: true })}
            onLoad={event => onPalette({ url: palette.url, image: event.currentTarget })} />}
          <img src={project.original_image_url} alt="Original" decoding="async" draggable={false}
            id="compare-overlay-img" className={`${styles.image} ${styles.original}`}
            onError={event => retryThroughProxy(event, () => onOriginal({ failed: true }))}
            onLoad={event => onOriginal(imageInfo(event.currentTarget))} />
          <input type="range" min="0" max="100" step="0.1" value={split}
            aria-label="Compare original and result" aria-valuetext={`${Math.round(split)}% original`}
            className={styles.slider} onChange={event => setSplit(event.currentTarget.valueAsNumber)}
            onDoubleClick={() => setSplit(50)} />
          <div id="compare-slider-line" className={styles.divider} aria-hidden="true">
            <span><CaretLeftIcon size={11} /><CaretRightIcon size={11} /></span>
          </div>
        </div>
      </div>
      <div className={styles.viewActions}>
        <div className={styles.controls} role="group" aria-label="Comparison view">
          {views.map(([position, label]) => (
            <button key={position} type="button" onClick={() => setSplit(position)}
              aria-pressed={position === 50 ? split > 0 && split < 100 : split === position}
              title={position === 50 ? "Reset split to center" : undefined}>
              {label}
            </button>
          ))}
        </div>
        {project.trace_type === "mockup" && raster &&
          <ReviewButton className={styles.reviewButton} sourceUrl={project.original_image_url} projectId={project.id} palette={!!palette}
            sourceSides={project.sourceSides}
            disabled={Boolean(palette && !palette.image)} resultUrl={palette?.url || raster}>
            Check artwork <ArrowsOutSimpleIcon size={13} aria-hidden="true" />
          </ReviewButton>}
      </div>
    </section>
  );
}

export default function CompareModal({ project, onClose, children, message, downloading, onDownloadPng }) {
  const dialog = useRef(null);
  const [original, setOriginal] = useState(null);
  const [result, setResult] = useState(null);
  const sourceRatio = original?.width ? original.width / original.height : null;
  const ratio = project.trace_type === "mockup" && sourceRatio && validDimensions(result)
    ? sourceRatio * garmentWidthFactor(sourceRatio, result.width / result.height) : sourceRatio;
  const raster = savedRaster(project);
  const canChoosePalette = Boolean(onDownloadPng && raster && project.svg_url);
  const [usePalette, setUsePalette] = useState(canChoosePalette && /\/palette\/vector_\d+\.svg(?:[?#]|$)/.test(project.svg_url));
  const [palette, setPalette] = useState(null);
  const paletteSelected = canChoosePalette && usePalette;
  const pending = pendingOutputLabel(project);
  const output = project.trace_type === "pattern" ? "Retraced" : !raster ? "Vector"
    : raster === project.upscaled_image_url && raster !== project.generated_image_url ? "HD Upscale" : "Flat Extract";
  // Decode the saved SVG as an image only when requested. The preview and
  // the PNG export share this exact source, including transparent regions.
  useEffect(() => {
    if (!paletteSelected) return;
    const controller = new AbortController();
    let url;
    async function loadPalette() {
      try {
        const response = await fetch(`/api/proxy?url=${encodeURIComponent(project.svg_url)}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
        });
        if (!response.ok) throw new Error();
        const svg = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        setPalette({ url });
      } catch {
        if (!controller.signal.aborted) setPalette({ failed: true });
      }
    }
    loadPalette();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [paletteSelected, project.svg_url]);
  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="comparison-title"
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}>
      <header className={styles.header}>
        <CompareMark />
        <div>
          <h2 id="comparison-title">Compare artwork</h2>
          <p>Drag the divider to compare the original and the result.</p>
        </div>
        <span className={styles.status}><CheckCircleIcon size={15} /> {pending || "Output ready"}</span>
        <button type="button" onClick={onClose} aria-label="Close comparison"><XIcon size={17} /></button>
      </header>
      {original?.failed || result?.failed ? (
        <p className={styles.unavailable} role="alert">Preview unavailable. Close and reopen Compare to retry.</p>
      ) : (
        <ComparisonViewer project={project} ratio={ratio} raster={raster} output={paletteSelected ? "Palette" : output}
          palette={paletteSelected ? palette || {} : null} onPalette={setPalette}
          onOriginal={setOriginal} onResult={setResult} />
      )}
      {(message || (paletteSelected && !palette?.image)) && (
        <div className={styles.notices}>
          {paletteSelected && !palette?.image && (palette?.failed
            ? <p role="alert" className={styles.feedback}>Palette unavailable. Switch to {output} or reselect Palette to retry.</p>
            : <p role="status" className={styles.feedback}>Loading palette…</p>)}
          {message && <p className={styles.feedback} role={message.error ? "alert" : "status"}>{message.text}</p>}
        </div>
      )}
      <aside className={styles.sidebar} aria-label="Export and tools">
        <div className={styles.tools}>
          <h3>Export &amp; tools</h3>
          {children}
          {raster && onDownloadPng && (
            <div className={styles.pngExport}>
              {canChoosePalette && (
                <select aria-label="PNG color source" disabled={Boolean(downloading)}
                  title={paletteSelected ? "Current SVG palette" : `${output} · Original colors`}
                  value={paletteSelected ? "palette" : "raster"}
                  onChange={event => {
                    setPalette(null);
                    setUsePalette(event.target.value === "palette");
                  }}>
                  <option value="raster">{output === "HD Upscale" ? "HD" : "Flat"}</option>
                  <option value="palette">Palette</option>
                </select>
              )}
              <button type="button" className={styles.action}
                disabled={Boolean(downloading) || (paletteSelected && (!palette?.image || !validDimensions(result)))}
                aria-busy={downloading === "png"} title={`Download ${paletteSelected ? "the current SVG palette" : output} as PNG`}
                onClick={event => onDownloadPng(raster, event.currentTarget, paletteSelected
                  ? { image: palette.image, width: result.width, height: result.height } : null)}>
                <DownloadIcon size={16} aria-hidden="true" />
                {downloading === "png" ? "Preparing PNG…" : "Download as PNG"}
              </button>
            </div>
          )}
        </div>
        {raster && <ArtworkDetails original={original} result={paletteSelected && palette?.image && result
          ? { ...result, url: palette.url } : result} output={paletteSelected && palette?.image ? "Palette PNG" : output} />}
        <ResolutionGain original={original} result={result} />
        <button type="button" className={styles.action} onClick={onClose}>Done</button>
      </aside>
    </dialog>
  );
}
