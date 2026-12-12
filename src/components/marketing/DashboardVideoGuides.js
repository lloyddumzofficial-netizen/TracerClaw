"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./ProjectDashboard.module.css";

const GUIDES = [
  { title: "Design Extract", file: "modal-video-for-garment" },
  { title: "Export as PSD", file: "garment-psd" },
  { title: "DesaynClaw Orbit", file: "desaynclaw-orbit" },
];

export default function DashboardVideoGuides() {
  const [index, setIndex] = useState(0);
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(false);
  const [started, setStarted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const figure = useRef(null);
  const video = useRef(null);
  const guide = GUIDES[index];
  const base = `/video_marketing/sidebar/${guide.file}`;
  const playbackAllowed = inView && tabVisible;

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(figure.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => setTabVisible(!document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    if (!playbackAllowed || started) return;
    const timer = setTimeout(() => setStarted(true), 350);
    return () => clearTimeout(timer);
  }, [playbackAllowed, started]);

  useEffect(() => {
    const player = video.current;
    if (!playbackAllowed || !started) {
      player.pause();
      return;
    }
    let current = true;
    player.play().catch(error => {
      if (current && error.name !== "AbortError") setAutoplayBlocked(true);
    });
    return () => { current = false; };
  }, [index, playbackAllowed, started]);

  function playGuides() {
    const player = video.current;
    if (player.error) player.load();
    player.play().catch(() => setAutoplayBlocked(true));
  }

  return (
    <section className={styles.videoGuides} aria-label="Video guides">
      <h2>Video guides</h2>
      <figure ref={figure}>
        <video ref={video} src={started ? `${base}.mp4` : undefined}
          poster={`${base}.jpg`} preload="none" muted playsInline
          aria-label={guide.title} onPlaying={() => setAutoplayBlocked(false)} onError={() => setAutoplayBlocked(true)}
          onEnded={() => setIndex(current => (current + 1) % GUIDES.length)} />
        <figcaption>
          {guide.title}
          {autoplayBlocked && (
            <button type="button" onClick={playGuides}>Play guide</button>
          )}
        </figcaption>
      </figure>
    </section>
  );
}
