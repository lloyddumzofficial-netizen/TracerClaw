import { designJson } from "@/server/designExtract/request";
import { designResponse } from "@/server/designExtract/response";
import { requireDesignUser, designError } from "@/server/designExtract/access";
import { createProject, linkedGarmentDesign } from "@/server/designExtract/service";
import { adminSupabase as db } from "@/lib/supabase";
import { designRefineAvailable, isRefinementProject } from "@/server/designExtract/refinement";
import { isPublicDesignExtractEnabled } from "@/lib/designExtractReadiness";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request) {
  try {
    const params = new URL(request.url).searchParams;
    const scope = params.get("scope");
    if (scope === "availability") {
      const enabled = isPublicDesignExtractEnabled();
      return Response.json({ enabled }, { headers: { "Cache-Control": "no-store" } });
    }
    const user = await requireDesignUser(request);
    if (scope === "access") {
      const refinement = await designRefineAvailable();
      return await designResponse(refinement ? { enabled: true, refinement } : { enabled: true });
    }
    if (scope === "garment") {
      const sourceProjectId = params.get("sourceProjectId");
      if (!sourceProjectId) return Response.json({ error: "Garment project required" }, { status: 400 });
      const project = await linkedGarmentDesign(user.id, sourceProjectId);
      return Response.json({ projectId: project?.id ?? null }, { headers: { "Cache-Control": "no-store" } });
    }
    const offset = Number(params.get("offset") ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - 49) {
      return Response.json({ error: "Invalid project offset" }, { status: 400 });
    }
    const { data, error } = await db.from("design_extract_projects").select("id,created_at,expires_at,source_url,manifest").eq("user_id", user.id).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 49);
    if (error) throw error;
    const refinement = await designRefineAvailable();
    return await designResponse({ enabled: true, ...(refinement && { refinement }), projects: data.map(project => ({ id: project.id, created_at: project.created_at, expires_at: project.expires_at, original_image_url: project.source_url, thumbnail_url: project.manifest.dashboardThumbnail, width: project.manifest.width, height: project.manifest.height, trace_type: "design_extract", ...(isRefinementProject(project) && { workspaceMode: "refine" }), name: project.manifest?.name || "Untitled Design" })) });
  } catch (error) { return designError(error); }
}
export async function POST(request) {
  try {
    const user = await requireDesignUser(request, true);
    const body = await designJson(request);
    if (body.requestId !== undefined && (typeof body.requestId !== "string" ||
      !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(body.requestId))) {
      return Response.json({ error: "Invalid upload request ID." }, { status: 400 });
    }
    const projectName = typeof body.projectName === "string" ? body.projectName.trim().slice(0, 100).trimEnd() : "";
    const project = await createProject(user.id, body.imageUrl, body.sourceProjectId, await designRefineAvailable(), body.requestId, projectName);
    return await designResponse({ project }, { status: 201 });
  } catch (error) { return designError(error); }
}
