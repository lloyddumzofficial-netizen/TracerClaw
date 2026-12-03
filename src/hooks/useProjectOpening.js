"use client";

import { useEffect, useSyncExternalStore } from "react";

export const PROJECT_OPENING_EVENT = "desaynclaw:project-opening";
export const PROJECT_OPENED_EVENT = "desaynclaw:project-opened";

let openingProject = null;
const listeners = new Set();

export function setOpeningProject(project) {
  openingProject = project;
  listeners.forEach(listener => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOpeningProject() {
  return useSyncExternalStore(subscribe, () => openingProject, () => null);
}

export function useProjectOpeningReady(ready) {
  useEffect(() => {
    if (ready) {
      window.dispatchEvent(new CustomEvent(PROJECT_OPENED_EVENT, { detail: window.location.href }));
    }
  }, [ready]);
}
