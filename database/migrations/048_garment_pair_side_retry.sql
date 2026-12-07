ALTER TABLE public.garment_pairs
  ADD COLUMN front_retry_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN back_retry_pending boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.claim_garment_pair_side_retry(
  owner_id uuid, workspace_id uuid, retry_side text, failed_attempt_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  pair_row public.garment_pairs%ROWTYPE;
  current_attempt public.generation_attempts%ROWTYPE;
  side_project_id uuid;
  current_attempt_id uuid;
  retry_key text := 'retry-' || failed_attempt_id::text;
  claim record;
BEGIN
  IF retry_side IS NULL OR retry_side NOT IN ('front', 'back') OR failed_attempt_id IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_request');
  END IF;

  SELECT pair.* INTO pair_row FROM public.garment_pairs AS pair
    JOIN public.projects AS workspace ON workspace.id = pair.project_id
    WHERE pair.project_id = workspace_id AND workspace.user_id = owner_id
      AND workspace.created_at > now() - interval '3 days'
    FOR UPDATE OF pair;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found'); END IF;

  side_project_id := CASE retry_side WHEN 'front' THEN pair_row.front_project_id ELSE pair_row.back_project_id END;
  current_attempt_id := CASE retry_side WHEN 'front' THEN pair_row.front_attempt_id ELSE pair_row.back_attempt_id END;
  SELECT * INTO current_attempt FROM public.generation_attempts
    WHERE id = current_attempt_id AND project_id = side_project_id
      AND user_id = owner_id AND operation = 'garment_pair';
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  IF current_attempt.request_key = retry_key THEN
    RETURN jsonb_build_object('status', 'already_claimed', 'pair', to_jsonb(pair_row));
  END IF;
  IF current_attempt.id <> failed_attempt_id OR current_attempt.status <> 'refunded'
    OR pair_row.workflow_run_id IS NULL THEN
    RETURN jsonb_build_object('status', 'not_retryable');
  END IF;

  PERFORM 1 FROM public.projects WHERE id = side_project_id AND user_id = owner_id
    AND NULLIF(original_image_url, '') IS NOT NULL
    AND (generated_image_url IS NULL OR generated_image_url = 'REFUNDED')
    FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_retryable'); END IF;

  SELECT * INTO claim FROM public.claim_generation_attempt(
    owner_id, side_project_id, 'garment_pair', retry_key, 'Garment Extract Retry (' || initcap(retry_side) || ')', 1
  );
  IF claim.status = 'insufficient_credits' THEN
    RETURN jsonb_build_object('status', claim.status);
  END IF;
  IF claim.status IS DISTINCT FROM 'charged' THEN RAISE EXCEPTION 'Could not claim garment side retry'; END IF;

  UPDATE public.projects SET generated_image_url = NULL WHERE id = side_project_id AND generated_image_url = 'REFUNDED';
  IF retry_side = 'front' THEN
    UPDATE public.garment_pairs SET front_attempt_id = claim.attempt_id, front_retry_pending = true
      WHERE project_id = workspace_id RETURNING * INTO pair_row;
  ELSE
    UPDATE public.garment_pairs SET back_attempt_id = claim.attempt_id, back_retry_pending = true
      WHERE project_id = workspace_id RETURNING * INTO pair_row;
  END IF;
  RETURN jsonb_build_object('status', 'charged', 'pair', to_jsonb(pair_row));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_garment_pair_side_retry(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_garment_pair_side_retry(uuid, uuid, text, uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
