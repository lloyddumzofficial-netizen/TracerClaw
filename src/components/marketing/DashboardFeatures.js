"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRightIcon, CaretLeftIcon, CaretRightIcon, XIcon } from "@/components/icons";
import styles from "./ProjectDashboard.module.css";

const FEATURES = [
  { id: "garment", title: "Garment Extract", image: "garment-extract", description: "Turn a jersey into flat artwork." },
  { id: "design_extract", title: "Design Extract", image: "design-extract", description: "Split artwork into editable layers." },
  { id: "logo", title: "Logo Vectorizer", image: "logo-vectorizer", description: "Turn a logo into an editable SVG." },
  { id: "pattern", title: "Pattern Rebuilder", image: "pattern-rebuilder", description: "Rebuild patterns as clean vectors." },
];

function FeatureArtwork({ feature, sizes }) {
  return <Image src={`/feature-banners/${feature.image}.png`} width={1672} height={941} sizes={sizes} alt="" />;
}

export default function DashboardFeatures({ includeDesign, disabled, onStart }) {
  const dialog = useRef(null);
  const [slide, setSlide] = useState({ index: 0, previous: null, direction: 1 });
  const features = FEATURES.filter(feature => includeDesign || feature.id !== "design_extract");
  const count = features.length;
  const index = slide.index % count;
  const current = features[index];
  const advance = useCallback(direction => {
    setSlide(({ index }) => ({ index: (index + count + direction) % count, previous: index % count, direction }));
  }, [count]);

  useEffect(() => {
    // Reduced motion disables the CSS slide, not the rotation of the images.
    const timer = window.setInterval(() => {
      if (document.hidden || dialog.current?.open) return;
      advance(1);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [advance, index]);

  return (
    <>
      <section className={styles.spotlight} aria-label="Feature spotlight">
        <div className={styles.featureHeading}>
          <h2>Feature spotlight</h2>
          <button type="button" aria-label="Previous feature" onClick={() => advance(-1)}>
            <CaretLeftIcon size={15} aria-hidden="true" />
          </button>
          <button type="button" aria-label="Next feature" onClick={() => advance(1)}>
            <CaretRightIcon size={15} aria-hidden="true" />
          </button>
        </div>
        <button type="button" className={styles.featurePreview} aria-haspopup="dialog" data-direction={slide.direction}
          aria-label={`Explore features — ${current.title}`} onClick={() => dialog.current.showModal()}>
          {features.map((feature, i) => (
            <span key={feature.id} className={styles.featureSlide} aria-hidden={i !== index}
              data-slide={i === index ? (slide.previous === null ? "initial" : "in") : i === slide.previous ? "out" : "hidden"}>
              <FeatureArtwork feature={feature} sizes="225px" />
              <span>
                <strong>{feature.title}</strong>
                <span>{feature.description}</span>
              </span>
              <ArrowUpRightIcon size={15} aria-hidden="true" />
            </span>
          ))}
        </button>
      </section>
      <dialog ref={dialog} className={`${styles.dialog} ${styles.featureDialog}`} aria-labelledby="explore-features"
        onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
        <div className={styles.dialogHeader}>
          <h2 id="explore-features">Explore features</h2>
          <button type="button" className={styles.close} aria-label="Close features" onClick={() => dialog.current.close()}>
            <XIcon size={16} aria-hidden="true" />
          </button>
        </div>
        <div className={styles.featureGrid}>
          {features.map(feature => (
            <button key={feature.id} type="button" disabled={disabled} onClick={() => {
              dialog.current.close();
              onStart(feature.id);
            }}>
              <FeatureArtwork feature={feature} sizes="(max-width: 600px) 90vw, 300px" />
              <strong>{feature.title}<ArrowUpRightIcon size={16} aria-hidden="true" /></strong>
              <span>{feature.description}</span>
            </button>
          ))}
        </div>
      </dialog>
    </>
  );
}
