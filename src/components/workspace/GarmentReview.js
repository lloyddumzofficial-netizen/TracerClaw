"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { XIcon, ColumnsIcon } from "@/components/icons";
import { garmentWidthFactor, SIDE_EXTENSIONS } from "@/lib/garmentSides";
import { readAccuracy, savedCrop, writeAccuracy } from "@/lib/garmentAccuracy";
import { surface, decodeArtwork, renderSides, sideSizes, downloadSides } from "./garmentSideCanvas";
import { LockCanvas, LockControls } from "./GarmentLocks";
import { panelFit, reviewTiles } from "@/lib/garmentReview";
import styles from "./GarmentReview.module.css";

async function load(url) {
  const image = await decodeArtwork(url);
  const { naturalWidth: w, naturalHeight: h } = image;
  const scale = Math.min(1, 1200 / Math.max(w, h));
  const context = surface(w * scale, h * scale);
  context.drawImage(image, 0, 0, context.canvas.width, context.canvas.height);
  return { image, canvas: context.canvas, ratio: w / h, width: w, height: h, url };
}

function analyze(source, result, factor) {
  const w = 192, h = 288;
  function pixels(canvas, scale) {
    const ctx = surface(w, h);
    ctx.drawImage(canvas, w * (1 - scale) / 2, 0, w * scale, h);
    return ctx.getImageData(0, 0, w, h).data;
  }
  return reviewTiles(pixels(source, 1), result && pixels(result, factor), w, h);
}

// Trim transparent template padding and retain only its silhouette. The file
// stays in the browser and is never inserted into the DOM as SVG markup.
async function readPanel(file) {
  if (file.size > 10 * 1024 * 1024 || !["image/png", "image/svg+xml"].includes(file.type)) throw new Error();
  const url = URL.createObjectURL(file);
  try {
    const { canvas } = await load(url);
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
    let left = width, top = height, right = -1, bottom = -1, count = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 32) continue;
      const x = (i >> 2) % width, y = Math.floor((i >> 2) / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      count++;
    }
    if (!count || count === width * height) throw new Error();
    const ctx = surface(right - left + 1, bottom - top + 1);
    ctx.drawImage(canvas, -left, -top);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = "#F4F4F1";
    ctx.fillRect(0, 0, width, height);
    return { mask: ctx.canvas, ratio: ctx.canvas.width / ctx.canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function guide(ctx, x, y, width, height, warning = false) {
  ctx.save();
  ctx.strokeStyle = "#111315";
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, width, height);
  ctx.strokeStyle = warning ? "#D98484" : "#F4F4F1";
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 5]);
  ctx.strokeRect(x, y, width, height);
  ctx.restore();
}

function drawFit(ctx, artwork, factor, ratio, fit, center, panel, template) {
  const height = 1000;
  const w = height * ratio;
  const target = fit ? Math.min(4, panel / center) * w : w * factor;
  const targetH = template ? target / template.ratio : height;
  const bleed = fit ? Math.min(2, (fit.required - panel) / (2 * center)) * w : 0;
  const scale = Math.min(1120 / Math.max(w * factor, target + 2 * bleed), 1280 / Math.max(height, targetH + 2 * bleed));
  const W = w * scale, H = height * scale, P = target * scale, T = targetH * scale, B = bleed * scale;
  ctx.canvas.width = Math.ceil(Math.max(W * factor, P + B * 2)) + 16;
  ctx.canvas.height = Math.ceil(Math.max(H, T + B * 2)) + 16;
  ctx.translate(ctx.canvas.width / 2, ctx.canvas.height / 2);
  ctx.drawImage(artwork, -W * factor / 2, -H / 2, W * factor, H);
  if (template) {
    // Keep the ink inside the silhouette at true color. Only dim the excess
    // and mark the part of the pattern outside the available artwork.
    const overlay = surface(ctx.canvas.width, ctx.canvas.height);
    overlay.translate(ctx.canvas.width / 2, ctx.canvas.height / 2);
    overlay.drawImage(template.mask, -P / 2, -T / 2, P, T);
    overlay.globalCompositeOperation = "source-in";
    overlay.fillStyle = "#D98484";
    overlay.fillRect(-P / 2, -T / 2, P, T);
    overlay.clearRect(-W * factor / 2, -H / 2, W * factor, H);
    ctx.drawImage(overlay.canvas, -ctx.canvas.width / 2, -ctx.canvas.height / 2);
    overlay.globalCompositeOperation = "copy";
    overlay.fillStyle = "rgb(11 11 11 / 72%)";
    overlay.fillRect(-W * factor / 2, -H / 2, W * factor, H);
    overlay.globalCompositeOperation = "destination-out";
    overlay.drawImage(template.mask, -P / 2, -T / 2, P, T);
    ctx.drawImage(overlay.canvas, -ctx.canvas.width / 2, -ctx.canvas.height / 2);
  }
  if (factor > 1) guide(ctx, -W / 2, -H / 2, W, H);
  if (fit) guide(ctx, -P / 2 - B, template ? -T / 2 - B : -H / 2, P + 2 * B,
    template ? T + 2 * B : H, fit.short > 1e-8 || fit.vertical > 1e-8);
  ctx.strokeStyle = "rgb(244 244 241 / 60%)";
  ctx.beginPath();
  ctx.moveTo(0, -H / 2);
  ctx.lineTo(0, H / 2);
  ctx.stroke();
}

// Show the added area and an equal strip inside the crop, without a guide
// line covering either join. Keep both sides at exactly the same scale.
function drawEdges(ctx, image, factor, band) {
  const { width, height } = image;
  const pad = width * (factor - 1) / (2 * factor);
  const strip = Math.min(width / 2, Math.max(pad * 2, height / 7));
  const h = height * .4;
  const top = band * (height - h) / 2;
  const scale = Math.min(550 / strip, 960 / h);
  const w = Math.round(strip * scale);
  ctx.canvas.width = w * 2 + 16;
  ctx.canvas.height = Math.round(h * scale) + 24;
  for (const right of [false, true]) {
    const x = right ? w + 16 : 0;
    ctx.drawImage(image, right ? width - strip : 0, top, strip, h, x, 12, w, h * scale);
    const join = x + (right ? strip - pad : pad) * scale;
    ctx.fillStyle = "#F4F4F1";
    ctx.fillRect(join - 1, 0, 2, 10);
    ctx.fillRect(join - 1, ctx.canvas.height - 10, 2, 10);
  }
}

function drawPair(ctx, front, back, reverse, offset) {
  ctx.canvas.width = 760;
  ctx.canvas.height = 1000;
  const [a, b] = reverse ? [back, front] : [front, back];
  for (const side of [a, b]) {
    const width = 1000 * side.ratio;
    ctx.drawImage(side.canvas, side === a ? 380 - width : 380, side === back ? offset * 10 : 0, width, 1000);
  }
  for (let y = 100; y < 1000; y += 100) {
    ctx.fillStyle = "rgb(244 244 241 / 50%)";
    ctx.fillRect(0, y, 760, 1);
  }
  guide(ctx, -2, -2, 382, 1004);
}

function drawChanges(ctx, source, result, factor, region, regions) {
  const w = Math.max(1, Math.round(Math.min(610, 1000 * source.ratio)));
  const h = Math.max(1, Math.round(w / source.ratio));
  ctx.canvas.width = 2 * w + 12;
  ctx.canvas.height = h;
  for (const [index, image] of [source, result].entries()) {
    const x = index * (w + 12);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, w, h);
    ctx.clip();
    ctx.translate(x, 0);
    if (region != null) {
      ctx.scale(3, 3);
      ctx.translate(-Math.min(2/3, Math.max(0, (region % 4 + .5) / 4 - 1/6)) * w,
        -Math.min(2/3, Math.max(0, (Math.floor(region / 4) - .5) / 6)) * h);
    }
    const scale = index ? factor : 1;
    ctx.drawImage(image.canvas, (1 - scale) * w / 2, 0, w * scale, h);
    if (region == null) regions.forEach(i => guide(ctx, i % 4 * w / 4, Math.floor(i / 4) * h / 6, w / 4, h / 6));
    ctx.restore();
  }
}

const number = n => Number(n.toFixed(2));
function Review({ source, result, pair, initial, onApply, onClose, projectId, palette, sourceSides }) {
  const [saved] = useState(() => projectId && readAccuracy(projectId, source.url));
  const [original] = useState(() => projectId && !palette && savedCrop(projectId, source.url));
  const [locks, setLocks] = useState(saved?.locks || []);
  const [useEdges, setUseEdges] = useState(Boolean(original && saved?.reference));
  const [reference, setReference] = useState(null);
  const [edits, setEdits] = useState([null, null]);
  const [side, setSide] = useState("Both");
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState("");
  const [percent, setPercent] = useState(initial);
  const [units, setUnits] = useState("in");
  const [fields, setFields] = useState(["", "", ""]);
  const [template, setTemplate] = useState(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState(pair ? "seams" : "fit");
  const [region, setRegion] = useState(null);
  const [band, setBand] = useState(null);
  const [reverse, setReverse] = useState(false);
  const [offset, setOffset] = useState(0);
  const canvas = useRef(null);
  const ticket = useRef(0);
  const factor = result ? garmentWidthFactor(source.ratio, result.ratio) : 1 + percent / 50;
  const editing = mode === "edit";
  const current = Math.round((factor - 1) * 10) * 5;
  const targeted = i => side === "Both" || side === (i ? "Right" : "Left");
  const sizes = result && sideSizes(result.width, factor, edits);
  const hasMargins = editing ? edits.some(Boolean) : !result && percent > 0;
  useEffect(() => {
    if (!useEdges || !hasMargins || !original || reference) return;
    let active = true;
    decodeArtwork(original.source).then(full => {
      if (active) setReference({ full, rect: original.rect });
    }).catch(() => {
      if (active) {
        setIssue("Full image unavailable. The preview uses the crop.");
        setUseEdges(false);
      }
    });
    return () => { active = false; };
  }, [original, reference, useEdges, hasMargins]);
  const edges = useEdges ? reference : null;
  const preview = useMemo(() => {
    if (editing) return renderSides(result.image, factor, edits, locks, edges, true);
    if (!result && percent) return renderSides(source.image, 1, [percent, percent], locks, edges, true);
    return { canvas: result?.canvas || source.canvas };
  }, [source, result, editing, factor, edits, locks, edges, percent]);
  const sample = preview.canvas;
  const pending = useEdges && hasMargins && !reference;
  const available = original && [original.rect.x, 1 - original.rect.x - original.rect.width].map(space =>
    SIDE_EXTENSIONS.findLast(n => n <= space / original.rect.width * 100 + .0001) ?? 0);
  const requested = editing ? edits : [percent, percent];
  const short = available && requested.some((n, i) => n > available[i]);

  function apply() {
    if (onApply && projectId && (saved || locks.length || useEdges)) {
      try { writeAccuracy(projectId, source.url, locks, useEdges); }
      catch { setIssue("Enable tab storage to save the selected areas."); return; }
    }
    onApply?.(percent);
    onClose();
  }

  async function download() {
    setSaving(true);
    setIssue("");
    try {
      await downloadSides(result.image, factor, edits, locks, edges);
    } catch {
      setIssue("PNG unavailable. Try a smaller size or reopen the artwork.");
    } finally { setSaving(false); }
  }
  const analysis = useMemo(() => pair ? null : analyze(source.canvas, result?.canvas, factor), [source, result, factor, pair]);
  const [center, panel, bleed] = fields.map(Number);
  const fit = panelFit(center, panel, bleed, factor, source.ratio, template?.ratio);
  const outside = fit && (panel / center > 4 || bleed / center > 2);
  const inspectEdges = mode === "fit" && factor > 1 && band != null;
  useLayoutEffect(() => {
    if (!canvas.current) return;
    const ctx = canvas.current.getContext("2d");
    if (editing) {
      ctx.canvas.width = sample.width;
      ctx.canvas.height = sample.height;
      ctx.drawImage(sample, 0, 0);
    } else if (pair) drawPair(ctx, source, result, reverse, offset);
    else if (inspectEdges) drawEdges(ctx, sample, factor, band);
    else if (mode === "fit") drawFit(ctx, sample, factor, source.ratio, outside ? null : fit, center, panel, template);
    else drawChanges(ctx, source, result, factor, region, analysis.regions);
  });
  async function chooseTemplate(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = "";
    const current = ++ticket.current;
    try {
      const next = await readPanel(file);
      if (ticket.current === current) { setTemplate(next); setError(""); }
    } catch {
      if (ticket.current === current) setError("Choose a transparent PNG or SVG silhouette up to 10 MB.");
    }
  }
  const title = editing ? sizes.total + " × " + result.height + " px · Center preserved"
    : mode === "lock" ? "Drag on the crop to lock details"
    : mode === "seams" ? reverse ? "Back right · Front left" : "Front right · Back left"
    : mode === "changes" ? "Original · Extracted center" : inspectEdges ? "Left edge · Right edge"
    : result ? "Saved output" : "Crop simulation";
  const sourceOptions = hasMargins && original && <>
    <label className={styles.toggle}><input type="checkbox" checked={useEdges} disabled={saving}
      onChange={e => { setUseEdges(e.target.checked); setIssue(""); }} />Use source edges</label>
    <p>Outside crop · Left {available[0]}% · Right {available[1]}%<br />Check for sleeves and background.</p>
    {useEdges && <p role="status">{pending ? "Checking source…" : ["Left", "Right"].map((label, i) =>
      label + " · " + (editing && !edits[i] ? edits[i] === 0 ? "Off" : "Saved" : preview.used[i] ? "Source" : "Estimated")).join("  /  ")}</p>}
    {useEdges && short && <button disabled={saving} onClick={() => {
      if (editing) setEdits(edits.map((value, i) => value == null ? null : Math.min(available[i], value)));
      else setPercent(Math.min(...available));
    }}>Limit to available print</button>}
  </>;
  return <div className={styles.layout}>
    <section className={styles.stage}>
      {mode === "lock" ? <LockCanvas source={source.canvas} locks={locks} onChange={setLocks} />
        : <canvas ref={canvas} role="img" aria-label={title} />}
      {mode === "fit" && factor > 1 ? <div className={styles.options} role="group" aria-label="Inspect extended edges">
        {["Full panel", "Top", "Middle", "Bottom"].map((label, i) => {
          const section = i ? i - 1 : null;
          return <button key={label} aria-pressed={band === section} onClick={() => setBand(section)}>{label}</button>;
        })}
      </div> : <span>{title}</span>}
    </section>
    <div className={styles.controls}>
      {pair ? <>
        <h3>Side seams</h3>
        <div className={styles.options}>
          <button aria-pressed={!reverse} onClick={() => setReverse(false)}>Right to left</button>
          <button aria-pressed={reverse} onClick={() => setReverse(true)}>Left to right</button>
        </div>
        <label>Back offset · {offset}% of height
          <input type="range" min="-15" max="15" step=".5" value={offset} onChange={e => setOffset(+e.target.value)} />
        </label>
        <p>Both panels use the same height. Match the stripes across the center line. Each guide marks 10% of panel height.</p>
        <button onClick={() => setOffset(0)}>Reset offset</button>
        <p>Preview only. Print files stay unchanged.</p>
      </> : <>
        <div className={styles.options}>
          <button aria-pressed={mode === "fit"} onClick={() => setMode("fit")}>Pattern fit</button>
          {result ? <>
            <button aria-pressed={mode === "changes"} onClick={() => setMode("changes")}>Review changes</button>
            <button aria-pressed={editing} onClick={() => setMode("edit")}>Edit sides</button>
          </> : <button aria-pressed={mode === "lock"} onClick={() => setMode("lock")}>Lock details{locks.length ? " · " + locks.length : ""}</button>}
        </div>
        {mode === "lock" ? <LockControls locks={locks} onChange={setLocks} />
          : editing ? <>
            <h3>Adjust sides</h3>
            <div className={styles.options}>
              {["Left", "Both", "Right"].map(label => <button key={label} aria-pressed={side === label}
                onClick={() => setSide(label)}>{label}</button>)}
            </div>
            <div className={styles.options}>{SIDE_EXTENSIONS.map(n => <button key={n} disabled={saving}
              aria-pressed={edits.every((v, i) => !targeted(i) || (v ?? current) === n)}
              onClick={() => {
                setIssue("");
                setEdits(edits.map((v, i) => targeted(i) ? n : v));
              }}>{n ? n + "%" : "Off"}</button>)}</div>
            <div className={styles.summary} aria-live="polite">
              <strong>Left +{edits[0] ?? current}% · Right +{edits[1] ?? current}%</strong>
              <p>{sizes.left} px + {sizes.center} px + {sizes.right} px</p>
              <p>Download a separate PNG. Your saved Flat, HD and SVG stay unchanged.</p>
            </div>
            {sourceOptions}
            <button disabled={saving} onClick={() => { setEdits([0, 0]); setIssue(""); }}>Restore center only</button>
            <button disabled={saving} onClick={() => { setEdits([null, null]); setIssue(""); }}>Reset to saved artwork</button>
          </> : mode === "fit" ? <>
          {!result && <>
            <h3>Extend each side</h3>
            <div className={styles.options}>{SIDE_EXTENSIONS.map(n => <button key={n}
              aria-pressed={percent === n} onClick={() => { setPercent(n); if (!n) setBand(null); }}>{n ? n + "%" : "Off"}</button>)}</div>
            {sourceOptions}
            {!original && percent > 0 && <p data-warning>Estimated edges only. Crop from the full image to use surrounding print.</p>}
            <p>Preview uses your crop. The extracted edges can differ.</p>
          </>}
          {result && factor > 1 && sourceSides && <p role="status">
            Flat Extract · {sourceSides.every(Boolean) ? "Both edges from source"
              : sourceSides.some(Boolean) ? (sourceSides[0] ? "Right edge estimated" : "Left edge estimated") : "Both edges estimated"}
          </p>}
          {factor > 1 && analysis.busy.some(Boolean) && !sourceSides?.every(Boolean) && <p data-warning>
            Fine detail near {analysis.busy.every(Boolean) ? "both edges" : analysis.busy[0] ? "the left edge" : "the right edge"}. Check for repeated artwork.
          </p>}
          <div className={styles.fields}>
            {["Crop width", "Panel width", "Bleed per edge"].map((label, i) => <label key={label}>{label}
              <input type="number" min="0" step="any" placeholder={i === 2 ? "0" : units}
                value={fields[i]} onChange={e => setFields(fields.map((v,j) => j === i ? e.target.value : v))} />
            </label>)}
            <label>Units<select value={units} onChange={e => {
              setUnits(e.target.value);
              setFields(fields.map(v => v === "" ? "" : String(+(v * (units === "in" ? 2.54 : 1 / 2.54)).toPrecision(10))));
            }}><option>in</option><option>cm</option></select></label>
          </div>
          <section className={styles.summary} aria-live="polite">
            {!fit ? <p>Enter the original print width and the panel width without bleed.</p> : <>
              <strong>{number(center * factor)} {units} wide · {Math.round((factor - 1) * 50)}% per side</strong>
              <p data-warning={fit.short > 1e-8}>{fit.short > 1e-8 ? "Short by " + Math.ceil(fit.short * 100) / 100 + " " + units + " on each side." : "Width covered including bleed."}</p>
              {fit.vertical > 1e-8 && <p data-warning>Short by {Math.ceil(fit.vertical * 100) / 100} {units} at top and bottom. Crop taller.</p>}
              {fit.preset == null ? <p data-warning>Over 20% per side. Use a wider source.</p>
                : !result && fit.preset !== percent && <button onClick={() => setPercent(fit.preset)}>
                  {fit.preset ? "Use " + fit.preset + "% per side" : "Turn extension off"}</button>}
              {outside && <p data-warning>Panel is outside the preview scale. Check units.</p>}
            </>}
          </section>
          <label className={styles.upload}>{template ? "Replace panel silhouette" : "Load panel silhouette"}
            <input type="file" accept=".svg,.png" onChange={e => { setBand(null); chooseTemplate(e); }} />
          </label>
          {template ? <button onClick={() => { ticket.current++; setTemplate(null); setError(""); }}>Remove silhouette</button>
            : <p>Transparent PNG or SVG · Centered locally on your artwork.</p>}
          {error && <p role="alert" data-warning>{error}</p>}
          {!result && <p><strong>{analysis.precision ? "Consider Precision SVG" : "Start with Standard SVG"}</strong>
            {analysis.precision ? " · Dense edges in this crop." : " · Mostly broad shapes."} Your SVG choice stays unchanged.</p>}
        </> : <>
          <h3>Inspect the center</h3>
          <p>Review the strongest color and edge changes. Folds, lighting and intentional removals can also appear here.</p>
          {analysis.regions.map(i => <button key={i} aria-pressed={region === i} onClick={() => setRegion(i)}>
            Zoom 3× · {["Upper", "Middle", "Lower"][Math.floor(i / 8)]} {["left", "center left", "center right", "right"][i % 4]} · Row {1 + Math.floor(i / 4)}</button>)}
          {!analysis.regions.length && <p>No large differences detected at preview size. Check small lettering manually.</p>}
          <button onClick={() => setRegion(null)}>Show full artwork</button>
        </>}
        {editing && hasMargins && !pending && edits.some((n, i) => n && !preview.used[i]) &&
          <p data-warning>Estimated edges. Check lettering, faces and repeating details before download.</p>}
        {issue && <p role="alert" data-warning>{issue}</p>}
      </>}
      {editing && <button className={styles.primary} disabled={saving || pending || edits.every(v => v == null)}
        onClick={download}>{saving ? "Preparing PNG…" : "Download edited PNG"}</button>}
      <button className={editing ? undefined : styles.primary} disabled={pending || saving} onClick={apply}>
        {onApply ? percent ? "Set " + percent + "% per side" : locks.length ? "Apply detail locks" : "Keep extension off" : "Done"}
      </button>
    </div>
  </div>;
}

export default function GarmentReview({ sourceUrl, resultUrl, projectId, palette, sourceSides, pair, initial = 0, onApply, onClose }) {
  const dialog = useRef(null);
  const [images, setImages] = useState(null);
  const [error, setError] = useState(false);
  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([load(sourceUrl), resultUrl ? load(resultUrl) : null])
      .then(values => { if (active) setImages(values); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [sourceUrl, resultUrl]);
  const heading = pair ? "Check side seams" : "Pattern fit";
  return <dialog ref={dialog} aria-label={heading} className={styles.dialog}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); onClose(); }}>
    <header><ColumnsIcon size={18} /><h2>{heading}</h2>
      <button aria-label="Close review" onClick={onClose}><XIcon size={16} /></button></header>
    {error ? <p role="alert">Preview unavailable. Close and reopen to try again.</p>
      : !images ? <p role="status">Loading artwork…</p>
      : <Review sourceSides={sourceSides} projectId={projectId} palette={palette} source={images[0]} result={images[1]} pair={pair} initial={initial} onApply={onApply} onClose={onClose} />}
  </dialog>;
}
