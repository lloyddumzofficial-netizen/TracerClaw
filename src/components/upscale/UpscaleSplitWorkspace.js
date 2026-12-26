"use client";

import { CornersOutIcon, ImageIcon, WarningCircleIcon } from "@/components/icons";
import ImageToolSplitWorkspace from "@/components/image-tools/ImageToolSplitWorkspace";
import shared from "@/components/image-tools/image-tool.module.css";
import { UPSCALE_TOOL } from "@/components/image-tools/toolPresets";
import { getUpscaleTier } from "@/lib/standaloneUpscale";
import styles from "./UpscaleStudio.module.css";

export default function UpscaleSplitWorkspace({
  resolution, settingsOpen, sourceMeta, resultDimensions, ...props
}) {
  const { resultUrl, errorMessage, canRun, onRun, noCredits, topUpLabel, runLabel } = props;
  const target = getUpscaleTier(resolution)?.pixels;
  const scale = target && sourceMeta ? target / Math.max(sourceMeta.width, sourceMeta.height) : null;
  const dimensions = scale && `${Math.round(sourceMeta.width * scale)} × ${Math.round(sourceMeta.height * scale)} px`;
  const sourceHeading = (
    <div className={styles.paneTitle}>
      <ImageIcon size={17} solarVariant="duotone" />Original
      {sourceMeta && <small>{sourceMeta.width} × {sourceMeta.height} px</small>}
    </div>
  );
  const outputHeading = (
    <div className={styles.paneTitle}>
      <CornersOutIcon size={17} />{resultUrl ? "Upscaled image" : "Upscale preview"}
      {resultDimensions ? <small>{resultDimensions.width} × {resultDimensions.height} px</small>
        : resolution && <small>{resolution} · PNG</small>}
    </div>
  );
  const emptyOutput = (
    <div className={styles.placeholder}>
      {!errorMessage && dimensions && <span aria-hidden="true" className={styles.frame} style={{ "--ratio": sourceMeta.width / sourceMeta.height }} />}
      {errorMessage ? (
        <div role="alert"><WarningCircleIcon size={30} /><strong>{canRun ? "Upscale interrupted" : "Check your image"}</strong><p>{errorMessage}</p></div>
      ) : (
        <div>
          <CornersOutIcon size={32} solarVariant="duotone" />
          <strong>{dimensions || "Upscaled image"}</strong>
          <p>{dimensions ? "Estimated output size" : "Your result will appear here."}</p>
        </div>
      )}
      {!settingsOpen && canRun && <button className={styles.primary} type="button" onClick={onRun}>{noCredits ? topUpLabel : runLabel}</button>}
    </div>
  );

  return <ImageToolSplitWorkspace {...props} tool={UPSCALE_TOOL} className={shared.upscaleCanvas}
    outputPixels={resultDimensions}
    sourceHeading={sourceHeading} outputHeading={outputHeading} emptyOutput={emptyOutput} />;
}
