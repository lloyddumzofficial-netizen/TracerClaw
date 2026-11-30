"use client";

import { useEffect } from "react";
import { useAppRouter } from "@/hooks/useAppRouter";

export default function DesktopWorkspaceRedirect({ isMobileDevice }) {
  const router = useAppRouter();
  useEffect(() => {
    if (isMobileDevice === true) router.replace("/");
  }, [isMobileDevice, router]);
  return null;
}
