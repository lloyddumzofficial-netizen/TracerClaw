"use client";

import { useState, useCallback, useRef } from "react";
import { analytics } from "@/lib/analytics";
import { readAccuracy } from "@/lib/garmentAccuracy";
import { safeJson } from "@/lib/safeJson";
import { clearGenerationRequestKey, getOrCreateGenerationRequestKey } from "@/lib/generationRequestKey";
import { getTraceResumePlan } from "@/lib/traceResume";
import { AI_CONTENT_BLOCKED, GARMENT_MODERATION_PAUSED } from "@/lib/traceProviderErrors";

function isTraceTimeoutError(error) {
  return /504|failed to fetch|timed?\s*out|too long to respond/i.test(error?.message || "");
}

function isExpectedTraceError(error) {
  return [AI_CONTENT_BLOCKED, GARMENT_MODERATION_PAUSED, "PREVIOUS_CROP_DECLINED", "AI_PROVIDER_UNAVAILABLE", "INVALID_SOURCE_IMAGE"].includes(error?.code)
    || /temporarily unavailable|session expired|too many requests|INSUFFICIENT_CREDITS|billing verification failed/i.test(error?.message || "");
}

function getTraceErrorMessage(response, errData) {
  if (errData?.error === "INSUFFICIENT_CREDITS") return "INSUFFICIENT_CREDITS";
  if (errData?.code === "AI_PROVIDER_UNAVAILABLE") return errData.error;
  if (response.status === 401) return "Your session expired. Please sign in again, then retry.";
  if (response.status === 403 && /forbidden/i.test(errData?.error || "")) {
    return "AI generation is temporarily unavailable. Please try again shortly.";
  }
  return errData?.error || `Error ${response.status}`;
}

/**
 * useTraceExecution — Manages the full 3-step AI pipeline execution.
 *
 * KEY DESIGN DECISIONS:
 * 1. `consoleRef` is a DOM ref passed to PropertiesPanel. logToConsole() writes
 *    directly to the DOM — zero React re-renders per log line during AI runs.
 * 2. `nodeErrors` provides per-node error isolation: if Step 2 fails, only
 *    Node 3 shows an error badge. The pipeline does not crash.
 */
export function useTraceExecution({ project, setProject, userCredits, setUserCredits, supabase, onNoCredits }) {
  const [traceState, setTraceState] = useState("idle"); // idle | step1 | step2 | step3
  const [nodeErrors, setNodeErrors] = useState({ step1: null, step2: null, step3: null });
  const clearTraceErrors = useCallback(() => setNodeErrors({ step1: null, step2: null, step3: null }), []);
  const consoleRef = useRef(null); // DOM ref for the console <div>
  // Synchronous in-flight lock. `traceState` cannot guard a double-click on its
  // own: setState is asynchronous, so two clicks landing in the same tick — or
  // either side of the auth-token await below — both read "idle" and both start
  // a full pipeline, charging the user twice. A ref updates immediately.
  const isRunningRef = useRef(false);

  // DOM-direct log write — zero React re-renders
  const logToConsole = useCallback((text, type = "normal") => {
    const container = consoleRef.current;
    if (!container) return;
    const el = document.createElement("div");
    el.className = `console-msg${type === "success" ? " success" : type === "error" ? " error" : ""}`;
    el.textContent = text;
    container.appendChild(el);
    container.scrollTop = container.scrollHeight;
  }, []);

  const clearConsole = useCallback((initialMsg) => {
    const container = consoleRef.current;
    if (!container) return;
    container.innerHTML = "";
    if (initialMsg) {
      const el = document.createElement("div");
      el.className = "console-msg";
      el.textContent = initialMsg;
      container.appendChild(el);
    }
  }, []);

  const handleExecuteTrace = useCallback(async (vectorColors = "auto", svgEngine = "standard", resolution = "1K", sideExtension = 0) => {
    if (isRunningRef.current || !project || traceState !== "idle") return;
    const isPrecisionSvg = svgEngine === "precision";
    const { resumeVectorization, resumeUpscale, creditCost } = getTraceResumePlan(project, svgEngine, resolution);
    let reachedStep3 = resumeVectorization;
    let hasSavedExtract = Boolean(project.generated_image_url && project.generated_image_url !== "REFUNDED");

    if (userCredits !== null && userCredits < creditCost) {
      onNoCredits?.(creditCost);
      return;
    }

    // Claim the run before anything awaits, and flip the visible state in the
    // same tick so the button disables and reads "Processing…" on the FIRST
    // click. Previously setTraceState ran after the getSession() await below,
    // leaving a window where the button was still live and a second click
    // started a second pipeline — a real double charge, not just a dead click.
    isRunningRef.current = true;
    setTraceState(resumeVectorization ? "step3" : resumeUpscale ? "step2" : "step1");

    // Reset per-node errors
    clearTraceErrors();
    analytics.traceStarted({
      project_id: project.id,
      trace_type: project.trace_type,
      vector_colors: vectorColors,
    });

    // Fetch auth token once — used for all secure API calls in this pipeline
    let authToken = null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      authToken = session?.access_token || null;
    } catch {
      // Handled below with the same user-facing session message.
    }

    try {
      if (!authToken) {
        throw new Error("Your session expired. Please sign in again, then retry.");
      }

      // Deduct locally in UI for immediate feedback only after we know the
      // secure trace request can include a session token. The server remains
      // the source of truth for the actual atomic charge/refund.
      if (creditCost > 0 && userCredits !== null) setUserCredits(prev => Math.max(0, prev - creditCost));

      if (!resumeVectorization) {
      if (!resumeUpscale) {
      // ─── Step 1: Gemini ───────────────────────────────────────────────
      clearConsole(project.trace_type === "pattern"
        ? "[Step 1] Retracing flat pattern with DesaynVision™..."
        : "[Step 1] Analyzing Image with DesaynVision™...");
      const requestKey = getOrCreateGenerationRequestKey("trace", project.id);

      const res1 = await fetch("/api/trace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken ? { "Authorization": `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ projectId: project.id, step: 1, requestKey,
          ...(project.trace_type === "mockup" && { resolution, sideExtension,
            accuracy: readAccuracy(project.id, project.original_image_url) }) }),
      });

      if (!res1.ok) {
        const errData = await safeJson(res1, res1.status === 504 ? "504 Timeout" : `Server Error ${res1.status}`);
        const msg = getTraceErrorMessage(res1, errData);
        if (errData?.code === "GENERATION_IN_PROGRESS") {
          setUserCredits(userCredits);
          setNodeErrors(prev => ({ ...prev, step1: msg }));
          logToConsole(`[System] ${msg}`, "normal");
          setTraceState("idle");
          return { success: false, inProgress: true };
        }
        if (errData?.code === "GENERATION_ATTEMPT_CLOSED" || errData?.refunded) {
          clearGenerationRequestKey("trace", project.id);
        }
        if (msg === "INSUFFICIENT_CREDITS") {
          setUserCredits(errData?.creditsRemaining ?? userCredits);
          onNoCredits?.(creditCost);
          setTraceState("idle");
          return;
        }
        setNodeErrors(prev => ({ ...prev, step1: {
          message: msg, code: errData?.code, reference: errData?.reference,
          refunded: errData?.refunded, refundedClaws: errData?.refundedClaws, refundPending: errData?.refundPending,
        } }));
        const stepError = new Error(msg);
        stepError.code = errData?.code;
        stepError.serverRefunded = Boolean(errData?.refunded);
        stepError.skipRefund = errData?.charged === false || errData?.refundPending === true ||
          ["BILLING_VERIFICATION_FAILED", "INVALID_SOURCE_IMAGE"].includes(errData?.code);
        throw stepError;
      }

      const data1 = await safeJson(res1, "Trace step 1 failed");
      let savedExtractUrl = data1.fileUrl;
      if (!data1.persisted) {
        logToConsole("[Step 1.5] Saving extracted image...", "normal");
        const save1 = await fetch("/api/save-asset", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authToken ? { "Authorization": `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({ projectId: project.id, step: 1, fileUrl: data1.fileUrl, mimeType: data1.mimeType }),
        });
        const saveData1 = await safeJson(save1, "Failed to save image");
        if (!save1.ok) throw new Error(saveData1.error || "Failed to save image");
        savedExtractUrl = saveData1.url;
      }
      clearGenerationRequestKey("trace", project.id);

      setProject(prev => ({ ...prev, generated_image_url: savedExtractUrl, sourceSides: data1.sourceSides }));
      hasSavedExtract = true;
      logToConsole("[Success] Image Extracted by DesaynVision™!", "success");
      } else {
        clearConsole("[Step 2] Resuming from your saved Flat Extract — no new extraction charge.");
      }

      // ─── Step 2: Upscale ─────────────────────────────────────────────
      setTraceState("step2");
      logToConsole("[Step 2] Preparing artwork for SVG…", "normal");

      const res2 = await fetch("/api/trace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken ? { "Authorization": `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ projectId: project.id, step: 2, svgEngine }),
      });

      if (!res2.ok) {
        const errData = await safeJson(res2, res2.status === 504 ? "504 Timeout" : `Server Error ${res2.status}`);
        const msg = getTraceErrorMessage(res2, errData);
        setNodeErrors(prev => ({ ...prev, step2: msg }));
        throw new Error(msg);
      }

      const data2 = await safeJson(res2, "Trace step 2 failed");
      let persistedUpscaledUrl = data2.fileUrl;

      // New Step 2 responses are already persisted to project-owned R2 storage.
      // Keep the fallback for an older deployment or an in-flight response that
      // still returns a temporary provider URL during a rolling deploy.
      if (!data2.persisted) {
        logToConsole("[Step 2.5] Saving upscaled image...", "normal");
        const save2 = await fetch("/api/save-asset", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authToken ? { "Authorization": `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({ projectId: project.id, step: 2, fileUrl: data2.fileUrl, mimeType: data2.mimeType }),
        });
        const saveData2 = await safeJson(save2, "Failed to save upscaled image");
        if (!save2.ok) throw new Error(saveData2.error || "Failed to save upscaled image");
        persistedUpscaledUrl = saveData2.url;
      }

      setProject(prev => ({ ...prev, upscaled_image_url: persistedUpscaledUrl }));
      logToConsole(data2.processingMode === "native"
        ? "[Step 2] Original resolution retained. Continuing to SVG."
        : "[Success] Upscale Complete!", "success");
      } else {
        clearConsole("[Step 3] Retrying SVG from your saved HD image...");
      }

      // ─── Step 3: Vectorize ───────────────────────────────────────────
      reachedStep3 = true;
      setTraceState("step3");
      logToConsole(
        isPrecisionSvg
          ? "[Step 3] Vectorizing with Precision SVG Engine..."
          : "[Step 3] Vectorizing with TrueVector™ Core...",
        "normal"
      );

      const precisionRequestKey = isPrecisionSvg ? getOrCreateGenerationRequestKey("precision-svg", project.id) : undefined;
      const res3 = await fetch("/api/trace-step3", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken ? { "Authorization": `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ projectId: project.id, colors: vectorColors, svgEngine, requestKey: precisionRequestKey }),
      });

      if (!res3.ok) {
        const errData = await safeJson(res3, res3.status === 504 ? "504 Timeout" : `Server Error ${res3.status}`);
        const msg = getTraceErrorMessage(res3, errData);
        if (errData?.code === "GENERATION_ATTEMPT_CLOSED" || errData?.refunded) clearGenerationRequestKey("precision-svg", project.id);
        setNodeErrors(prev => ({ ...prev, step3: msg }));
        const stepError = new Error(msg);
        stepError.step3Retryable = Boolean(errData?.retryable);
        throw stepError;
      }

      const data3 = await safeJson(res3, "Trace step 3 failed");
      if (isPrecisionSvg) clearGenerationRequestKey("precision-svg", project.id);
      setProject(prev => ({
        ...prev,
        svg_url: data3.svg_url,
      }));
      if (data3.warning) {
        logToConsole(`[System] ${data3.warning}`, "normal");
      }
      logToConsole("[Success] Vectorization Complete!", "success");
      analytics.traceCompleted({
        project_id: project.id,
        trace_type: project.trace_type,
        vector_colors: vectorColors,
      });

      setTraceState("idle");
      return {
        success: true,
        svgUrl: data3.svg_url,
      };

    } catch (error) {
      setTraceState("idle");

      const isTimeout = isTraceTimeoutError(error);

      // Legacy safety net only. New idempotent attempts are refunded by the
      // failing server route, so calling /api/refund again would be redundant.
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
          if (!reachedStep3 && !hasSavedExtract) {
            if (!error.serverRefunded && !error.skipRefund) {
              const refundRes = await fetch("/api/refund", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "Authorization": `Bearer ${session.access_token}`,
                },
                body: JSON.stringify({ projectId: project.id }),
              });
              const refundData = await safeJson(refundRes, "Refund request failed");
              if (refundData.success) {
                logToConsole("[System] Generation failed. Charged claws were restored.", "success");
              }
            } else if (error.serverRefunded) {
              logToConsole("[System] Generation failed. Charged claws were restored.", "success");
            }
          }

          const { data: profile } = await supabase
            .from("profiles")
            .select("credits")
            .eq("id", session.user.id)
            .single();
          if (profile) setUserCredits(profile.credits);
        }
      } catch {
        // Refund request failed silently — backend auto-refund should cover it
      }

      const displayMsg = reachedStep3
        ? error.message
        : isTimeout
        ? "We could not confirm completion before the request timed out. Your saved work is still available. Check your balance and resume from this project."
        : error.message;

      if (!isTimeout && !isExpectedTraceError(error) && !error.step3Retryable) {
        // Only surface unexpected errors to the dev overlay, not known
        // operational states like provider downtime, rate limits, or sessions.
        console.error("[Trace Error]", error);
        analytics.error(error, {
          area: "trace_execution",
          project_id: project.id,
          trace_type: project.trace_type,
          timeout: false,
        });
      } else {
        analytics.tracingFunnelStep({
          step: isTimeout ? "trace_timeout" : error.code === AI_CONTENT_BLOCKED || error.code === GARMENT_MODERATION_PAUSED
            ? "trace_content_blocked" : "trace_request_rejected",
          project_id: project.id,
          trace_type: project.trace_type,
        });
      }

      logToConsole(`[Error] ${displayMsg}`, "error");
      setTraceState("idle");
      return { success: false };
    } finally {
      // Release on every exit path — success, error, and the
      // INSUFFICIENT_CREDITS early return inside the try above.
      isRunningRef.current = false;
    }
  }, [project, traceState, userCredits, setUserCredits, setProject, supabase, onNoCredits, logToConsole, clearConsole, clearTraceErrors]);

  return {
    traceState,
    nodeErrors,
    clearTraceErrors,
    consoleRef,
    logToConsole,
    clearConsole,
    handleExecuteTrace,
  };
}
