"use client";

import { useEffect, useState } from "react";

function detectMobileDevice() {
  if (typeof window === "undefined") return null;

  const width = window.innerWidth;
  const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
  const touchOnly = navigator.maxTouchPoints > 0 && !window.matchMedia("(pointer: fine)").matches;
  const mobileBrowser = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  return width <= 1180 && (mobileBrowser || coarsePointer || touchOnly);
}

export function useIsMobileDevice() {
  const [isMobileDevice, setIsMobileDevice] = useState(null);

  useEffect(() => {
    const checkDevice = () => {
      setIsMobileDevice(detectMobileDevice());
    };

    checkDevice();
    const pointer = window.matchMedia("(pointer: coarse)");
    pointer.addEventListener?.("change", checkDevice);
    window.addEventListener("resize", checkDevice);
    window.addEventListener("orientationchange", checkDevice);

    return () => {
      pointer.removeEventListener?.("change", checkDevice);
      window.removeEventListener("resize", checkDevice);
      window.removeEventListener("orientationchange", checkDevice);
    };
  }, []);

  return isMobileDevice;
}
