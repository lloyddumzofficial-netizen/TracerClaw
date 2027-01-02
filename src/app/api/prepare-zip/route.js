import { NextResponse } from "next/server";
import JSZip from "jszip";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { adminSupabase } from "@/lib/supabase";
import { deleteFromR2, uploadToR2 } from "@/lib/cloudflare";
import { enforceRateLimit } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";
import { getFlatExtractMaxBytes } from "@/lib/traceAssetLimits";
import {
  DEFAULT_MAX_IMAGE_BYTES,
  DEFAULT_MAX_SVG_BYTES,
  DEFAULT_MAX_UPSCALED_IMAGE_BYTES,
  fetchWithSSRFProtection,
  getAllowedStorageHosts,
  isOwnedStorageUrl,
} from "@/lib/ssrf";

export const runtime = "nodejs";
export const maxDuration = 60;

function safeFileName(name) {
  return String(name || "Untitled_Design").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
}

function assetSignature(assets) {
  return createHash("sha256")
    .update(JSON.stringify({ version: 3, assets: assets.map(({ url, name }) => ({ url, name })) }))
    .digest("hex");
}

// Preserve the stored bytes, including any transparency and color profile.
// Old references and provider results can have a misleading URL suffix.
function rasterName(name, buffer) {
  const tag = buffer.toString("ascii", 0, 4);
  const ext = buffer[0] === 255 && buffer[1] === 216 ? "jpg"
    : tag.startsWith("GIF") ? "gif"
    : tag === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP" ? "webp"
    : buffer.toString("ascii", 4, 8) === "ftyp" ? "avif"
    : tag.startsWith("BM") ? "bmp"
    : tag.startsWith("II") || tag.startsWith("MM") ? "tiff" : "png";
  return name.replace(/\.png$/, "." + ext);
}

async function palettePng(svg, size) {
  // Render only self-contained vector artwork. Never resolve linked resources.
  const limitInputPixels = 32_000_000;
  if (!size?.width || !size.height || size.width * size.height > limitInputPixels ||
      /<!|<\s*(?:[\w-]+:)?(?:image|use|script|foreignObject|filter)\b|\b(?:href|src)\s*=|@|url\((?!#)|&#|\\/i.test(svg.toString("utf8"))) {
    throw new Error("Unsupported palette artwork");
  }
  const image = sharp(svg, { limitInputPixels });
  if ((await image.metadata()).format !== "svg") throw new Error("Expected vector artwork");
  return image.resize(size.width, size.height, { fit: "fill" }).png({ compressionLevel: 3 }).toBuffer();
}

export async function POST(request) {
  try {
    const authHeader = request.headers.get("authorization");
    if (!authHeader) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const { data: { user }, error: authError } = await adminSupabase.auth.getUser(token);
    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized: invalid session" }, { status: 401 });
    }

    const rateLimit = await enforceRateLimit({
      namespace: "api:prepare-zip:user",
      identifier: user.id,
      max: 6,
      window: "60 s",
      windowMs: 60_000,
    });
    if (!rateLimit.success) return rateLimit.response;

    const { projectId } = await request.json();
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const { data: project, error: projectError } = await adminSupabase
      .from("projects")
      .select("id, user_id, name, trace_type, original_image_url, generated_image_url, upscaled_image_url, svg_url, zip_url, zip_signature")
      .eq("id", projectId)
      .eq("user_id", user.id)
      .single();

    if (projectError || !project) {
      return NextResponse.json({ error: "Project not found or access denied" }, { status: 404 });
    }

    const baseName = safeFileName(project.name);
    const palette = /\/palette\/vector_\d+\.svg(?:[?#]|$)/.test(project.svg_url);
    const raster = project.upscaled_image_url || project.generated_image_url;
    const generatedLabel = project.trace_type === "pattern" ? "PatternRetrace" : "DesaynVision";
    const assets = [
      project.original_image_url && { url: project.original_image_url, name: `DesaynClaw_${baseName}_Reference.png`, maxBytes: DEFAULT_MAX_IMAGE_BYTES },
      project.generated_image_url && project.generated_image_url !== "REFUNDED" && {
        url: project.generated_image_url,
        name: `DesaynClaw_${baseName}_${generatedLabel}.png`,
        maxBytes: getFlatExtractMaxBytes(project.trace_type),
      },
      project.upscaled_image_url && project.upscaled_image_url !== project.generated_image_url && {
        url: project.upscaled_image_url,
        name: `DesaynClaw_${baseName}_Upscaled.png`,
        maxBytes: DEFAULT_MAX_UPSCALED_IMAGE_BYTES,
      },
      project.svg_url && {
        url: project.svg_url,
        name: `DesaynClaw_${baseName}_${palette ? "Palette" : "Vector"}.svg`,
        maxBytes: DEFAULT_MAX_SVG_BYTES,
      },
    ].filter(Boolean);

    if (assets.length === 0) {
      return NextResponse.json({ error: "No files available to zip" }, { status: 400 });
    }

    const signature = assetSignature(assets);
    if (project.zip_url && project.zip_signature === signature) {
      return NextResponse.json({
        success: true,
        cached: true,
        zipUrl: project.zip_url,
        fileName: `DesaynClaw_${baseName}_AllFiles.zip`,
      });
    }

    const zip = new JSZip();
    let addedFiles = 0;
    let size;

    for (const asset of assets) {
      if (!isOwnedStorageUrl(asset.url, { userId: user.id, projectId })) {
        logger.warn("[Prepare ZIP] Skipping unowned asset", { name: asset.name, projectId });
        continue;
      }

      try {
        const { response, buffer } = await fetchWithSSRFProtection(asset.url, {
          allowedHosts: getAllowedStorageHosts(),
          maxBytes: asset.maxBytes,
          allowedContentTypes: ["image/", "application/octet-stream"],
        });
        if (!response.ok) {
          logger.warn("[Prepare ZIP] Asset fetch failed", { name: asset.name, status: response.status, projectId });
          continue;
        }
        const vector = asset.name.endsWith(".svg");
        zip.file(vector ? asset.name : rasterName(asset.name, buffer), buffer);
        if (palette && !vector && asset.url === raster) size = await sharp(buffer).metadata().catch(() => null);
        if (palette && vector && raster) {
          try {
            zip.file(`DesaynClaw_${baseName}_Palette.png`, await palettePng(buffer, size));
          } catch {
            // A derived preview must never prevent downloading the saved originals.
            zip.file("Palette.txt", "The SVG contains your edited colors. For a PNG, open Compare artwork, select Palette and choose Download as PNG.");
          }
        }
        addedFiles++;
      } catch (error) {
        logger.warn("[Prepare ZIP] Asset processing failed", { name: asset.name, message: error?.message, projectId });
      }
    }

    if (addedFiles !== assets.length) {
      return NextResponse.json({ error: "Could not retrieve every saved file. Please retry the ZIP download." }, { status: 502 });
    }

    const zipBuffer = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
    const zipKey = `projects/${projectId}/zip_${signature.slice(0, 16)}.zip`;
    const zipUrl = await uploadToR2(zipBuffer, zipKey, "application/zip");

    const { error: updateError } = await adminSupabase
      .from("projects")
      .update({
        zip_url: zipUrl,
        zip_signature: signature,
        zip_generated_at: new Date().toISOString(),
      })
      .eq("id", projectId)
      .eq("user_id", user.id);

    if (updateError) {
      throw updateError;
    }

    if (project.zip_url && project.zip_url !== zipUrl) {
      await deleteFromR2(project.zip_url, { allowedPrefixes: [`projects/${projectId}/`] });
    }

    return NextResponse.json({
      success: true,
      cached: false,
      zipUrl,
      fileName: `DesaynClaw_${baseName}_AllFiles.zip`,
    });
  } catch (error) {
    logger.error("[Prepare ZIP] Request failed", error);
    return NextResponse.json({ error: "Failed to prepare ZIP" }, { status: 500 });
  }
}
