"use client";

import { useEffect, useRef, useState } from "react";
import { XIcon } from "@phosphor-icons/react/ssr";
import styles from "@/components/marketing/OrbitAnnouncement.module.css";

export default function ExtractionIntro({ refinement }) {
  const dialog = useRef(null);
  const [visible, setVisible] = useState(true);
  const title = refinement ? "Design Refined" : "Design Extract";

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);

  const close = () => dialog.current.close();

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="design-extract-intro-title"
    onClose={() => { if (!dialog.current?.open) setVisible(false); }}>
    <div className={styles.media} style={{ aspectRatio: "962 / 720" }}>
      {visible && <video aria-label={`${title} walkthrough`} src="/video_marketing/modal-video-for%20garment.mp4"
        autoPlay muted loop playsInline preload="metadata" style={{ objectFit: "contain" }} />}
      <button type="button" className={styles.close} aria-label={`Close ${title} guide`} onClick={close} autoFocus><XIcon size={17} aria-hidden="true" /></button>
    </div>
    <div className={styles.content}>
      <h2 id="design-extract-intro-title">{title}</h2>
      <p className={styles.lead}>{refinement ? "Clean up your flat artwork." : "Separate your artwork into editable layers."}</p>
      <p>{refinement ? "Compare three refined versions with your original and choose the one you prefer." : "Review the extracted graphics, arrange them on the canvas, and export your layers for further edits."}</p>
      <button type="button" className={styles.action} style={{ width: "100%" }} onClick={close}>Got it</button>
    </div>
  </dialog>;
}
