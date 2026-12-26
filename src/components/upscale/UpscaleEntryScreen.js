"use client";

import Image from "next/image";
import Link from "next/link";
import {
  ArrowUpRightIcon, CaretLeftIcon, CaretRightIcon, ColumnsIcon, ImageIcon,
  PackageIcon, ShieldCheckIcon, UploadSimpleIcon,
} from "@/components/icons";
import { formatUploadLimit, resolveImageUploadLimit } from "@/lib/uploadLimits";
import { UPSCALE_RESOLUTIONS } from "@/lib/standaloneUpscale";
import { UPSCALE_TOOL } from "@/components/image-tools/toolPresets";
import styles from "./UpscaleStudio.module.css";

export default function UpscaleEntryScreen({ comparePosition, onChooseFile, onCompareChange }) {
  return (
    <div className={styles.start}>
      <section className={styles.upload} aria-label="Choose artwork to upscale">
        <header>
          <h2>{UPSCALE_TOOL.headline}</h2>
          <p>{UPSCALE_TOOL.description}</p>
        </header>
        <button className={styles.drop} type="button" onClick={onChooseFile} aria-label="Browse image" aria-describedby="upscale-formats">
          <span className={styles.uploadArt} aria-hidden="true">
            <ImageIcon size={36} solarVariant="duotone" />
          </span>
          <strong>Drop your image here</strong>
          <span className={styles.formats} id="upscale-formats">
            PNG, JPG, WebP, AVIF or still GIF · Up to {formatUploadLimit(resolveImageUploadLimit())}
          </span>
          <b><UploadSimpleIcon size={17} aria-hidden="true" /> Browse image</b>
        </button>
        <section className={styles.prices} aria-labelledby="upscale-tiers">
          <header>
            <h3 id="upscale-tiers">Output resolution</h3>
            <span>{UPSCALE_TOOL.uploadHint}</span>
          </header>
          <dl>
            {Object.entries(UPSCALE_RESOLUTIONS).map(([tier, { credits, pixels }]) => (
              <div key={tier}>
                <dt><b>{tier}</b>{pixels.toLocaleString("en-US")} px long edge</dt>
                <dd><PackageIcon size={16} aria-hidden="true" />{credits} {credits === 1 ? "credit" : "credits"}</dd>
              </div>
            ))}
          </dl>
        </section>
        <footer>
          <span><ShieldCheckIcon size={16} aria-hidden="true" />Private · Auto-deletes after 3 days</span>
          <Link href="/bg-remover" className={styles.switchTool}>
            Background Remover <ArrowUpRightIcon size={14} aria-hidden="true" />
          </Link>
        </footer>
      </section>
      <section className={styles.example} aria-label="Image upscale sample">
        <div className={styles.compare} style={{ "--position": comparePosition + "%" }}>
          <Image src={UPSCALE_TOOL.sample.image} alt={UPSCALE_TOOL.sample.alt} fill unoptimized />
          <div aria-hidden="true"><Image src={UPSCALE_TOOL.sample.image} alt="" fill unoptimized /></div>
          <span>Original</span><span>Upscaled</span>
          <i aria-hidden="true"><CaretLeftIcon size={16} /><CaretRightIcon size={16} /></i>
          <input type="range" min="5" max="95" value={comparePosition} onChange={onCompareChange}
            aria-label="Compare sample before and after image upscale" />
        </div>
        <footer><span><ColumnsIcon size={16} aria-hidden="true" />Drag to compare</span>Simulated preview</footer>
      </section>
    </div>
  );
}
