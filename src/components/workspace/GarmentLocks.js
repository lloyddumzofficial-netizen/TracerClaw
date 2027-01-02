import { useLayoutEffect, useRef, useState } from "react";
import styles from "./GarmentReview.module.css";

function position(event) {
  const canvas = event.currentTarget;
  const bounds = canvas.getBoundingClientRect();
  const scale = Math.min(bounds.width / canvas.width, bounds.height / canvas.height);
  const clamp = n => Math.min(1, Math.max(0, n));
  return {
    x: clamp(.5 + (event.clientX - bounds.left - bounds.width / 2) / (canvas.width * scale)),
    y: clamp(.5 + (event.clientY - bounds.top - bounds.height / 2) / (canvas.height * scale)),
  };
}

export function LockCanvas({ source, locks, onChange }) {
  const canvas = useRef(null);
  const origin = useRef(null);
  const [draft, setDraft] = useState(null);
  useLayoutEffect(() => {
    const ctx = canvas.current.getContext("2d");
    ctx.drawImage(source, 0, 0);
    const unit = Math.max(1, Math.max(source.width, source.height) / 550);
    for (const box of draft ? [...locks, draft] : locks) {
      const rect = [box.x * source.width, box.y * source.height, box.width * source.width, box.height * source.height];
      ctx.strokeStyle = "#111315";
      ctx.lineWidth = 3 * unit;
      ctx.strokeRect(...rect);
      ctx.strokeStyle = "#F4F4F1";
      ctx.lineWidth = 1.5 * unit;
      ctx.strokeRect(...rect);
    }
  }, [draft, locks, source]);

  function draw(event, done) {
    if (!origin.current || event.pointerId !== origin.current.id) return;
    const start = origin.current;
    const { x, y } = position(event);
    const box = { x: Math.min(start.x, x), y: Math.min(start.y, y),
      width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
    if (!done) return setDraft(box);
    origin.current = null;
    setDraft(null);
    if (box.width >= .005 && box.height >= .005) onChange([...locks, box]);
  }
  return <canvas ref={canvas} width={source.width} height={source.height} className={styles.lockCanvas}
    role="img" aria-label="Select details to preserve" onPointerDown={event => {
      if (locks.length >= 5 || !event.isPrimary || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      origin.current = { ...position(event), id: event.pointerId };
    }} onPointerMove={event => draw(event, false)} onPointerUp={event => draw(event, true)}
    onPointerCancel={() => { origin.current = null; setDraft(null); }} />;
}

export function LockControls({ locks, onChange }) {
  const box = locks.at(-1);
  return <>
    <h3>Design Accuracy Lock</h3>
    <p>Draw around a flat logo, stripe or small detail to keep its original pixels in Flat Extract.</p>
    <div className={styles.summary}>
      <strong aria-live="polite">{locks.length} of 5 areas locked</strong>
      <p>Include only clean print. Folds, shadows and fabric inside a box will stay too.</p>
    </div>
    <button disabled={locks.length >= 5} onClick={() => onChange([...locks, { x: .4, y: .4, width: .2, height: .2 }])}>Add area</button>
    {box && <>
      <p>Adjust last area · % of crop</p>
      <div className={styles.fields}>
        {Object.entries({ x: "Left", y: "Top", width: "Width", height: "Height" }).map(([key, label]) => {
          const other = { x: "width", width: "x", y: "height", height: "y" }[key];
          const min = key === "x" || key === "y" ? 0 : .005;
          return <label key={key}>{label}<input type="number" min={min * 100} step=".1" max={(1 - box[other]) * 100}
            value={+(box[key] * 100).toFixed(2)} onChange={e => {
              const value = Math.max(min, Math.min(1 - box[other], Number(e.target.value) / 100));
              onChange([...locks.slice(0, -1), { ...box, [key]: value }]);
            }} /></label>;
        })}
      </div>
      <button onClick={() => onChange(locks.slice(0, -1))}>Undo last area</button>
      <button onClick={() => onChange([])}>Clear all areas</button>
    </>}
    <p>Applies to this crop in this tab. HD and SVG can still change fine details.</p>
  </>;
}
