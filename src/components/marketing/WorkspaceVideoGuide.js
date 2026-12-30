"use client";

import { useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { XIcon } from "@/components/icons";
import { useOpeningProject } from "@/hooks/useProjectOpening";
import styles from "./OrbitAnnouncement.module.css";

const DAY_MS = 24 * 60 * 60 * 1000;
const shownInTab = new Map();

export default function WorkspaceVideoGuide({ ref, guideId, blocked = false, everyOpen = false, nextGuide, ...firstGuide }) {
  const dialog = useRef(null);
  const shown = useRef(false);
  const titleId = useId();
  const [visible, setVisible] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const { title, lead, description, video, aspectRatio } = showNext && nextGuide ? nextGuide : firstGuide;
  const openingProject = useOpeningProject();
  const canShow = !blocked && !openingProject;

  // Explicit replays don't change the daily automatic reminder.
  useImperativeHandle(ref, () => ({
    replay() {
      if (!canShow || dialog.current.open) return;
      setShowNext(false);
      dialog.current.showModal();
      setVisible(true);
    },
  }), [canShow]);

  useEffect(() => {
    if (!canShow) return;
    const modal = dialog.current;
    const key = `desaynclaw:workspace-guide:${guideId}:last-shown`;
    let active = true;

    const showIfDue = () => {
      if (!active || !modal.isConnected || modal.open) return;
      if (everyOpen) {
        if (shown.current) return;
        modal.showModal();
        shown.current = true;
        setVisible(true);
        return;
      }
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
    if (!everyOpen && navigator.locks) navigator.locks.request(key, showIfDue).catch(showIfDue);
    else queueMicrotask(showIfDue);

    return () => {
      active = false;
      if (modal.open) modal.close();
    };
  }, [canShow, guideId, everyOpen]);

  const close = () => dialog.current.close();
  function advanceOrClose() {
    if (!nextGuide || showNext) return close();
    dialog.current.scrollTop = 0;
    setShowNext(true);
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId}
    onClose={() => { if (!dialog.current?.open) setVisible(false); }}>
    <div className={styles.media} style={{ aspectRatio }}>
      {visible && <video key={video} aria-label={`${title} walkthrough`} src={video}
        autoPlay muted loop playsInline preload="metadata" style={{ objectFit: "contain" }} />}
      <button type="button" className={styles.close} aria-label={`Close ${title} guide`}
        title={nextGuide && !showNext ? `Next: ${nextGuide.title}` : "Close"} onClick={advanceOrClose} autoFocus>
        <XIcon size={17} aria-hidden="true" />
      </button>
    </div>
    <div className={styles.content}>
      <h2 id={titleId} aria-live="polite">{title}</h2>
      <p className={styles.lead}>{lead}</p>
      <p>{description}</p>
      <button type="button" className={styles.action} style={{ width: "100%" }} onClick={close}>Got it</button>
    </div>
  </dialog>;
}
