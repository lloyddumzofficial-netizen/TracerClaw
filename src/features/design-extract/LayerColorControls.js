import { DEFAULT_LAYER_COLOR, normalizeLayerColor } from "@/lib/designLayerColor";
import styles from "./designExtract.module.css";

const controls = [
  { key: "hue", label: "Hue", min: -180, max: 180, unit: "°" },
  { key: "saturation", label: "Saturation", min: 0, max: 200, unit: "%" },
  { key: "brightness", label: "Brightness", min: 0, max: 200, unit: "%" },
];

const swatches = [
  ["Red", 0], ["Vermilion", 15], ["Orange", 30], ["Amber", 45],
  ["Yellow", 60], ["Chartreuse", 75], ["Lime", 90], ["Leaf green", 105],
  ["Green", 120], ["Spring green", 135], ["Mint", 150], ["Turquoise", 165],
  ["Cyan", 180], ["Ice blue", -165], ["Sky", -150], ["Azure", -135],
  ["Blue", -120], ["Indigo", -105], ["Violet", -90], ["Purple", -75],
  ["Magenta", -60], ["Fuchsia", -45], ["Pink", -30], ["Rose", -15],
];

export default function LayerColorControls({ layer, disabled, onChange }) {
  const color = layer.colorAdjustments ?? DEFAULT_LAYER_COLOR;
  const adjust = patch => onChange(normalizeLayerColor({ ...color, ...patch }));

  function moveColorPoint(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const toPercent = ratio => Math.round(Math.min(1, Math.max(0, ratio)) * 200);
    const saturation = toPercent((event.clientX - bounds.left) / bounds.width);
    const brightness = toPercent((bounds.bottom - event.clientY) / bounds.height);
    if (saturation !== color.saturation || brightness !== color.brightness) adjust({ saturation, brightness });
  }

  return <section className={styles.layerColorEditor} aria-label="Layer color adjustments">
      <div
        className={styles.layerColorField}
        aria-hidden="true"
        data-disabled={disabled}
        style={{ "--picker-hue": color.hue }}
        onPointerDown={event => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          moveColorPoint(event);
        }}
        onPointerMove={event => {
          if (!disabled && event.currentTarget.hasPointerCapture(event.pointerId)) moveColorPoint(event);
        }}
      >
        <span style={{ left: `${color.saturation / 2}%`, top: `${100 - color.brightness / 2}%` }} />
      </div>
      {controls.map(({ key, label, min, max, unit }) => (
        <label key={key}>
          <span>{label}<output>{color[key]}{unit}</output></span>
          <input className={key === "hue" ? styles.layerHueRange : undefined} type="range" min={min} max={max} value={color[key]} aria-label={label}
            disabled={disabled} onChange={event => adjust({ [key]: Number(event.target.value) })} />
        </label>
      ))}
      <div className={styles.layerColorPalette}>
        <header className={styles.layerColorPaletteHeading}>
          <span>Hue presets</span>
          <button type="button" className="ui-cancel" disabled={disabled || !layer.colorAdjustments} onClick={() => onChange(null)}>Reset</button>
        </header>
        <div role="group" aria-label="Hue presets">
          {swatches.map(([name, hue]) => (
            <button key={name} type="button" aria-label={name} title={`${name} hue preset`}
              aria-pressed={color.hue === hue || (hue === 180 && color.hue === -180)}
              style={{ "--swatch": `hsl(${hue} 80% 52%)` }} disabled={disabled}
              onClick={() => { if (color.hue !== hue) adjust({ hue }); }} />
          ))}
        </div>
      </div>
  </section>;
}
