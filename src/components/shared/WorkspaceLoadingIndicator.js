import LogoLoader from "@/components/ui/LogoLoader";
import styles from "./WorkspaceLoadingIndicator.module.css";

export default function WorkspaceLoadingIndicator({ label, children }) {
  return (
    <div className={styles.indicator}>
      <div className={styles.mark} data-opening-mark aria-hidden="true">
        <span className={styles.frame} />
        <LogoLoader size={64} color="#F4F4F1" decorative animated={false} filled sweep />
      </div>
      <div className={styles.copy}>
        {children}
        <p className={styles.status}>
          {label}
          <span className={styles.dots} data-opening-dots aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </p>
      </div>
    </div>
  );
}
