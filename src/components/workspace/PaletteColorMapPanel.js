import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, EyeIcon, EyedropperIcon, GitMergeIcon, LockSimpleIcon, PaletteIcon } from "@/components/icons";
import { getReadableTextColor, PALETTE_SORTS, sortPalette } from "./PalettePreviewModal.utils";
import styles from "./PalettePreviewModal.module.css";

export default function PaletteColorMapPanel({ palette, selected, group, merge, target, onMerge, onSelect, onLocate, onLock, pending, variation, onMode, invalid }) {
  const [sort, setSort] = useState("usage");
  const items = useMemo(() => sortPalette(palette, sort), [palette, sort]);
  const linked = new Set(group.map(item => item.color));
  const active = useRef(null);
  const timer = useRef(null);
  const current = palette.find(item => item.color === selected);
  useEffect(() => () => clearTimeout(timer.current), []);
  function locate(color) {
    clearTimeout(timer.current);
    onLocate(null);
    if (color) timer.current = setTimeout(() => onLocate(color), 180);
  }
  useLayoutEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected, sort]);

  function navigate(event) {
    const buttons = [...event.currentTarget.children];
    const index = buttons.indexOf(event.target);
    const columns = getComputedStyle(event.currentTarget).gridTemplateColumns.split(" ").length;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns,
      Home: -index, End: buttons.length - index - 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    buttons[index + step]?.focus();
  }

  if (!items.length) return <p className={styles.empty}>This SVG has no editable solid colors. Embedded images stay unchanged.</p>;

  return (
    <section className={styles.map}>
      <div className={styles.row}>
        <h3>Artwork colors <small>{items.length}</small></h3>
        <select aria-label="Sort colors" value={sort} onChange={event => setSort(event.target.value)}>
          {PALETTE_SORTS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </div>
      <div className={styles.tabs} role="group" aria-label="Color tools">
        <button aria-pressed={!merge && !variation} onClick={() => onMode("recolor")}><EyedropperIcon size={15} /> Recolor</button>
        <button aria-pressed={merge} onClick={() => onMode("merge")} disabled={!merge && (invalid || current?.lockedUses > 0 || items.filter(item => !item.lockedUses).length < 2)}><GitMergeIcon size={15} /> Merge</button>
        <button aria-pressed={!!variation} disabled={invalid} onClick={() => onMode("variations")}><PaletteIcon size={15} /> Variations</button>
      </div>
      {variation ? <div className={styles.row}>
        <span>{variation.entire ? "Click to exclude" : "Pick swatches"} · {group.length} selected</span>
        <span>{palette.filter(item => item.lockedUses).length} locked</span>
      </div> : merge ? <p>Pick a destination or drag one color onto another.</p> :
        <div className={styles.tools}>
          <span>{group.length} selected · {palette.filter(item => item.lockedUses).length} locked</span>
          <button onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); onLocate(selected); }}
            onLostPointerCapture={() => onLocate(null)} onBlur={() => onLocate(null)}
            onKeyDown={event => { if ([" ", "Enter"].includes(event.key)) onLocate(selected); }}
            onKeyUp={() => onLocate(null)} title="Hold to locate the selected color"><EyeIcon size={15} /> Locate</button>
          <button disabled={pending} onClick={onLock} title={pending ? "Set the color before locking" : "Protect this swatch from changes"}>
            <LockSimpleIcon size={14} /> {current?.lockedUses ? "Unlock" : "Lock"}
          </button>
        </div>}
      <div className={styles.grid} role="group" aria-label="Artwork colors" onKeyDown={navigate}>
        {items.map(item => {
          const { color, count } = item;
          const source = color === selected;
          const checked = merge ? color === target : linked.has(color);
          const locked = item.lockedUses > 0;
          const label = color.toUpperCase() + " · " + count.toLocaleString() + (count === 1 ? " use" : " uses") +
            (locked ? item.editable.length ? " · Partly locked" : " · Locked" : "");
          return (
            <button type="button" key={color} title={label} aria-label={label} aria-pressed={checked}
              data-source={source && !variation} ref={source ? active : null} draggable={merge && !locked} tabIndex={source ? 0 : -1}
              onPointerEnter={event => { if (event.pointerType === "mouse" && !event.buttons) locate(color); }}
              onPointerLeave={() => locate(null)} onPointerDown={() => locate(null)}
              onFocus={event => { if (event.target.matches(":focus-visible")) locate(color); }}
              onBlur={() => locate(null)}
              onDragStart={event => event.dataTransfer.setData("text/plain", color)}
              onDragOver={event => { if (merge) event.preventDefault(); }}
              onDrop={event => {
                event.preventDefault();
                const from = event.dataTransfer.getData("text/plain");
                if (merge && !locked && from !== color && items.some(item => item.color === from && !item.lockedUses)) onMerge(from, color);
              }}
              onClick={() => { locate(null); onSelect(color); }} style={{ backgroundColor: color, color: getReadableTextColor(color) }}>
              {locked ? <LockSimpleIcon size={14} /> : checked && !variation?.entire && <CheckIcon size={16} />}
            </button>
          );
        })}
      </div>
    </section>
  );
}
