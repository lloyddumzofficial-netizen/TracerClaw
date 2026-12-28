"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { CheckCircleIcon, XIcon, CaretLeftIcon, CaretRightIcon, DownloadIcon } from "@/components/icons";
import SafeInlineSVG from "@/components/shared/SafeInlineSVG";
import { CompareMark } from "./GarmentActionIcons";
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

function ComparisonViewer({ project, ratio, raster, output, onOriginal, onResult }) {
  const [split, setSplit] = useState(50);
  const views = [[100, "Original"], [50, "Split"], [0, output]];

  return (
    <section className={styles.viewer} aria-label="Artwork preview">
      <div className={styles.stage}>
        <div className={styles.canvas} id="compare-container"
          style={{ "--split": `${split}%`, "--ratio": ratio || 1, visibility: ratio ? "visible" : "hidden" }}>
          {raster ? (
            <img src={raster} alt="After" className={styles.image} decoding="async"
              draggable={false} onError={event => retryThroughProxy(event, () => onResult({ failed: true }))}
              onLoad={event => onResult(imageInfo(event.currentTarget))} />
          ) : (
            <SafeInlineSVG url={project.svg_url ? `/api/proxy?url=${encodeURIComponent(project.svg_url)}` : null}
              className={styles.image} />
          )}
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
      <div className={styles.controls} role="group" aria-label="Comparison view">
        {views.map(([position, label]) => (
          <button key={position} type="button" onClick={() => setSplit(position)}
            aria-pressed={position === 50 ? split > 0 && split < 100 : split === position}
            title={position === 50 ? "Reset split to center" : undefined}>
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

export default function CompareModal({ project, onClose, children, checklist, message, downloading, onDownloadPng }) {
  const dialog = useRef(null);
  const [original, setOriginal] = useState(null);
  const [result, setResult] = useState(null);
  const ratio = original?.width ? original.width / original.height : null;
  const raster = [project.upscaled_image_url, project.generated_image_url]
    .find(url => url && url !== "REFUNDED");
  const output = project.trace_type === "pattern" ? "Retraced" : !raster ? "Vector"
    : raster === project.upscaled_image_url && raster !== project.generated_image_url ? "HD Upscale" : "Flat Extract";
  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="comparison-title"
      data-portrait={ratio && ratio < .8 ? "true" : undefined}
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
        <span className={styles.status}><CheckCircleIcon size={15} /> Output ready</span>
        <button type="button" onClick={onClose} aria-label="Close comparison"><XIcon size={17} /></button>
      </header>
      {original?.failed || result?.failed ? (
        <p className={styles.unavailable} role="alert">Preview unavailable. Close and reopen Compare to retry.</p>
      ) : (
        <ComparisonViewer project={project} ratio={ratio} raster={raster} output={output}
          onOriginal={setOriginal} onResult={setResult} />
      )}
      <aside className={styles.sidebar} aria-label="Export and tools">
        <div className={styles.tools}>
          <h3>Export &amp; tools</h3>
          {children}
          {raster && onDownloadPng && (
            <button type="button" className={styles.action} disabled={Boolean(downloading)}
              aria-busy={downloading === "png"} title={`Download the full-size ${output} as PNG`}
              onClick={event => onDownloadPng(raster, event.currentTarget)}>
              <DownloadIcon size={16} aria-hidden="true" />
              {downloading === "png" ? "Preparing PNG…" : "Download as PNG"}
            </button>
          )}
          {message && <p className={styles.feedback} role={message.error ? "alert" : "status"}>{message.text}</p>}
        </div>
        {raster && <ArtworkDetails original={original} result={result} output={output} />}
        <div className={styles.checks}>{checklist}</div>
        <button type="button" className={styles.action} onClick={onClose}>Done</button>
      </aside>
    </dialog>
  );
}
