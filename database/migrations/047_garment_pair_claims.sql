-- A paired workspace owns two independently billable garment runs.
ALTER TABLE public.projects ADD COLUMN garment_pair_role text
  CHECK (garment_pair_role IN ('pair', 'front', 'back'));

CREATE TABLE public.garment_pairs (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  front_project_id uuid NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
  back_project_id uuid NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
  front_attempt_id uuid NOT NULL REFERENCES public.generation_attempts(id) ON DELETE CASCADE,
  back_attempt_id uuid NOT NULL REFERENCES public.generation_attempts(id) ON DELETE CASCADE,
  workflow_run_id text,
  CHECK (project_id <> front_project_id AND project_id <> back_project_id AND front_project_id <> back_project_id)
);

ALTER TABLE public.garment_pairs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.garment_pairs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garment_pairs TO service_role;

CREATE FUNCTION public.claim_garment_pair(
  owner_id uuid,
  workspace_id uuid,
  front_crop text,
  back_crop text,
  request_key text,
  project_name text,
  prompt_mode text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  workspace public.projects%ROWTYPE;
  existing public.garment_pairs%ROWTYPE;
  balance integer;
  front_id uuid;
  back_id uuid;
  front_claim record;
  back_claim record;
BEGIN
  IF request_key IS NULL OR request_key !~ '^[A-Za-z0-9_-]{16,100}$'
    OR NULLIF(front_crop, '') IS NULL OR NULLIF(back_crop, '') IS NULL
    OR front_crop = back_crop OR prompt_mode IS NULL
    OR prompt_mode NOT IN ('ERASE_LOGOS', 'PRESERVE_LOGOS') THEN
    RETURN jsonb_build_object('status', 'invalid_request');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(workspace_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = workspace_id) THEN
    SELECT credits INTO balance FROM public.profiles WHERE id = owner_id FOR UPDATE;
    IF COALESCE(balance, 0) < 2 THEN
      RETURN jsonb_build_object('status', 'insufficient_credits');
    END IF;
    INSERT INTO public.projects (id, user_id, trace_type, ai_prompt, name, original_image_url, garment_pair_role)
    VALUES (workspace_id, owner_id, 'mockup', prompt_mode, project_name, front_crop, 'pair');
  END IF;

  SELECT * INTO workspace FROM public.projects
  WHERE id = workspace_id AND user_id = owner_id AND garment_pair_role = 'pair' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found'); END IF;

  SELECT * INTO existing FROM public.garment_pairs WHERE project_id = workspace_id;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'already_claimed', 'pair', to_jsonb(existing));
  END IF;

  SELECT credits INTO balance FROM public.profiles WHERE id = owner_id FOR UPDATE;
  IF COALESCE(balance, 0) < 2 THEN
    RETURN jsonb_build_object('status', 'insufficient_credits');
  END IF;

  INSERT INTO public.projects (user_id, trace_type, ai_prompt, name, original_image_url, created_at, garment_pair_role)
  VALUES (owner_id, 'mockup', workspace.ai_prompt, left(workspace.name, 94) || '-front', front_crop, workspace.created_at, 'front')
  RETURNING id INTO front_id;
  INSERT INTO public.projects (user_id, trace_type, ai_prompt, name, original_image_url, created_at, garment_pair_role)
  VALUES (owner_id, 'mockup', workspace.ai_prompt, left(workspace.name, 95) || '-back', back_crop, workspace.created_at, 'back')
  RETURNING id INTO back_id;

  SELECT * INTO front_claim FROM public.claim_generation_attempt(
    owner_id, front_id, 'garment_pair', request_key, 'Garment Extract (Front)', 1
  );
  SELECT * INTO back_claim FROM public.claim_generation_attempt(
    owner_id, back_id, 'garment_pair', request_key, 'Garment Extract (Back)', 1
  );
  IF front_claim.status IS DISTINCT FROM 'charged' OR back_claim.status IS DISTINCT FROM 'charged' THEN
    RAISE EXCEPTION 'Could not claim both garment attempts';
  END IF;

  INSERT INTO public.garment_pairs (project_id, front_project_id, back_project_id, front_attempt_id, back_attempt_id)
  VALUES (workspace_id, front_id, back_id, front_claim.attempt_id, back_claim.attempt_id)
  RETURNING * INTO existing;
  RETURN jsonb_build_object('status', 'charged', 'pair', to_jsonb(existing));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_garment_pair(uuid, uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_garment_pair(uuid, uuid, text, text, text, text, text) TO service_role;
NOTIFY pgrst, 'reload schema';
