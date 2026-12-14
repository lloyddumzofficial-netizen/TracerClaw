"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRightIcon, ListChecksIcon, XIcon } from "@/components/icons";
import { inspectPrintSize } from "@/lib/printReadiness";
import styles from "./PrintReadinessInspector.module.css";

// Read full-resolution strips so small transparent areas survive the check.
// Yield between strips and release the temporary canvas when the dialog closes.
function checkTransparency(image, report) {
  const canvas = document.createElement("canvas");
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  canvas.width = width;
  canvas.height = Math.max(1, Math.floor(524288 / width));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let y = 0;
  let frame;
  function release() {
    cancelAnimationFrame(frame);
    canvas.width = canvas.height = 0;
  }
  function scan() {
    try {
      const rows = Math.min(canvas.height, height - y);
      context.clearRect(0, 0, width, rows);
      context.drawImage(image, 0, y, width, rows, 0, 0, width, rows);
      const { data } = context.getImageData(0, 0, width, rows);
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 255) {
          report("Detected");
          release();
          return;
        }
      }
      y += rows;
      if (y < height) {
        frame = requestAnimationFrame(scan);
        return;
      }
      report("Fully opaque");
    } catch {
      report("Unable to check");
    }
    release();
  }
  frame = requestAnimationFrame(scan);
  return release;
}

function display(value) {
  return Number(value.toFixed(2));
}

// Don't round a maximum up to a size that would fail the same PPI check.
function maximum(value) {
  return Math.floor(value * 100 + 1e-8) / 100;
}

function SizeCheck({ image, transparency }) {
  const [unit, setUnit] = useState("in");
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [target, setTarget] = useState("300");
  const result = inspectPrintSize(image, width, height, unit, target);
  const hasSize = result?.ppi != null;

  function changeUnit(next) {
    if (next === unit) return;
    const factor = next === "cm" ? 2.54 : 1 / 2.54;
    const convert = value => value === "" ? "" : String(Number((Number(value) * factor).toPrecision(12)));
    setWidth(convert);
    setHeight(convert);
    setUnit(next);
  }

  return (
    <>
      <div className={styles.fields}>
        <label>Width
          <input type="number" min="0" step="any" inputMode="decimal" value={width}
            placeholder={result?.autoWidth ? String(display(result.autoWidth)) : "Auto"}
            onChange={event => setWidth(event.target.value)} />
        </label>
        <label>Height
          <input type="number" min="0" step="any" inputMode="decimal" value={height}
            placeholder={result?.autoHeight ? String(display(result.autoHeight)) : "Auto"}
            onChange={event => setHeight(event.target.value)} />
        </label>
        <label>Unit
          <select value={unit} onChange={event => changeUnit(event.target.value)}>
            <option value="in">in</option>
            <option value="cm">cm</option>
          </select>
        </label>
        <label>Target PPI
          <input type="number" min="1" step="1" inputMode="numeric" value={target}
            onChange={event => setTarget(event.target.value)} />
        </label>
      </div>
      <p>Enter one dimension to keep proportions, or both to check fit. Use your print shop’s target pixels per inch (PPI).</p>
      <div className={styles.results} aria-live="polite" aria-atomic="true">
        <dl>
          <div>
            <dt>{result?.mismatch ? "Lowest effective PPI" : "Effective PPI"}</dt>
            <dd data-warning={hasSize && !result.meetsTarget}>
              {hasSize ? maximum(result.ppi) : "—"}
            </dd>
          </div>
          <div><dt>Max size at target</dt><dd>{result
            ? `${maximum(result.maxWidth)} × ${maximum(result.maxHeight)} ${unit}` : "—"}</dd></div>
          <div><dt>Aspect ratio</dt><dd data-warning={result?.mismatch}>
            {!hasSize ? "—" : result.mismatch ? "Doesn’t match" : "Matches"}
          </dd></div>
          <div><dt>Transparency</dt><dd>{transparency}</dd></div>
        </dl>
        {!result && <p data-warning="true">Use positive dimensions and a whole number for target PPI.</p>}
        {hasSize && (
          <p data-warning={!result.meetsTarget}>
            {result.meetsTarget ? "Meets your resolution target." : "Below target. Reduce the print size or use a higher-resolution image."}
          </p>
        )}
        {result?.mismatch && (
          <p>To avoid stretching, clear the height to use {display(result.autoHeight)} {unit} at this width.</p>
        )}
      </div>
    </>
  );
}

function InspectorDialog({ url, label, onClose }) {
  const dialog = useRef(null);
  const [image, setImage] = useState(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [transparency, setTransparency] = useState("Checking…");

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (!url) return;
    const source = new Image();
    let stopScan;
    source.onload = () => {
      setImage({ width: source.naturalWidth, height: source.naturalHeight });
      stopScan = checkTransparency(source, setTransparency);
    };
    source.onerror = () => setError(true);
    source.src = "/api/proxy?url=" + encodeURIComponent(url);
    return () => {
      source.onload = source.onerror = null;
      source.removeAttribute("src");
      stopScan?.();
    };
  }, [url, attempt]);

  return (
    <dialog ref={dialog} className={styles.dialog} aria-label="Print Readiness Inspector"
      onKeyDown={event => event.stopPropagation()}
      onClose={event => { if (!event.currentTarget.open) onClose(); }}>
      <header>
        <ListChecksIcon size={19} aria-hidden="true" />
        <h2>Print Readiness Inspector</h2>
        <button type="button" aria-label="Close inspector" onClick={() => dialog.current.close()}>
          <XIcon size={16} aria-hidden="true" />
        </button>
      </header>
      <div className={styles.body}>
        {!url ? <p>Only the SVG is available. There’s no raster image to measure.</p>
          : error ? <p role="alert">Couldn’t load the image. <button type="button" onClick={() => {
            setError(false);
            setAttempt(value => value + 1);
          }}>Try again</button></p>
          : !image ? <p role="status">Checking image…</p>
          : <>
            <div className={styles.source}><strong>{label}</strong> {image.width} × {image.height} px</div>
            <SizeCheck image={image} transparency={transparency} />
          </>}
        <p>PPI applies to raster images. SVG paths scale independently. Check lettering and fine lines at final print size.</p>
      </div>
    </dialog>
  );
}

export default function PrintReadinessInspector({ project, disabled }) {
  const [open, setOpen] = useState(false);
  const url = [project.upscaled_image_url, project.generated_image_url].find(value => value && value !== "REFUNDED");
  const label = url && url === project.upscaled_image_url && url === project.generated_image_url ? "Native size"
    : url === project.upscaled_image_url ? "HD Upscale"
    : project.trace_type === "pattern" ? "Pattern Retrace" : "Flat Extract";

  return (
    <>
      <button type="button" className={styles.trigger} disabled={disabled} aria-haspopup="dialog"
        aria-label="Inspect print readiness" onClick={() => setOpen(true)}>
        Inspect <ArrowUpRightIcon size={12} aria-hidden="true" />
      </button>
      {open && createPortal(
        <InspectorDialog key={url} url={url} label={label} onClose={() => setOpen(false)} />,
        document.body,
      )}
    </>
  );
}
