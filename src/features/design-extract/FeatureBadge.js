import { CrownSimpleIcon } from "@/components/icons";
import styles from "./designExtract.module.css";

export default function FeatureBadge() {
  return <span className={styles.featureBadge} aria-hidden="true">
    <span className={styles.featureCrown} title="Advanced feature · Included"><CrownSimpleIcon size={12} /></span>
    <span className={styles.newBadge}>New</span>
  </span>;
}
