"use client";

import { useEffect, useRef } from "react";
import { ArrowRightIcon as ArrowRight, XIcon as X } from "@phosphor-icons/react/ssr";
import styles from "./OrbitAnnouncement.module.css";

export default function OrbitAnnouncement({ onClose, onTools, onTutorial }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog.open) dialog.showModal();
  }, []);

  const close = () => dialogRef.current.close();

  return (
    <dialog className={styles.dialog} ref={dialogRef} aria-labelledby="orbit-announcement-title" data-home-native-scroll
      onClose={onClose}>
      <div className={styles.media}>
          <video
            aria-label="DesaynClaw Orbit walkthrough"
            src="/video_marketing/desaynclaw-orbit.mp4"
            muted
            loop
            playsInline
            controls
            preload="metadata"
          />
        <button type="button" className={styles.close} aria-label="Close announcement" onClick={close} autoFocus>
          <X size={17} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.content}>
        <h2 id="orbit-announcement-title">DesaynClaw Orbit</h2>
        <p className={styles.lead}>Extract flat artwork, separate design elements, and convert logos into editable SVGs.</p>
        <p>Start with a garment mockup, logo, or flat design. Clean up the background, upscale the details, and export artwork for printing or further edits.</p>
        <button type="button" onClick={() => { close(); onTools(); }} className={styles.action}>
          Explore the tools <ArrowRight size={16} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => { close(); onTutorial(); }} className={styles.secondary}>Watch the walkthrough</button>
      </div>
    </dialog>
  );
}
