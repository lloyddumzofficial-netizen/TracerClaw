import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowsLeftRightIcon, ArrowsOutSimpleIcon, EyedropperIcon, MinusIcon, PlusIcon, SquaresFourIcon } from "@/components/icons";
import { clamp, parsePaint } from "./PalettePreviewModal.utils";
import styles from "./PalettePreviewModal.module.css";

const FIT = { zoom: 1, x: 0, y: 0 };

function zoomAt(view, factor, x = 0, y = 0) {
  const zoom = clamp(view.zoom * factor, 0.25, 12);
  const ratio = zoom / view.zoom;
  return { zoom, x: x + (view.x - x) * ratio, y: y + (view.y - y) * ratio };
}

function paintAt(element, event) {
  if (!(element instanceof SVGGraphicsElement) || element instanceof SVGSVGElement) return null;
  const style = getComputedStyle(element);
  if (element instanceof SVGGeometryElement && style.stroke !== "none" && Number(style.strokeOpacity)) {
    const matrix = element.getScreenCTM();
    const point = new DOMPoint(event.clientX, event.clientY);
    if (matrix && element.isPointInStroke(point.matrixTransform(matrix.inverse()))) return parsePaint(style.stroke)?.color;
  }
  return Number(style.fillOpacity) ? parsePaint(style.fill)?.color : null;
}

export default function PaletteCanvas({ art, changes, original, dirty, onOriginal, onCompare, onSelect, spotlight }) {
  const surface = useRef(null);
  const stage = useRef(null);
  const drag = useRef(null);
  const scheduled = useRef(0);
  const [view, setView] = useState(FIT);
  const [checker, setChecker] = useState(false);
  const { dimensions } = art;

  useLayoutEffect(() => {
    // Keep SVG styles separate from the workspace and preserve the original
    // viewport. The same sanitized nodes stay mounted while paints change.
    const host = surface.current;
    const shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
    shadow.replaceChildren(art.preview);
    return () => shadow.replaceChildren();
  }, [art]);

  useLayoutEffect(() => {
    // Paint discrete clicks immediately. Coalesce subsequent picker events
    // in this frame into one final update, including the last drag position.
    if (!scheduled.current) art.apply(changes);
    else cancelAnimationFrame(scheduled.current);
    scheduled.current = requestAnimationFrame(() => {
      scheduled.current = 0;
      art.apply(changes);
    });
  }, [art, changes]);
  useLayoutEffect(() => () => cancelAnimationFrame(scheduled.current), []);

  useEffect(() => {
    const canvas = stage.current;
    function wheel(event) {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      setView(current => zoomAt(current, Math.exp(-event.deltaY * 0.0015),
        event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2));
    }
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => canvas.removeEventListener("wheel", wheel);
  }, []);

  function start(event) {
    if (!event.isPrimary || event.button !== 0) return;
    const hit = event.nativeEvent.composedPath()[0];
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view, hit };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event) {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    const x = event.clientX - gesture.x;
    const y = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(x, y) < 4) return;
    gesture.moved = true;
    setView({ zoom: gesture.view.zoom, x: gesture.view.x + x, y: gesture.view.y + y });
  }
  function end(event) {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    drag.current = null;
    if (!gesture.moved && !original) onSelect(paintAt(gesture.hit, event));
  }

  return (
    <section className={styles.canvas} aria-label="SVG preview">
      <div className={styles.toolbar}>
        <button aria-label="Show transparency grid" title="Show transparency grid" aria-pressed={checker}
          onClick={() => setChecker(!checker)}><SquaresFourIcon size={17} /></button>
        {dimensions && <span>{Math.round(dimensions.width)} × {Math.round(dimensions.height)} px</span>}
        {dirty ? <div className={styles.tabs}>
          <button aria-pressed={original} onClick={() => onOriginal(true)}>Original</button>
          <button aria-pressed={!original} onClick={() => onOriginal(false)}>Edited</button>
        </div> : <button onClick={onCompare}><ArrowsLeftRightIcon size={15} /> Compare</button>}
      </div>
      <div className={styles.stage} ref={stage}
        onPointerDown={start} onPointerMove={move} onPointerUp={end}
        onLostPointerCapture={() => { drag.current = null; }}>
        <div ref={surface} className={styles.art} data-checker={checker}
          style={{ "--ratio": dimensions ? dimensions.width / dimensions.height : 1,
            transform: "translate3d(" + view.x + "px," + view.y + "px,0) scale(" + view.zoom + ")" }} />
      </div>
      <div className={styles.toolbar}>
        <span><EyedropperIcon size={15} /> {original ? "Viewing original" : spotlight ? "Locating " + spotlight.toUpperCase() : "Pick a color on the artwork"}</span>
        <div className={styles.zoom}>
          <button aria-label="Zoom out" onClick={() => setView(zoomAt(view, 1 / 1.25))}><MinusIcon size={15} /></button>
          <output>{Math.round(view.zoom * 100)}%</output>
          <button aria-label="Zoom in" onClick={() => setView(zoomAt(view, 1.25))}><PlusIcon size={15} /></button>
          <button onClick={() => setView(FIT)}><ArrowsOutSimpleIcon size={15} /> Fit</button>
        </div>
      </div>
    </section>
  );
}
