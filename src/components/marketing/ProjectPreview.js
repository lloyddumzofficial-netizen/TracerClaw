"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  ArrowRightIcon, ArrowsOutSimpleIcon, BezierCurveIcon, CaretLeftIcon, CaretRightIcon,
  CheckIcon, ClockIcon, FileImageIcon, ImageBrokenIcon, ImageIcon, StackIcon, XIcon,
} from "@/components/icons";
import { fetchDesignProject } from "@/features/design-extract/projectClient";
import { isGarmentProject } from "@/lib/artworkEdits";
import { integrationFetch } from "@/lib/integrations/clientApi";
import dashboard from "./ProjectDashboard.module.css";
import styles from "./ProjectPreview.module.css";

function artworkFiles(project, prefix = "") {
  const result = project.trace_type === "bg_remover" ? "Cutout"
    : project.trace_type === "logo" ? "Logo"
    : project.trace_type === "upscale" ? "Upscaled"
    : project.trace_type === "pattern" ? "Pattern" : "Extract";
  const files = [
    ["Original", project.original_image_url, ImageIcon, "Source image"],
    [result, project.generated_image_url, FileImageIcon, "Generated image"],
    ["HD", project.upscaled_image_url, ArrowsOutSimpleIcon, "Upscaled image"],
    ["SVG", project.svg_url, BezierCurveIcon, "Vector artwork"],
  ];
  return files.filter(([, url]) => typeof url === "string" && /^https?:\/\//i.test(url))
    .map(([label, url, icon, detail]) => ({ label: prefix + label, icon, detail, url: "/api/proxy?url=" + encodeURIComponent(url) }));
}

async function getPreview(project, objectUrls) {
  if (project.pairDraft) {
    const files = ["front", "back"].filter(side => project.crops[side]).map(side => {
      const url = URL.createObjectURL(project.crops[side]);
      objectUrls.push(url);
      return { label: side === "front" ? "Front" : "Back", url, thumbnail: url, detail: "Local crop" };
    });
    return { files, formats: "Local crop draft" };
  }
  if (project.trace_type === "design_extract") {
    const { project: design } = await fetchDesignProject(project.id);
    const layers = design.manifest.layers || [];
    return {
      files: [
        { label: "Original", url: design.source_url, thumbnail: design.source_url, icon: ImageIcon, detail: "Source image" },
        ...layers.map((layer, i) => ({
          label: layer.name || `Layer ${i + 1}`,
          url: layer.previewUrl || layer.url, thumbnail: layer.previewUrl || layer.url,
          width: layer.width, height: layer.height,
          detail: layer.kind === "svg" ? "Vector layer" : "Image layer",
        })),
      ].filter(file => file.url),
      formats: !layers.length ? "Source only" : design.manifest.workspaceMode === "refine" ? "Refined options" : "Layered PSD · ZIP",
    };
  }
  const paired = project.garment_pair_role === "pair";
  let sides = [project];
  if (paired) {
    const pair = await integrationFetch("/api/garment-pair?scope=preview&id=" + encodeURIComponent(project.id), {
      signal: AbortSignal.timeout(20000),
    });
    sides = ["front", "back"].map(role => pair.sides.find(side => side.garment_pair_role === role)).filter(Boolean);
  }
  const files = [];
  const formats = new Set();
  for (const side of sides) {
    const prefix = paired ? (side.garment_pair_role === "front" ? "Front · " : "Back · ") : "";
    const assets = artworkFiles(side, prefix);
    files.push(...assets);
    if (assets.some(file => file.label === prefix + "SVG")) {
      formats.add("SVG");
      if (isGarmentProject(side)) formats.add("PSD");
    }
    if (side.zip_url) formats.add("ZIP");
    if (assets.some(file => file.label !== prefix + "Original" && file.label !== prefix + "SVG")) formats.add("PNG");
  }
  return { files, formats: [...formats].join(" · ") || (files.length ? "Artwork preview" : "") };
}

function FileIcon({ file }) {
  const Icon = file.icon || StackIcon;
  const tile = useRef(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // A layer may be a full-resolution private asset. Only fetch it once the row is on screen.
    if (!file.thumbnail || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(tile.current);
    return () => observer.disconnect();
  }, [file.thumbnail]);

  return (
    <span ref={tile} className={styles.tile} aria-hidden="true">
      {visible && !failed
        ? <Image unoptimized src={file.thumbnail} alt="" fill fetchPriority="low" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : <Icon size={19} solarVariant="duotone" />}
    </span>
  );
}

function PreviewImage({ file }) {
  const [metadata, setMetadata] = useState(null);
  const [failed, setFailed] = useState(false);
  if (!file || failed) return (
    <span className={styles.message} role="status"><ImageBrokenIcon size={24} />Preview unavailable</span>
  );
  return <>
    {!metadata && <span className={styles.message} role="status">Loading artwork…</span>}
    <Image src={file.url} alt={file.label} fill unoptimized loading="eager" referrerPolicy="no-referrer"
      style={{ objectFit: "contain", opacity: metadata ? 1 : 0 }}
      onLoad={({ currentTarget }) => setMetadata([file.width || currentTarget.naturalWidth, file.height || currentTarget.naturalHeight])}
      onError={() => setFailed(true)} />
    {metadata && <span className={styles.size}>{metadata.join(" × ")} px</span>}
  </>;
}

export default function ProjectPreview({ project, tool, expiry, onClose, onOpen }) {
  const dialog = useRef(null);
  const rail = useRef(null);
  const [data, setData] = useState(null);
  const [index, setIndex] = useState(0);
  const files = data?.files || [];
  const current = files[index];
  const multiple = files.length > 1;
  const ToolIcon = tool?.icon || FileImageIcon;
  const name = project.name || "Untitled Design";

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    let live = true;
    const urls = [];
    getPreview(project, urls).then(result => {
      if (live) {
        setData(result);
        setIndex(i => i < result.files.length ? i : 0);
      }
    }).catch(() => {
      if (live) setData({ files: [] });
    });
    return () => {
      live = false;
      modal.close();
      urls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [project]);

  function selectFile(i, focus = false) {
    const button = rail.current?.children[i];
    if (!button) return;
    setIndex(i);
    if (focus) button.focus({ preventScroll: true });
    button.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function handleKeys(event) {
    if (!multiple || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const fromRail = rail.current.contains(event.target);
    const keys = { ArrowLeft: index - 1, ArrowRight: index + 1 };
    if (fromRail) Object.assign(keys, { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: files.length - 1 });
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    selectFile(Math.max(0, Math.min(files.length - 1, keys[event.key])), fromRail);
  }

  return (
    <dialog ref={dialog} className={dashboard.dialog + " " + styles.preview} aria-label="Project preview"
      data-home-native-scroll onCancel={onClose} onKeyDown={handleKeys}>
      <header className={styles.header}>
        <span className={styles.tool}><ToolIcon size={21} solarVariant="duotone" aria-hidden="true" /></span>
        <div><h2 title={name}>{name}</h2><span>{tool?.label || "Project preview"}</span></div>
        <button className={dashboard.close} aria-label="Close preview" onClick={onClose}><XIcon size={18} /></button>
      </header>
      <div className={styles.body} data-files={!multiple ? "single" : files.length <= 4 ? "few" : "many"}>
        <div className={styles.artwork}>
          {data ? <PreviewImage key={current?.url} file={current} /> : <span role="status">Loading preview…</span>}
        </div>
        {multiple && (
          <div className={styles.browser}>
            <div className={styles.controls}>
              <strong>{project.trace_type === "design_extract" && project.workspaceMode !== "refine" ? "Layers" : "Preview"}</strong>
              <span aria-live="polite" aria-atomic="true">
                <span className={styles.srOnly}>{current.label}, </span>{index + 1} / {files.length}
              </span>
              <button type="button" aria-label="Previous file" title="Previous file (←)" disabled={!index}
                onClick={() => selectFile(index - 1)}><CaretLeftIcon size={16} /></button>
              <button type="button" aria-label="Next file" title="Next file (→)" disabled={index === files.length - 1}
                onClick={() => selectFile(index + 1)}><CaretRightIcon size={16} /></button>
            </div>
            <div ref={rail} className={styles.files} role="group" aria-label="Preview files" data-home-native-scroll>
              {files.map((file, i) => (
                <button key={i + file.url} type="button" aria-pressed={i === index} tabIndex={i === index ? 0 : -1}
                  aria-label={file.label} title={file.label} onClick={() => selectFile(i)}>
                  <FileIcon file={file} />
                  <span className={styles.fileText}>
                    <strong>{file.label}</strong>
                    <small>{file.width && file.height ? `${file.width} × ${file.height}` : file.detail}</small>
                  </span>
                  {i === index && <CheckIcon size={15} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <footer className={styles.footer}>
        <div>
          {data?.formats && <strong>{data.formats}</strong>}
          {expiry && <span><ClockIcon size={14} aria-hidden="true" /> Expires {expiry}</span>}
        </div>
        <button className={dashboard.primary} onClick={onOpen}>Open workspace <ArrowRightIcon size={16} /></button>
      </footer>
    </dialog>
  );
}
