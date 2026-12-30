"use client";

import { useLayoutEffect, useRef } from "react";
import LogoLoader from "@/components/ui/LogoLoader";
import styles from "./ArtworkTransfer.module.css";

const workspaces = {
  design_extract: "Design Extract",
  logo: "Logo Vectorizer",
  pattern_clean: "Pattern Rebuilder",
  bg_remover: "Background Remover",
};

export default function ArtworkTransfer({ traceType, stage, pair }) {
  const dialog = useRef(null);
  const workspace = workspaces[traceType] || "Garment Extract";
  const labels = {
    prepare: pair ? "Preparing both sides" : "Preparing your artwork",
    access: "Checking workspace access",
    upload: pair ? "Uploading both sides" : "Uploading artwork",
    open: "Opening workspace",
  };

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className={styles.loader} aria-label={`Opening ${workspace}`}
      onCancel={event => event.preventDefault()}>
      <div role="status" aria-label={labels[stage]}>
        <LogoLoader size={64} filled decorative animated={false} />
      </div>
    </dialog>
  );
}
