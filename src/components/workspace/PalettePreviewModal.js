"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUUpLeftIcon, ArrowUUpRightIcon, CircleNotchIcon, XIcon } from "@/components/icons";
import PaletteCanvas from "./PaletteCanvas";
import PaletteColorMapPanel from "./PaletteColorMapPanel";
import PaletteRecolorPanel from "./PaletteRecolorPanel";
import PaletteFooter from "./PaletteFooter";
import PaletteVariationPanel from "./PaletteVariationPanel";
import { previewVariation, startVariation } from "./paletteVariations";
import { currentPalette, expandHex, locatePaint, readArtwork, recolor, serializeArtwork, similarShade } from "./PalettePreviewModal.utils";
import styles from "./PalettePreviewModal.module.css";

const ORIGINAL = {};
const HISTORY_LIMIT = 24;

export default function PalettePreviewModal({ show, project, ...actions }) {
  if (!show || !project?.svg_url) return null;
  return <Studio key={project.svg_url} url={project.svg_url} {...actions} />;
}

function Studio({ url, onClose, onCompare, onApplyEditedSvg }) {
  const dialog = useRef(null);
  const [art, setArt] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [original, setOriginal] = useState(false);
  const [history, setHistory] = useState([]);
  const [future, setFuture] = useState([]);
  const [changes, setChanges] = useState(ORIGINAL);
  const [selected, setSelected] = useState(null);
  const [input, setInput] = useState("");
  const [merge, setMerge] = useState(false);
  const [range, setRange] = useState(0);
  const [locks, setLocks] = useState(new Set());
  const [excluded, setExcluded] = useState([]);
  const [locating, setLocating] = useState(null);
  const [variation, setVariation] = useState(null);

  useLayoutEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/proxy?url=" + encodeURIComponent(url), { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load artwork");
        const text = await response.text();
        if (controller.signal.aborted) return;
        const artwork = readArtwork(text);
        setArt(artwork);
        const first = artwork.palette[0]?.color;
        setSelected(first);
        setInput(first || "");
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true);
      }
    }
    load();
    return () => controller.abort();
  }, [url, attempt]);

  const palette = useMemo(() => currentPalette(art?.palette || [], changes, locks), [art, changes, locks]);
  const active = palette.find(item => item.color === selected);
  const shades = useMemo(() => !active?.editable.length ? [] : palette.filter(item =>
    item.editable.length && similarShade(item.color, selected, merge ? 0 : range)
  ), [palette, active, selected, merge, range]);
  const group = useMemo(() => shades.filter(item => !excluded.includes(item.color)), [shades, excluded]);
  const target = expandHex(input);
  const next = useMemo(() => recolor(changes, group, selected, target, merge), [changes, group, selected, target, merge]);
  const pending = next !== changes;
  const dirty = Object.keys(next).length > 0;
  const invalid = Boolean(selected && !target);
  const current = { changes, selected };
  const snapshot = pending ? { changes: next, selected: target } : current;
  const result = useMemo(() => variation && previewVariation(variation), [variation]);
  const display = variation?.palette || palette;
  const spotlight = !original && !confirm && display.find(item => item.color === locating);
  const visible = result?.changes || next;
  const preview = useMemo(() => original ? ORIGINAL : locatePaint(art?.palette, visible, spotlight), [art, original, visible, spotlight]);

  function changeMode(mode) {
    setLocating(null);
    if (mode === "variations") {
      if (!variation) setVariation(startVariation(art, next, locks, group, snapshot.selected));
      return;
    }
    setVariation(null);
    setOriginal(false);
    if ((mode === "merge") !== merge) {
      commit();
      setMerge(mode === "merge");
    }
  }

  function acceptVariation() {
    if (!result?.count || result.incomplete) return;
    // A manual preview may still be pending. Undo must bring that exact draft
    // back in one step, with the preceding manual change still undoable.
    setHistory([...history, current, ...(pending ? [snapshot] : [])].slice(-HISTORY_LIMIT));
    setFuture([]);
    const origin = result.eligible[0].editable[0];
    restore({ changes: result.changes, selected: result.changes[origin] || origin });
    setVariation(null);
  }

  function toggleLock() {
    if (!active || pending) return;
    const updated = new Set(locks);
    for (const source of active.sources) {
      if (active.lockedUses) updated.delete(source);
      else updated.add(source);
    }
    setLocks(updated);
    setInput(selected);
    setRange(0);
    setExcluded([]);
  }

  function restore(entry) {
    setChanges(entry.changes);
    setSelected(entry.selected);
    setInput(entry.selected);
    setRange(0);
    setExcluded([]);
    setLocating(null);
    setMerge(false);
    setOriginal(false);
  }

  function commit(entry = snapshot) {
    if (entry.changes !== changes) {
      setHistory([...history.slice(1 - HISTORY_LIMIT), current]);
      setFuture([]);
    }
    restore(entry);
  }

  function undo() {
    if (!pending && !history.length) return;
    setFuture([snapshot, ...future]);
    if (!pending) setHistory(history.slice(0, -1));
    restore(pending ? current : history.at(-1));
  }

  function redo() {
    if (pending || !future.length) return;
    setHistory([...history.slice(1 - HISTORY_LIMIT), current]);
    restore(future[0]);
    setFuture(future.slice(1));
  }

  function select(color, fromArt = false) {
    if (original || !color) return;
    setLocating(null);
    if (variation) {
      const item = display.find(item => fromArt
        ? item.editable.some(key => (visible[key] || key) === color)
        : item.color === color);
      if (!item?.editable.length) return;
      const picked = new Set(variation.entire ? result.eligible.map(entry => entry.color) : variation.picked);
      if (picked.has(item.color)) picked.delete(item.color);
      else picked.add(item.color);
      const team = variation.team.map(row => row.color || picked.size !== 1
        ? row : { ...row, color: picked.values().next().value });
      setVariation({ ...variation, entire: false, picked, team });
      return;
    }
    if (merge) {
      if (palette.some(item => item.color === color && !item.lockedUses)) setInput(color);
    } else if (fromArt) {
      if (art.palette.some(item => (next[item.color] || item.color) === color)) {
        commit({ changes: next, selected: color });
      }
    } else {
      const item = palette.find(item => item.color === color);
      if (item) {
        const source = item.editable[0] || item.sources[0];
        commit({ changes: next, selected: next[source] || source });
      }
    }
  }

  function requestClose() {
    if (dirty || result?.count || variation?.team.some(row => row.input)) setConfirm("discard");
    else onClose();
  }

  const keyboard = useEffectEvent(event => {
    if (confirm || variation || event.target.type === "text") return;
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.stopPropagation();
      event.preventDefault();
      if (event.shiftKey || key === "y") redo();
      else undo();
    }
  });

  // A button that disables itself (Reset, Undo) can move focus to the document.
  useEffect(() => {
    document.addEventListener("keydown", keyboard, true);
    return () => document.removeEventListener("keydown", keyboard, true);
  }, []);

  async function apply() {
    if (saving) return;
    if (confirm === "discard") return onClose();
    setSaving(true);
    setSaveError("");
    try {
      await onApplyEditedSvg(serializeArtwork(art.source, next));
    } catch (error) {
      setSaveError(error.message || "Could not save your palette. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className={"palette-premium-overlay " + styles.studio}
      aria-labelledby="studio-title"
      onCancel={event => { event.preventDefault(); if (variation) changeMode(merge ? "merge" : "recolor"); else requestClose(); }}>
      <header className={styles.header}>
        <img src="/new-logo/wordmark-logo.png" alt="DesaynClaw" />
        <h2 id="studio-title">Palette Studio</h2>
        <div className={styles.history}>
          <button title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!!variation || (!pending && !history.length)} onClick={undo}><ArrowUUpLeftIcon size={17} /></button>
          <button title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!!variation || pending || !future.length} onClick={redo}><ArrowUUpRightIcon size={17} /></button>
        </div>
        <button aria-label="Close Palette Studio" onClick={requestClose}><XIcon size={18} /></button>
      </header>
      {art ? (
        <>
          <PaletteCanvas art={art} changes={preview} spotlight={spotlight?.color} onSelect={color => select(color, true)}
            original={original} dirty={dirty || !!variation} onOriginal={setOriginal} onCompare={onCompare} />
          <aside className={styles.sidebar} aria-label="Color editor">
            <fieldset disabled={original}>
              <PaletteColorMapPanel palette={display} selected={variation ? snapshot.selected : selected}
                group={result?.eligible || group} onSelect={select} variation={variation} onMode={changeMode} invalid={invalid}
                onLocate={setLocating} onLock={toggleLock} pending={pending}
                merge={merge && !variation} target={target} onMerge={(from, to) => { setSelected(from); setInput(to); }} />
              {variation ? <PaletteVariationPanel draft={variation} result={result}
                onChange={patch => setVariation({ ...variation, ...patch })} />
                : active && <PaletteRecolorPanel selected={selected} input={input} onInput={setInput}
                shades={shades} onToggle={color => setExcluded(previous => previous.includes(color)
                  ? previous.filter(value => value !== color) : [...previous, color])}
                target={target} group={group} range={range} onRange={setRange} merge={merge}
                onCommit={() => commit()} pending={pending} />}
            </fieldset>
            {variation ? (
              <footer className={styles.footer}>
                <button onClick={() => changeMode(merge ? "merge" : "recolor")}>Cancel</button>
                <button className={styles.primary} disabled={original || !result.count || result.incomplete} onClick={acceptVariation}>Use variation</button>
              </footer>
            ) : <PaletteFooter dirty={dirty} original={original} invalid={invalid}
              onReset={() => commit({ changes: ORIGINAL, selected: art.palette[0].color })}
              onApply={() => setConfirm("apply")} />}
          </aside>
        </>
      ) : (
        <div className={styles.loading} role="status">
          {loadFailed ? <>
            <p>Couldn’t open this SVG.</p>
            <button onClick={() => { setLoadFailed(false); setAttempt(attempt + 1); }}>Try again</button>
          </> : <><CircleNotchIcon size={18} className="animate-spin" /> Loading artwork</>}
        </div>
      )}
      {confirm && <Confirmation discard={confirm === "discard"} saving={saving} error={saveError}
        onCancel={() => { setSaveError(""); setConfirm(null); }} onConfirm={apply} />}
    </dialog>
  );
}

function Confirmation({ discard, saving, error, onCancel, onConfirm }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className={styles.confirm} ref={ref} aria-labelledby="palette-confirm-title"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!saving) onCancel(); }}>
      <h3 id="palette-confirm-title">{discard ? "Discard your changes?" : "Apply edited SVG?"}</h3>
      <p>{discard ? "Your unsaved color edits will be lost." : "This replaces the workspace SVG. Future downloads will use the edited colors."}</p>
      {error && <p role="alert">{error}</p>}
      <div className={styles.row}>
        <button onClick={onCancel} disabled={saving}>{discard ? "Keep editing" : "Cancel"}</button>
        <button className={styles.primary} onClick={onConfirm} disabled={saving}>{saving ? "Applying…" : discard ? "Discard" : "Apply changes"}</button>
      </div>
    </dialog>
  );
}
