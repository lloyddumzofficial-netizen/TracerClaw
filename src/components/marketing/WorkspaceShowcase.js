import Image from "next/image";
import styles from "./WorkspaceShowcase.module.css";

export default function WorkspaceShowcase({ onOpen }) {
  return (
    <section aria-labelledby="workspace-showcase-title">
      <div className={styles.showcase}>
        <div className={styles.copy}>
          <Image className={styles.logo} src="/new-logo/desaynclaw-wordmark.png" width={1508} height={328} sizes="224px" alt="" />
          <h2 id="workspace-showcase-title">AI design to editable flat design</h2>
          <p>Extract flat artwork from jersey mockups and export editable SVG or high-resolution PNG files.</p>
        </div>
        <button type="button" className={styles.action} onClick={onOpen}>
          Open workspace
        </button>
        <div className={styles.media}>
          <Image
            className={styles.image}
            src="/FEATURES/CLEAN EXTRACTED AI DESIGN TO FLAT EDITABLE.png"
            width={1425}
            height={936}
            sizes="(max-width: 1200px) calc(100vw - 40px), 1160px"
            alt="Extracted garment artwork with SVG and ZIP export controls"
          />
        </div>
      </div>
    </section>
  );
}
