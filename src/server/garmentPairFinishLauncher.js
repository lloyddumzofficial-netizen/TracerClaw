import { start } from "workflow/api";
import { HookConflictError } from "workflow/errors";
import { processGarmentPairFinish } from "@/workflows/garmentPairFinish";

export async function launchGarmentPairFinish(frontAttemptId, backAttemptId) {
  try {
    await start(processGarmentPairFinish, [frontAttemptId, backAttemptId], {
      experimental_hook: { token: `garment-pair-finish:${frontAttemptId}:${backAttemptId}`, experimental_minRetention: "4 days" },
    });
  } catch (error) {
    if (!HookConflictError.is(error)) throw error;
  }
}
