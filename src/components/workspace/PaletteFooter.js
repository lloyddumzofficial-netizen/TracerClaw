import { ArrowCounterClockwiseIcon, FloppyDiskIcon } from "@/components/icons";
import styles from "./PalettePreviewModal.module.css";

export default function PaletteFooter({ dirty, invalid, original, onReset, onApply }) {
  return (
    <footer className={styles.footer}>
      <button onClick={onReset} disabled={!dirty || original} title="Reset all colors"><ArrowCounterClockwiseIcon size={15} /> Reset</button>
      <button className={styles.primary} disabled={!dirty || invalid || original} onClick={onApply}>
        <FloppyDiskIcon size={16} /> Apply changes
      </button>
    </footer>
  );
}
