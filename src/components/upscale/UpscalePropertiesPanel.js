"use client";

import {
  ArrowsClockwiseIcon, CaretRightIcon, CheckCircleIcon, CircleNotchIcon,
  CornersOutIcon, DownloadIcon, PackageIcon, PlusIcon, ShieldCheckIcon, SparkleIcon, XIcon,
} from "@/components/icons";
import { UPSCALE_TOOL } from "@/components/image-tools/toolPresets";
import { UPSCALE_RESOLUTIONS } from "@/lib/standaloneUpscale";
import useElapsedTime, { formatElapsedTime } from "@/hooks/useElapsedTime";
import styles from "./UpscaleStudio.module.css";

export default function UpscalePropertiesPanel({
  resolution, onResolutionChange, resultDimensions, hasPendingAttempt, fileName, sourceUrl, sourceMeta,
  credits, isProcessing, hasProcessableSource, noCredits, resultUrl, onRun, onDownload, onReplace,
  onNewImage, onClose, closeButtonRef, processingStatus, runLabel, topUpLabel, output,
}) {
  const elapsed = useElapsedTime(isProcessing);
  const locked = isProcessing || hasPendingAttempt || Boolean(resultUrl);
  const tier = UPSCALE_RESOLUTIONS[resolution];
  const needsCredits = noCredits && hasProcessableSource && !locked;
  const status = isProcessing ? processingStatus : resultUrl ? "Complete" : hasPendingAttempt ? "Check status" : null;

  return (
    <aside className={styles.inspector} aria-label={UPSCALE_TOOL.settingsTitle}>
      <header>
        <SparkleIcon size={17} /><h2>Upscale settings</h2>
        <button ref={closeButtonRef} type="button" onClick={onClose} aria-label="Close settings panel" aria-expanded="true"><XIcon size={17} /></button>
      </header>
      <div className={styles.sections}>
        <section>
          <h3>Source image</h3>
          <div className={styles.source}>
            <img src={sourceUrl} alt="" />
            <div>
              <strong title={fileName}>{fileName || "Uploaded artwork"}</strong>
              <small>{sourceMeta ? `${sourceMeta.format} · ${sourceMeta.fileSize}` : "Reading image…"}</small>
            </div>
          </div>
        </section>

        <section>
          <h3 id="upscale-resolution">Output resolution</h3>
          {tier ? (
            <div className={styles.options} role="radiogroup" aria-labelledby="upscale-resolution">
              {Object.entries(UPSCALE_RESOLUTIONS).map(([name, { credits: cost }]) => (
                <label key={name}>
                  <input type="radio" name="upscale-resolution" value={name} disabled={locked}
                    checked={name === resolution} onChange={() => onResolutionChange(name)} />
                  <span className={styles.resolutionCard}>
                    {name === "2K" ? <CornersOutIcon size={20} aria-hidden="true" /> : <SparkleIcon size={20} aria-hidden="true" />}
                    <span className={styles.resolutionCopy}>
                      <b>{name} resolution</b>
                      <small>{cost} {cost === 1 ? "credit" : "credits"} per image</small>
                    </span>
                    <span className={styles.resolutionCost} aria-hidden="true">{cost}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : <strong>Saved upscale</strong>}
          {tier && <small className={styles.hint}>Keeps the original aspect ratio.</small>}
        </section>

        <section>
          <h3>Output details</h3>
          <dl className={styles.details}>
            <div><dt>Original</dt><dd>{sourceMeta ? `${sourceMeta.width} × ${sourceMeta.height} px` : "Reading…"}</dd></div>
            <div><dt>{resultUrl ? "Output" : "Target edge"}</dt><dd>{resultUrl
              ? resultDimensions ? `${resultDimensions.width} × ${resultDimensions.height} px` : "Reading…"
              : tier ? `${tier.pixels.toLocaleString("en-US")} px` : "Saved job"}</dd></div>
            <div><dt>Format</dt><dd>{tier ? "PNG" : "Saved image"}</dd></div>
            {tier && <div><dt>Model</dt><dd>{UPSCALE_TOOL.modeName}</dd></div>}
          </dl>
        </section>

        <section>
          <div className={styles.balance} aria-live="polite">
            {resultUrl && tier ? (
              output.unavailable ? <span>Sharpening unavailable · Original output</span> :
              <label className={styles.sharpen}>
                <input type="checkbox" checked={output.sharpen} onChange={event => output.setSharpen(event.target.checked)} />
                Sharpen details
              </label>
            ) : status ? <><span>{status}</span>{isProcessing ? <b>{formatElapsedTime(elapsed)}</b> : resultUrl && <CheckCircleIcon size={16} />}</>
              : <><span><PackageIcon size={15} />Upscale Credits</span><b>{credits ?? "–"} available</b></>}
          </div>
          {resultUrl ? (
            <button type="button" className={styles.primary} disabled={output.busy} onClick={onDownload}><DownloadIcon size={17} />{output.busy ? "Preparing PNG…" : UPSCALE_TOOL.downloadLabel}</button>
          ) : (
            <button type="button" className={styles.primary} onClick={onRun} disabled={isProcessing || !hasProcessableSource}>
              {isProcessing ? <><CircleNotchIcon size={17} className="animate-spin" />Processing…</>
                : needsCredits ? <><PackageIcon size={17} />{topUpLabel}</> : <><SparkleIcon size={17} />{runLabel}</>}
            </button>
          )}
          <h3 className={styles.toolsHeading}>Export &amp; tools</h3>
          <div className={styles.tools}>
            {!resultUrl && <button type="button" disabled><DownloadIcon size={16} />{UPSCALE_TOOL.downloadLabel}</button>}
            <button type="button" onClick={onReplace} disabled={isProcessing}><ArrowsClockwiseIcon size={16} />Replace source<CaretRightIcon size={13} /></button>
            <button type="button" onClick={onNewImage} disabled={isProcessing}><PlusIcon size={16} />New image<CaretRightIcon size={13} /></button>
          </div>
        </section>
      </div>
      <footer><ShieldCheckIcon size={14} />Files auto-delete after 3 days</footer>
    </aside>
  );
}
