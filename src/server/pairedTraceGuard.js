import { adminSupabase } from "@/lib/supabase";

export async function isPairedFinishPending(project) {
  if (!["front", "back"].includes(project.garment_pair_role)) return false;
  const { data, error } = await adminSupabase.from("generation_attempts").select("error_code")
    .eq("project_id", project.id).eq("user_id", project.user_id)
    .eq("operation", "garment_pair").eq("status", "completed").maybeSingle();
  if (error) throw error;
  return Boolean(data && data.error_code !== "PAIR_FINISH_FAILED");
}
