"use client";
import { seedDesignPreview } from "@/features/design-extract/projectClient";

import { StackIcon as Layers3 } from "@/components/icons";
import { useRouter } from "next/navigation";
import useDesignExtractAccess from "@/hooks/useDesignExtractAccess";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { toast } from "@/components/ui/Toast";
import ArtworkTransfer from "./ArtworkTransfer";
export default function DesignExtractEntry({ sourceProjectId, hasResult = true, disabled = false, className = "studio-ghost-btn design-extract-entry", fallback = null, onRequestOpen, badge }) {
  const access = useDesignExtractAccess(true, true);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [linked, setLinked] = useState(null);
  const linkedId = linked?.source === sourceProjectId ? linked?.id : null;
  const canLookUp = Boolean(access?.enabled && hasResult && sourceProjectId);
  const inFlight = useRef(false);
  const navigationTimeout = useRef(null);
  useEffect(() => () => clearTimeout(navigationTimeout.current), []);
  useEffect(() => {
    if (!canLookUp) return;
    const controller = new AbortController();
    async function lookup() {
      const { data: { session } } = await createClient().auth.getSession();
      if (!session || controller.signal.aborted) return;
      const query = new URLSearchParams({ scope: "garment", sourceProjectId });
      const response = await fetch(`/api/design-extract?${query}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      });
      if (!response.ok) return;
      const { projectId } = await response.json();
      if (projectId && !controller.signal.aborted) setLinked({ source: sourceProjectId, id: projectId });
    }
    lookup().catch(() => {});
    return () => controller.abort();
  }, [canLookUp, sourceProjectId]);

  const open = async () => {
    if (disabled || inFlight.current) return;
    if (!sourceProjectId) { router.push("/#start"); return; }
    inFlight.current = true;
    setBusy(true);
    try {
      let projectId = linkedId;
      if (!projectId) {
        const { data: { session } } = await createClient().auth.getSession();
        if (!session) throw new Error("Sign in to use this design");
        const response = await fetch("/api/design-extract", { method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ sourceProjectId }), signal: AbortSignal.timeout(45000) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not create project");
        projectId = data.project.id;
        setLinked({ source: sourceProjectId, id: projectId });
        seedDesignPreview(session.user.id, { id: projectId, trace_type: "design_extract", workspaceMode: data.project.manifest?.workspaceMode, original_image_url: data.project.source_url, width: data.project.manifest?.width, height: data.project.manifest?.height });
      }
      const destination = `/design-extract/${projectId}`;
      setOpening(true);
      router.push(destination);
      navigationTimeout.current = setTimeout(() => {
        window.location.assign(destination);
      }, 12000);
    } catch (error) {
      inFlight.current = false;
      setBusy(false);
      setOpening(false);
      toast.error(error.name === "TimeoutError" ? "Opening Design Extract timed out. Please try again." : error.message);
    }
  };
  if (!busy && (!access?.enabled || !hasResult)) return fallback;
  return <><button type="button" className={className} disabled={disabled || busy} aria-busy={busy} aria-haspopup={onRequestOpen && !linkedId ? "dialog" : undefined} title={disabled ? "Available after SVG generation finishes" : linkedId ? "Open the existing Design Extract project" : undefined} onClick={event => {
    if (onRequestOpen && !linkedId) onRequestOpen(event.currentTarget, open);
    else open();
  }}><Layers3 size={16} />{busy ? "Opening design…" : linkedId ? "Already in Design Extract" : sourceProjectId ? access?.refinement ? "Refine design" : "Extract design elements" : "Design Extract"}{!busy && !linkedId && badge}</button>
  {busy && (
    <ArtworkTransfer traceType="design_extract"
      stage={opening || linkedId ? "open" : "prepare"} />
  )}</>;
}
