import Link from "next/link";
import Image from "next/image";
import { ArrowLeftIcon } from "@phosphor-icons/react/ssr";
import styles from "./InformationPage.module.css";

export default function InformationPage({ children }) {
  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.header}>
          <Link href="/" className={styles.brand} aria-label="DesaynClaw home">
            <Image src="/new-logo/desaynclaw-wordmark.png" alt="" width={144} height={31} />
          </Link>
          <Link href="/" className={styles.back}>
            <ArrowLeftIcon size={14} aria-hidden="true" /> Back to home
          </Link>
        </div>
      </header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}
