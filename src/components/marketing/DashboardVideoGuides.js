"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./ProjectDashboard.module.css";

const GUIDES = [
  { title: "Design Extract", file: "modal-video-for-garment" },
  { title: "Export as PSD", file: "garment-psd" },
  { title: "DesaynClaw Orbit", file: "desaynclaw-orbit" },
];

export default function DashboardVideoGuides({ ready }) {
  const [index, setIndex] = useState(0);
  const [inView, setInView] = useState(false);
  const [canAnimate, setCanAnimate] = useState(false);
  const [started, setStarted] = useState(false);
  const figure = useRef(null);
  const video = useRef(null);
  const guide = GUIDES[index];
  const base = `/video_marketing/sidebar/${guide.file}`;
  const playbackAllowed = ready && inView && canAnimate;

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(figure.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = navigator.connection;
    const sync = () => setCanAnimate(!motion.matches && !connection?.saveData && !document.hidden);
    sync();
    motion.addEventListener("change", sync);
    connection?.addEventListener?.("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      motion.removeEventListener("change", sync);
      connection?.removeEventListener?.("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  useEffect(() => {
    if (!playbackAllowed || started) return;
    const timer = setTimeout(() => setStarted(true), 350);
    return () => clearTimeout(timer);
  }, [playbackAllowed, started]);

  useEffect(() => {
    const player = video.current;
    if (playbackAllowed && started) player.play().catch(() => {});
    else player.pause();
  }, [index, playbackAllowed, started]);

  return (
    <section className={styles.videoGuides} aria-label="Video guides">
      <h2>Video guides</h2>
      <figure ref={figure}>
        <video key={guide.file} ref={video} src={started ? `${base}.mp4` : undefined}
          poster={`${base}.jpg`} preload="none" muted playsInline
          aria-label={guide.title} onEnded={() => {
            if (playbackAllowed) setIndex(current => (current + 1) % GUIDES.length);
          }} />
        <figcaption>{guide.title}</figcaption>
      </figure>
    </section>
  );
}
