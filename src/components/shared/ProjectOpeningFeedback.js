"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import LogoLoader from "@/components/ui/LogoLoader";
import loadingStyles from "./WorkspaceLoadingIndicator.module.css";
import { PROJECT_OPENING_EVENT, PROJECT_OPENED_EVENT, setOpeningProject, useOpeningProject } from "@/hooks/useProjectOpening";
import styles from "./ProjectOpeningFeedback.module.css";

const MINIMUM_VISIBLE_MS = 450;
const FADE_MS = 200;
const SAFETY_TIMEOUT_MS = 20_000;

function getRouteKey(url) {
  return `${url.pathname}?${url.searchParams.toString()}`;
}

export default function ProjectOpeningFeedback({ routeKey }) {
  const active = useRef(null);
  const opening = useOpeningProject();
  const [revealing, setRevealing] = useState(false);

  useLayoutEffect(() => {
    if (opening && active.current) active.current.shownAt = performance.now();
  }, [opening]);

  const reset = useCallback(() => {
    if (!active.current) return;
    window.clearTimeout(active.current.timer);
    active.current = null;
    setOpeningProject(null);
    setRevealing(false);
  }, []);

  const reveal = useCallback(() => {
    const current = active.current;
    if (!current || current.finishing) return;
    current.finishing = true;
    window.clearTimeout(current.timer);
    const elapsed = current.shownAt == null ? 0 : performance.now() - current.shownAt;
    const remaining = Math.max(0, MINIMUM_VISIBLE_MS - elapsed);
    current.timer = window.setTimeout(() => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        reset();
        return;
      }
      setRevealing(true);
      current.timer = window.setTimeout(reset, FADE_MS);
    }, remaining);
  }, [reset]);

  useEffect(() => {
    function start(event) {
      if (active.current) {
        event.preventDefault();
        return;
      }
      const { name, workspace, href } = event.detail;
      const source = new URL(window.location.href);
      active.current = {
        source: getRouteKey(source),
        destination: getRouteKey(new URL(href, source)),
        timer: window.setTimeout(reveal, SAFETY_TIMEOUT_MS),
      };
      setOpeningProject({ name, workspace });
    }

    function onReady(event) {
      if (active.current?.destination === getRouteKey(new URL(event.detail))) reveal();
    }

    window.addEventListener(PROJECT_OPENING_EVENT, start);
    window.addEventListener(PROJECT_OPENED_EVENT, onReady);
    window.addEventListener("popstate", reset);
    window.addEventListener("pageshow", reset);
    return () => {
      window.removeEventListener(PROJECT_OPENING_EVENT, start);
      window.removeEventListener(PROJECT_OPENED_EVENT, onReady);
      window.removeEventListener("popstate", reset);
      window.removeEventListener("pageshow", reset);
      reset();
    };
  }, [reset, reveal]);

  useEffect(() => {
    const current = active.current;
    if (current && routeKey !== current.source && routeKey !== current.destination) reset();
  }, [reset, routeKey]);

  if (!opening) return null;

  return (
    <div className={styles.overlay} data-revealing={revealing}>
      <div className={styles.content} role="status" aria-label="Opening saved project">
        <div className={loadingStyles.animatedLogo} aria-hidden="true">
          <LogoLoader size={64} color="#F4F4F1" decorative animated={false} filled sweep />
        </div>
        <p>Opening workspace</p>
      </div>
    </div>
  );
}
