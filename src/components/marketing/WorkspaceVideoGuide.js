"use client";

import { useEffect, useId, useRef, useState } from "react";
import { XIcon } from "@phosphor-icons/react/ssr";
import { useOpeningProject } from "@/hooks/useProjectOpening";
import styles from "./OrbitAnnouncement.module.css";

export default function WorkspaceVideoGuide({ title, lead, description, video, aspectRatio, blocked = false }) {
  const dialog = useRef(null);
  const titleId = useId();
  const [dismissed, setDismissed] = useState(false);
  const openingProject = useOpeningProject();
  const canShow = !blocked && !openingProject;
  const visible = canShow && !dismissed;

  useEffect(() => {
    if (!visible) return;
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, [visible]);

  const close = () => dialog.current.close();

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId}
    onClose={() => { if (!dialog.current?.open && canShow) setDismissed(true); }}>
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
