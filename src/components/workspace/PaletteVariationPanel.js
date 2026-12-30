import { useLayoutEffect, useRef } from "react";
import { ArrowRightIcon, CheckIcon, PlusIcon, XIcon } from "@/components/icons";
import { expandHex } from "./PalettePreviewModal.utils";
import { PRESETS } from "./paletteVariations";
import styles from "./PalettePreviewModal.module.css";

const ROLES = ["Primary", "Secondary", "Accent"];

export default function PaletteVariations({ draft, result, onChange }) {
  const { custom, preset, team, entire } = draft;
  const { eligible, count } = result;
  const editor = useRef(null);
  const focusNew = useRef(false);
  useLayoutEffect(() => {
    if (!custom) return;
    if (focusNew.current) {
      editor.current.querySelectorAll('input[type="text"]')[team.length - 1]?.focus({ preventScroll: true });
      focusNew.current = false;
    }
    editor.current.scrollIntoView({ block: "nearest" });
  }, [team.length, custom]);
  const available = eligible.find(item => !team.some(row => row.color === item.color));
  const editable = draft.palette.filter(item => item.editable.length);
  const update = (index, patch) => onChange({ team: team.map((row, i) => i === index ? { ...row, ...patch } : row) });

  return (
    <section ref={editor} className={styles.editor} aria-label="Color variations">
      <div className={styles.row}>
        <h3>Variations</h3>
        <span role="status">{count} {count === 1 ? "color" : "colors"} will change</span>
      </div>
      <div className={styles.tabs}>
        <button aria-pressed={!entire} onClick={() => onChange({ entire: false })}>Selected colors</button>
        <button aria-pressed={entire} onClick={() => onChange({ entire: true })}>Entire artwork</button>
      </div>
      {!editable.length ? <p>All colors are locked. Unlock a color in Recolor to get started.</p>
        : !eligible.length ? <p>Pick one or more unlocked swatches above.</p>
        : <>
          <div className={styles.sources}>
            <button aria-pressed={!custom} onClick={() => onChange({ custom: false })}>Presets</button>
            <button aria-pressed={custom} onClick={() => onChange({ custom: true })}>Team colors</button>
          </div>
          {!custom ? <div className={styles.presets}>
            {PRESETS.map(({ name, colors }, i) => (
              <button key={name} aria-pressed={preset === i} onClick={() => onChange({ preset: i })}>
                <span aria-hidden="true">{colors.map(color => <i key={color} style={{ background: color }} />)}</span>
                {name}
                {preset === i && <CheckIcon size={15} />}
              </button>
            ))}
          </div> : <>
            {team.map(({ color, input }, i) => {
              const role = ROLES[i];
              const source = eligible.some(item => item.color === color) ? color : "";
              const hex = expandHex(input);
              return (
                <div key={role} className={styles.team}>
                  <div className={styles.row}>
                    <strong>{role}</strong>
                    {i > 0 && <button aria-label={"Remove " + role} onClick={() => onChange({ team: team.filter((_, j) => i !== j) })}><XIcon size={14} /></button>}
                  </div>
                  <div className={styles.pair}>
                    <div className={styles.color}>
                      <i style={{ backgroundColor: source || "transparent" }} />
                      <select aria-label={role + " source"} value={source} onChange={event => update(i, { color: event.target.value })}>
                        <option disabled value="">Choose</option>
                        {eligible.map(item => <option key={item.color} value={item.color}
                          disabled={team.some((other, j) => j !== i && other.color === item.color)}>{item.color.toUpperCase()}</option>)}
                      </select>
                    </div>
                    <ArrowRightIcon size={14} />
                    <div className={styles.color}>
                      <label title="Choose team color" style={{ backgroundColor: hex || source }}>
                        <input type="color" aria-label={role + " picker"} value={hex || source || "#ffffff"}
                          onChange={event => update(i, { input: event.target.value })} />
                      </label>
                      <input type="text" aria-label={role + " HEX"} value={input} placeholder="#HEX" spellCheck={false}
                        aria-invalid={Boolean(input && !hex)} onChange={event => update(i, { input: event.target.value.trim() })} />
                    </div>
                  </div>
                  {!source && <p role="alert">Choose an included source color.</p>}
                  {input && !hex && <p role="alert">Enter 3 or 6 hex digits.</p>}
                </div>
              );
            })}
            {team.length < 3 && (available
              ? <button onClick={() => {
                focusNew.current = true;
                onChange({ team: [...team, { color: available.color, input: "" }] });
              }}><PlusIcon size={14} /> Add color</button>
              : !entire && editable.length > eligible.length && <p>Select another swatch to add a team color.</p>)}
          </>}
        </>}
    </section>
  );
}
