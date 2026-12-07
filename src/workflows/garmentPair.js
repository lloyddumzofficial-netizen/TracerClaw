import { sleep } from "workflow";

async function advanceSide(attemptId) {
  "use step";
  const { advanceGarmentPairSide } = await import("@/server/garmentPair");
  try {
    return await advanceGarmentPairSide(attemptId);
  } catch (error) {
    console.warn("[Garment pair] Processing will retry", { attemptId, code: error?.code || error?.name });
    return "pending";
  }
}

async function settleFailedSide(attemptId) {
  "use step";
  const { adminSupabase } = await import("@/lib/supabase");
  const { AI_CONTENT_BLOCKED } = await import("@/lib/traceProviderErrors");
  const { error } = await adminSupabase.from("generation_attempts").update({ error_code: "REFUND_PENDING" })
    .eq("id", attemptId).eq("status", "processing").or(`error_code.is.null,error_code.neq.${AI_CONTENT_BLOCKED}`);
  if (error) throw error;
  const { settleGarmentPairFailure } = await import("@/server/garmentPair");
  try {
    await settleGarmentPairFailure(attemptId);
  } catch (error) {
    console.warn("[Garment pair] Refund pending", { attemptId, code: error?.code || error?.name });
  }
}

async function startFinish(frontAttemptId, backAttemptId) {
  "use step";
  const { launchGarmentPairFinish } = await import("@/server/garmentPairFinishLauncher");
  await launchGarmentPairFinish(frontAttemptId, backAttemptId);
}

export async function processGarmentPair(frontAttemptId, backAttemptId) {
  "use workflow";
  for (const attemptId of [frontAttemptId, backAttemptId].filter(Boolean)) {
    let status;
    for (let poll = 0; poll < 180; poll++) {
      status = await advanceSide(attemptId);
      if (status !== "pending") break;
      await sleep("5 seconds");
    }
    if (status === "pending" || status === "unconfirmed") await settleFailedSide(attemptId);
  }
  await startFinish(frontAttemptId, backAttemptId);
}
