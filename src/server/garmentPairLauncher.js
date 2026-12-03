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
  await Promise.all(data.map(launchGarmentPair));
}
