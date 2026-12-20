"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowsLeftRightIcon, ArrowUpRightIcon, CloudArrowUpIcon, ShieldCheckIcon } from "@/components/icons";
import { formatUploadLimit, resolveImageUploadLimit } from "@/lib/uploadLimits";
import { UPSCALE_RESOLUTIONS } from "@/lib/standaloneUpscale";
import { UPSCALE_TOOL } from "@/components/image-tools/toolPresets";
import styles from "./UpscaleStudio.module.css";

export default function UpscaleEntryScreen({ comparePosition, onChooseFile, onCompareChange }) {
  return (
    <div className={styles.start}>
      <section className={styles.upload} aria-label="Choose artwork to upscale">
        <div>
          <h2>{UPSCALE_TOOL.headline}<br /><span>{UPSCALE_TOOL.subheadline}</span></h2>
          <p>Enlarge logos, photos, or print artwork and download a high-resolution PNG.</p>
        </div>
        <button className={styles.drop} type="button" onClick={onChooseFile} aria-label="Browse image" aria-describedby="upscale-formats">
          <CloudArrowUpIcon size={34} solarVariant="duotone" />
          <strong>Drop your image here</strong>
          <span id="upscale-formats">PNG, JPG, WebP, AVIF or still GIF<br />Up to {formatUploadLimit(resolveImageUploadLimit())} · Small images supported</span>
          <b>Browse image <ArrowUpRightIcon size={16} /></b>
        </button>
        <div className={styles.prices}>
          <strong>Choose 2K or 4K after upload</strong>
          <div>{Object.entries(UPSCALE_RESOLUTIONS).map(([tier, { credits }]) => (
            <span key={tier}><b>{tier}</b> {credits} {credits === 1 ? "credit" : "credits"}</span>
          ))}</div>
        </div>
        <small><ShieldCheckIcon size={15} />Private · Files auto-delete after 3 days</small>
      </section>
      <section className={styles.example} aria-label="Image upscale sample">
        <header><strong>Detail comparison</strong><span>Simulated preview</span></header>
        <div className={styles.compare} style={{ "--position": comparePosition + "%" }}>
          <Image src={UPSCALE_TOOL.sample.image} alt={UPSCALE_TOOL.sample.alt} fill unoptimized />
          <div aria-hidden="true"><Image src={UPSCALE_TOOL.sample.image} alt="" fill unoptimized /></div>
          <span>Original</span><span>Upscaled</span>
          <i aria-hidden="true"><ArrowsLeftRightIcon size={19} /></i>
          <input type="range" min="5" max="95" value={comparePosition} onChange={onCompareChange}
            aria-label="Compare sample before and after image upscale" />
        </div>
        <footer><ArrowsLeftRightIcon size={16} />Drag to compare detail</footer>
      </section>
      <Link href="/bg-remover" className={styles.switchTool}>Background Remover <ArrowUpRightIcon size={14} /></Link>
    </div>
  );
}
