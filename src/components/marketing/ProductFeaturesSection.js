import {
  ArrowRightIcon,
  ExportIcon,
  FilePlusIcon,
  ImageSquareIcon,
  ScanIcon,
  ScissorsIcon,
  StackIcon,
} from "@phosphor-icons/react/ssr";
import styles from "./ProductFeaturesSection.module.css";

export default function ProductFeaturesSection({ onNewProject, onUpscale, onBgRemover }) {
  return (
    <section id="tools" className={`product-features-section ${styles.section}`} aria-labelledby="product-features-title">
      <header className={styles.heading}>
        <h2 id="product-features-title">Product Features</h2>
        <p>Prepare logos, mockups, and photos for print and client delivery.</p>
      </header>

      <div className={styles.grid}>
        <article className={`${styles.card} ${styles.lead}`}>
          <span className={styles.icon}><StackIcon size={22} aria-hidden="true" /></span>
          <div className={styles.leadCopy}>
            <h3>AI production workspace</h3>
            <p>Upload a source image, choose a tool, and review your artwork before you export.</p>
          </div>
          <button type="button" className={styles.primary} onClick={onNewProject}>
            <FilePlusIcon size={16} aria-hidden="true" />
            New Project
            <ArrowRightIcon size={15} aria-hidden="true" />
          </button>
        </article>

        <article className={`${styles.card} ${styles.tools}`}>
          <div>
            <h3>Tools Connected</h3>
            <p>Vectorize artwork, upscale images, and remove backgrounds.</p>
          </div>
          <div className={styles.toolIcons} aria-hidden="true">
            <span className={styles.icon}><ScanIcon size={17} /></span>
            <span className={styles.icon}><ImageSquareIcon size={17} /></span>
            <span className={styles.icon}><ScissorsIcon size={17} /></span>
          </div>
        </article>

        <article className={`${styles.card} ${styles.upscale}`}>
          <h3>Upscale to <strong>4K</strong></h3>
          <p>High-resolution output</p>
        </article>

        <article className={`${styles.card} ${styles.formats}`}>
          <div>
            <h3>Production Exports</h3>
            <p>Editable vectors, clean images, and bundled files.</p>
          </div>
          <ul aria-label="Available export formats">
            <li>SVG</li>
            <li>PNG</li>
            <li>ZIP</li>
          </ul>
        </article>

        <article className={`${styles.card} ${styles.delivery}`}>
          <ExportIcon size={19} aria-hidden="true" />
          <h3>Client Delivery</h3>
          <p>Prepare files for sublimation, apparel, and branding handoffs.</p>
        </article>

        <div className={`${styles.card} ${styles.shortcuts}`}>
          <div>
            <h3>Workspace shortcuts</h3>
            <p>Open a tool directly from the homepage.</p>
          </div>
          <div className={styles.actions}>
            <button type="button" onClick={onUpscale}>
              <ImageSquareIcon size={16} aria-hidden="true" />
              Upscale
            </button>
            <button type="button" onClick={onBgRemover}>
              <ScissorsIcon size={16} aria-hidden="true" />
              Remove BG
            </button>
          </div>
          <p className={styles.retention}>Project files auto-delete after 3 days.</p>
        </div>
      </div>
    </section>
  );
}
