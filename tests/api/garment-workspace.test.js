import { beforeEach, expect, it, vi } from "vitest";
import { POST as crop } from "@/app/api/crop/route";
import { POST as prepareSvg } from "@/app/api/svg-upload-url/route";

const { rest, sign } = vi.hoisted(() => ({ rest: vi.fn(), sign: vi.fn() }));
vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient("https://example.invalid", "test-key", { global: { fetch: rest } });
  return { adminSupabase: {
    auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) },
    from: table => db.from(table),
  } };
});
vi.mock("@/lib/cloudflare", () => ({ getUploadUrl: sign }));
vi.mock("@/lib/ssrf", () => ({ isAllowedStorageUrl: () => true, DEFAULT_MAX_SVG_BYTES: 10000 }));
vi.mock("@/lib/rateLimit", () => ({ enforceRateLimit: async () => ({ success: true }) }));

const request = body => new Request("http://localhost/api/test", {
  method: "POST", headers: { Authorization: "Bearer test" }, body: JSON.stringify(body),
});
const projectId = "garment";
const croppedImageUrl = "https://assets.test/users/owner/crop_2.jpg";
const expected = {
  original_image_url: "https://assets.test/users/owner/crop_1.jpg",
  generated_image_url: "https://assets.test/flat.png",
  upscaled_image_url: "https://assets.test/hd.png",
  svg_url: "https://assets.test/vector.svg",
};

beforeEach(() => vi.clearAllMocks());

it("rejects a stale crop atomically without clearing a newer failure or output", async () => {
  rest.mockResolvedValueOnce(Response.json([]));
  const response = await crop(request({ projectId, croppedImageUrl, expected }));
  expect(response.status).toBe(409);
  expect(rest).toHaveBeenCalledTimes(1);
  const [url, init] = rest.mock.calls[0];
  expect(init.method).toBe("PATCH");
  const filters = new URL(url).searchParams;
  for (const [key, value] of Object.entries({ id: projectId, user_id: "owner", ...expected })) {
    expect(filters.get(key)).toBe("eq." + value);
  }
});

it("allows the first crop and refunded crops while guarding against newly saved results", async () => {
  rest.mockResolvedValueOnce(Response.json([{ id: projectId }])).mockResolvedValueOnce(new Response(null, { status: 204 }));
  const response = await crop(request({ projectId, croppedImageUrl, expected: {
    ...expected, generated_image_url: null, upscaled_image_url: null, svg_url: null,
  } }));
  expect(response.status).toBe(200);
  const filters = new URL(rest.mock.calls[0][0]).searchParams;
  expect(filters.get("or")).toBe("(generated_image_url.is.null,generated_image_url.eq.REFUNDED)");
  expect(filters.get("upscaled_image_url")).toBe("is.null");
  expect(filters.get("svg_url")).toBe("is.null");
});

it("marks garment palette edits in the project path without changing other SVG uploads", async () => {
  sign.mockResolvedValue({ uploadUrl: "https://assets.test/upload" });
  for (const purpose of ["garment-palette", undefined]) {
    rest.mockResolvedValueOnce(Response.json({ id: projectId }));
    expect((await prepareSvg(request({ projectId, fileSize: 300, purpose }))).status).toBe(200);
  }
  expect(sign.mock.calls[0][0]).toMatch(/^projects\/garment\/palette\/vector_\d+\.svg$/);
  expect(sign.mock.calls[1][0]).toMatch(/^projects\/garment\/vector_\d+\.svg$/);
});
