import { sleep } from "workflow";

async function finishStage(attemptId, stage) {
  "use step";
  const { finishGarmentSideStage } = await import("@/server/garmentPairFinish");
  return finishGarmentSideStage(attemptId, stage);
}

async function markFailed(attemptId) {
  "use step";
  const { markGarmentFinishFailed } = await import("@/server/garmentPairFinish");
  await markGarmentFinishFailed(attemptId);
}

async function finishWithRateLimitRetry(attemptId, stage) {
  for (let retry = 0; retry < 3; retry++) {
    const result = await finishStage(attemptId, stage);
    if (result !== "rate_limited") return result;
    if (retry < 2) await sleep("60 seconds");
  }
  await markFailed(attemptId);
  return false;
}

export async function processGarmentPairFinish(frontAttemptId, backAttemptId) {
  "use workflow";
  for (const attemptId of [frontAttemptId, backAttemptId].filter(Boolean)) {
    try {
      if (await finishWithRateLimitRetry(attemptId, "hd")) await finishWithRateLimitRetry(attemptId, "svg");
    } catch (error) {
      console.warn("[Garment pair] Finish paused", { attemptId, code: error?.code || error?.name });
      await markFailed(attemptId);
    }
  }
}
