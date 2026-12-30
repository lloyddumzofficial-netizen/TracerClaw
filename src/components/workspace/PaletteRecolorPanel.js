import { ArrowRightIcon, CheckIcon, LockSimpleIcon } from "@/components/icons";
import { getReadableTextColor, QUICK_COLORS } from "./PalettePreviewModal.utils";
import styles from "./PalettePreviewModal.module.css";

export default function PaletteRecolorPanel({ selected, input, onInput, group, range, onRange, target, merge, pending, onCommit, shades, onToggle }) {
  const count = group.reduce((total, item) => total + item.count - item.lockedUses, 0);
  if (!group.length) return (
    <section className={styles.editor}>
      <h3><LockSimpleIcon size={14} /> {selected.toUpperCase()} is locked</h3>
      <p>Choose another color or unlock this swatch to edit it.</p>
    </section>
  );
  return (
    <section className={styles.editor}>
      <div className={styles.row}>
        <h3>{merge ? "Merge into" : "Replace color"}</h3>
        <span>{count.toLocaleString()} {count === 1 ? "use" : "uses"}</span>
      </div>
      <div className={styles.pair}>
        <div className={styles.color}><i style={{ backgroundColor: selected }} />{selected.toUpperCase()}</div>
        <ArrowRightIcon size={16} />
        {merge ? <div className={styles.color}><i style={{ backgroundColor: target }} />{pending ? target.toUpperCase() : "Choose"}</div> : (
          <div className={styles.color}>
            <label title="Open color picker" style={{ backgroundColor: target || selected }}>
              <input type="color" aria-label="New color" value={target || selected} onChange={event => onInput(event.target.value)} />
            </label>
            <input type="text" spellCheck={false} aria-label="New hex color" aria-invalid={!target}
              value={input} onChange={event => onInput(event.target.value.trim())}
              onKeyDown={event => {
                if (event.key === "Enter" && pending) onCommit();
                if (event.key === "Escape") { event.preventDefault(); onInput(selected); }
              }} />
          </div>
        )}
      </div>
      {!merge && <>
        {!target && <p role="alert">Enter 3 or 6 hex digits.</p>}
        <div className={styles.quick} role="group" aria-label="Quick colors">
          {QUICK_COLORS.map(color => <button key={color} title={color.toUpperCase()}
            aria-label={"Use " + color.toUpperCase()} onClick={() => onInput(color)} style={{ backgroundColor: color }} />)}
        </div>
        <label className={styles.row} htmlFor="shade-range">Similar shades <span>{range ? group.length + " selected" : "Exact only"}</span></label>
        <input id="shade-range" type="range" min="0" max="90" step="1" value={range}
          onChange={event => onRange(Number(event.target.value))} />
        {shades.length > 1 ? <div className={styles.shades} role="group" aria-label="Included shades">
          {shades.map(item => <button key={item.color} disabled={item.color === selected}
            aria-label={"Include " + item.color.toUpperCase()} aria-pressed={group.includes(item)}
            style={{ backgroundColor: item.color, color: getReadableTextColor(item.color) }}
            onClick={() => onToggle(item.color)}>{group.includes(item) && <CheckIcon size={14} />}</button>)}
        </div> : <p>Expand to include nearby shades of this color.</p>}
        {group.some(item => item.lockedUses) && <p>Only unlocked parts will change.</p>}
      </>}
      <button className={styles.set} onClick={onCommit} disabled={!pending}>{merge ? "Merge colors" : "Set color"}</button>
    </section>
  );
}
