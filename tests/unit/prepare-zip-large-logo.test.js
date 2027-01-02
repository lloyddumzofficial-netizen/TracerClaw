import { beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import sharp from "sharp";

vi.mock("@/lib/supabase", () => ({
  adminSupabase: { auth: { getUser: vi.fn() }, from: vi.fn() },
}));
vi.mock("@/lib/cloudflare", () => ({ uploadToR2: vi.fn(), deleteFromR2: vi.fn() }));
vi.mock("@/lib/rateLimit", () => ({ enforceRateLimit: vi.fn(), getClientIp: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/ssrf", () => ({
  DEFAULT_MAX_IMAGE_BYTES: 15 * 1024 * 1024,
  DEFAULT_MAX_UPSCALED_IMAGE_BYTES: 120 * 1024 * 1024,
  DEFAULT_MAX_SVG_BYTES: 8 * 1024 * 1024,
  fetchWithSSRFProtection: vi.fn(),
  getAllowedStorageHosts: () => ["storage.example"],
  isOwnedStorageUrl: () => true,
}));

import { POST } from "@/app/api/prepare-zip/route";
import { adminSupabase } from "@/lib/supabase";
import { uploadToR2 } from "@/lib/cloudflare";
import { enforceRateLimit } from "@/lib/rateLimit";
import { fetchWithSSRFProtection } from "@/lib/ssrf";

const projectId = "23f9721e-16c6-4b74-83c2-125cf73dbe06";
const project = {
  id: projectId,
  user_id: "test-user",
  name: "Festival",
  trace_type: "logo",
  original_image_url: null,
  generated_image_url: `https://storage.example/projects/${projectId}/generated_flat_123.png`,
  upscaled_image_url: null,
  svg_url: null,
  zip_url: null,
  zip_signature: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  adminSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: "test-user" } }, error: null });
  adminSupabase.from.mockReturnValue({
    select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: project, error: null }) }) }) }),
    update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
  });
  enforceRateLimit.mockResolvedValue({ success: true });
  uploadToR2.mockResolvedValue(`https://storage.example/projects/${projectId}/zip_test.zip`);
  fetchWithSSRFProtection.mockResolvedValue({
    response: new Response("image", { headers: { "content-type": "image/png" } }),
    buffer: Buffer.from("image"),
  });
});

function request() {
  return new Request("https://desaynclaw.com/api/prepare-zip", {
    method: "POST",
    headers: { authorization: "Bearer test" },
    body: JSON.stringify({ projectId }),
  });
}

it("keeps the true reference type, native raster once and palette PNG at output size", async () => {
  const garment = { ...project, trace_type: "mockup", original_image_url: "https://storage.example/ref.png",
    upscaled_image_url: project.generated_image_url, svg_url: "https://storage.example/palette/vector_123.svg" };
  adminSupabase.from.mockReturnValueOnce({
    select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: garment }) }) }) }),
  });
  const create = { width: 80, height: 120, channels: 3, background: "#111315" };
  const jpeg = await sharp({ create }).jpeg().toBuffer();
  const flat = await sharp({ create }).png().toBuffer();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"><rect width="40" height="60" fill="#FFD700"/></svg>');
  for (const buffer of [jpeg, flat, svg]) fetchWithSSRFProtection.mockResolvedValueOnce({ response: { ok: true }, buffer });
  expect((await POST(request())).status).toBe(200);
  expect(fetchWithSSRFProtection).toHaveBeenCalledTimes(3);
  const zip = await JSZip.loadAsync(uploadToR2.mock.calls[0][0]);
  expect(Object.keys(zip.files).map(name => name.split("_").pop())).toEqual(["Reference.jpg", "DesaynVision.png", "Palette.svg", "Palette.png"]);
  const png = await zip.file("DesaynClaw_Festival_Palette.png").async("nodebuffer");
  expect(await sharp(png).metadata()).toMatchObject({ width: 80, height: 120, format: "png" });
  expect([...(await sharp(png).raw().toBuffer()).subarray(0, 3)]).toEqual([255, 215, 0]);
});

describe("ZIP export of saved logo extraction", () => {
  it("reads a large Flat Extract with the accepted logo limit", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(fetchWithSSRFProtection).toHaveBeenCalledWith(project.generated_image_url, expect.objectContaining({
      maxBytes: 120 * 1024 * 1024,
    }));
    expect(uploadToR2).toHaveBeenCalledTimes(1);
  });

  it("does not cache or deliver a ZIP missing its Flat Extract", async () => {
    fetchWithSSRFProtection.mockRejectedValue(new Error("Remote file is too large"));
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(uploadToR2).not.toHaveBeenCalled();
  });
});
