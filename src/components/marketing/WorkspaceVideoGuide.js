"use client";

import { useEffect, useId, useRef, useState } from "react";
import { XIcon } from "@phosphor-icons/react/ssr";
import { useOpeningProject } from "@/hooks/useProjectOpening";
import styles from "./OrbitAnnouncement.module.css";

const DAY_MS = 24 * 60 * 60 * 1000;
const shownInTab = new Map();

export default function WorkspaceVideoGuide({ guideId, title, lead, description, video, aspectRatio, blocked = false }) {
  const dialog = useRef(null);
  const titleId = useId();
  const [visible, setVisible] = useState(false);
  const openingProject = useOpeningProject();
  const canShow = !blocked && !openingProject;

  useEffect(() => {
    if (!canShow) return;
    const modal = dialog.current;
    const key = `desaynclaw:workspace-guide:${guideId}:last-shown`;
    let active = true;

    const showIfDue = () => {
      if (!active || !modal.isConnected || modal.open) return;
      let stored = null;
      try { stored = window.localStorage.getItem(key); } catch { /* Use the current tab's timestamp. */ }
      const now = Date.now();
      const recentlyShown = [shownInTab.get(key), Number(stored)].some(timestamp =>
        timestamp > 0 && timestamp <= now && now - timestamp < DAY_MS);
      if (recentlyShown) return;

      modal.showModal();
      shownInTab.set(key, now);
      try { window.localStorage.setItem(key, String(now)); } catch { /* Keep the current tab's timestamp. */ }
      setVisible(true);
    };

    // Coordinate simultaneous project opens across tabs when the browser supports Web Locks.
    if (navigator.locks) navigator.locks.request(key, showIfDue).catch(showIfDue);
    else queueMicrotask(showIfDue);

    return () => {
      active = false;
      if (modal.open) modal.close();
    };
  }, [canShow, guideId]);

  const close = () => dialog.current.close();

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId}
    onClose={() => { if (!dialog.current?.open) setVisible(false); }}>
    <div className={styles.media} style={{ aspectRatio }}>
      {visible && <video aria-label={`${title} walkthrough`} src={video}
        autoPlay muted loop playsInline preload="metadata" style={{ objectFit: "contain" }} />}
      <button type="button" className={styles.close} aria-label={`Close ${title} guide`} onClick={close} autoFocus>
        <XIcon size={17} aria-hidden="true" />
      </button>
    </div>
    <div className={styles.content}>
      <h2 id={titleId}>{title}</h2>
      <p className={styles.lead}>{lead}</p>
      <p>{description}</p>
      <button type="button" className={styles.action} style={{ width: "100%" }} onClick={close}>Got it</button>
    </div>
  </dialog>;
}
