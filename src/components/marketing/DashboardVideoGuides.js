"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./ProjectDashboard.module.css";

const GUIDES = [
  { title: "Design Extract", src: "/video_marketing/modal-video-for%20garment.mp4" },
  { title: "Export as PSD", src: "/video_marketing/garment-psd.mp4" },
  { title: "DesaynClaw Orbit", src: "/video_marketing/desaynclaw-orbit.mp4" },
];

export default function DashboardVideoGuides() {
  const [index, setIndex] = useState(0);
  const video = useRef(null);
  const guide = GUIDES[index];

  useEffect(() => {
    const player = video.current;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) player.play().catch(() => {});
      else player.pause();
    });
    observer.observe(player);
    return () => observer.disconnect();
  }, [index]);

  return (
    <section className={styles.videoGuides} aria-label="Video guides">
      <h2>Video guides</h2>
      <figure>
        <video key={guide.src} ref={video} src={guide.src} autoPlay muted playsInline
          aria-label={guide.title} onEnded={() => setIndex(current => (current + 1) % GUIDES.length)} />
        <figcaption>{guide.title}</figcaption>
      </figure>
    </section>
  );
}
