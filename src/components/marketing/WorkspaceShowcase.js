import Image from "next/image";
import styles from "./WorkspaceShowcase.module.css";

export default function WorkspaceShowcase({ onOpen }) {
  return (
    <section aria-labelledby="workspace-showcase-title">
      <div className={styles.showcase}>
        <div className={styles.copy}>
          <h2 id="workspace-showcase-title">AI design to editable flat design</h2>
          <p>Extract flat artwork from jersey mockups and export editable SVG or high-resolution PNG files.</p>
        </div>
        <button type="button" className={styles.action} onClick={onOpen}>
          Open workspace
        </button>
        <div className={styles.media}>
          <Image
            className={styles.image}
            src="/marketing/workspace-showcase.webp"
            width={2400}
            height={1354}
            sizes="(max-width: 1200px) calc(100vw - 40px), 1160px"
            alt="DesaynClaw product showcase with a preview of the website inside a glass frame"
          />
        </div>
      </div>
    </section>
  );
}
