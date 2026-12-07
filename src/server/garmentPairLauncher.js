import { start } from "workflow/api";
import { HookConflictError } from "workflow/errors";
import { adminSupabase as db } from "@/lib/supabase";
import { processGarmentPair } from "@/workflows/garmentPair";

export async function launchGarmentPair(pair) {
  if (pair.workflow_run_id) return;
  let runId;
  try {
    const run = await start(processGarmentPair, [pair.front_attempt_id, pair.back_attempt_id], {
      experimental_hook: { token: `garment-pair:${pair.project_id}`, experimental_minRetention: "4 days" },
    });
    runId = run.runId;
  } catch (error) {
    if (!HookConflictError.is(error)) throw error;
    runId = error.conflictingRunId;
  }
  if (!runId) throw new Error("Workflow start could not be confirmed");
  const { error } = await db.from("garment_pairs").update({ workflow_run_id: runId }).eq("project_id", pair.project_id);
  if (error) throw error;
}

export async function recoverGarmentPairLaunches() {
  const { data, error } = await db.from("garment_pairs").select("*").is("workflow_run_id", null).limit(5);
  if (["42P01", "PGRST205"].includes(error?.code)) return;
  if (error) throw error;
  const retries = await db.from("garment_pairs").select("*").or("front_retry_pending.eq.true,back_retry_pending.eq.true").limit(5);
  if (retries.error && !["42703", "PGRST204"].includes(retries.error.code)) throw retries.error;
  await Promise.all([...data.map(launchGarmentPair), ...(retries.data || []).map(launchGarmentPairRetries)]);
}

export async function launchGarmentPairRetries(pair) {
  await Promise.all(["front", "back"].map(async side => {
    const pendingColumn = `${side}_retry_pending`;
    const attemptColumn = `${side}_attempt_id`;
    if (!pair[pendingColumn]) return;
    const attemptId = pair[attemptColumn];
    try {
      await start(processGarmentPair, [attemptId, null], {
        experimental_hook: { token: `garment-side-retry:${attemptId}`, experimental_minRetention: "4 days" },
      });
    } catch (error) {
      if (!HookConflictError.is(error)) throw error;
    }
    const { error } = await db.from("garment_pairs").update({ [pendingColumn]: false })
      .eq("project_id", pair.project_id).eq(attemptColumn, attemptId);
    if (error) throw error;
  }));
}
