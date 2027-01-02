import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonRequest, mockQuery } from "../helpers/routeTestUtils.js";
import { buildFlatTraceRequest } from "@/lib/flatTraceRequest";
import { getTraceResumePlan } from "@/lib/traceResume";
import { getTraceRequestDiagnostics } from "@/server/traceRequestDiagnostics";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), from: vi.fn(), subscribe: vi.fn(), claim: vi.fn(), refund: vi.fn(), metadata: vi.fn(),
  source: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ adminSupabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock("@/lib/rateLimit", () => ({ enforceRateLimit: async () => ({ success: true }) }));
vi.mock("@/server/billing", () => ({
  claimGenerationAttempt: mocks.claim, refundGenerationAttempt: mocks.refund,
  completeGenerationAttempt: vi.fn(), isGenerationAttemptStale: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/ssrf", () => ({
  DEFAULT_MAX_IMAGE_BYTES: 10_000, DEFAULT_MAX_UPSCALED_IMAGE_BYTES: 10_000,
  normalizeUserImageUrl: url => url, isOwnedStorageUrl: () => true,
  validateUrlForSSRF: async () => true,
  getAllowedStorageHosts: () => ["storage.example"], getAllowedProviderHosts: () => ["provider.example"],
  fetchWithSSRFProtection: async () => ({ response: { ok: true, headers: new Headers() }, buffer: mocks.source(), finalUrl: "https://storage.example/source.png" }),
}));
vi.mock("sharp", () => ({ default: () => ({ metadata: mocks.metadata }) }));
vi.mock("@fal-ai/client", () => ({ fal: { subscribe: mocks.subscribe } }));
vi.mock("@/lib/cloudflare", () => ({ uploadToR2: async () => "https://storage.example/upscaled.png" }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("FAL_KEY", "mock-key-no-provider-call");
  mocks.metadata.mockResolvedValue({ width: 800, height: 1200 });
  mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
  mocks.claim.mockResolvedValue({ mode: "idempotent", status: "charged", attempt_id: "attempt-1" });
  mocks.refund.mockResolvedValue({ status: "refunded" });
  mocks.source.mockReturnValue(Buffer.from("test source"));
  // Stop at the mocked provider boundary: no paid generation or output storage.
  mocks.subscribe.mockRejectedValue(new Error("Mock provider stopped after dispatch"));
});
afterEach(() => vi.unstubAllEnvs());

describe("garment smart upscale", () => {
  const url = "https://storage.example/generated_flat_1.png";
  const project = { id: "project-1", user_id: "user-1", trace_type: "mockup", generated_image_url: url, artwork_revision: 5 };
  async function run(svgEngine = "standard") {
    const query = mockQuery({ data: project });
    mocks.from.mockReturnValue(query);
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: project.id, step: 2, svgEngine }));
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.refund).not.toHaveBeenCalled();
    return { response, query };
  }

  it.each([[3072, "standard"], [4096, "precision"]])("reuses %i pixels for %s SVG", async (width, engine) => {
    mocks.metadata.mockResolvedValueOnce({ width, height: 2000, format: "png" });
    const { response, query } = await run(engine);
    expect(await response.json()).toMatchObject({ persisted: true, fileUrl: url, reason: "resolution-sufficient" });
    expect(query.eq).toHaveBeenCalledWith("artwork_revision", 5);
    expect(query.eq).toHaveBeenCalledWith("generated_image_url", url);
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });

  it("avoids sending large files to ESRGAN", async () => {
    mocks.source.mockReturnValueOnce(Buffer.alloc(10001));
    const { response } = await run();
    expect(await response.json()).toMatchObject({ persisted: true, fileUrl: url, reason: "large-input" });
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });

  it("uses ESRGAN and persists the HD result for smaller inputs", async () => {
    mocks.metadata.mockResolvedValueOnce({ width: 1024, height: 1024 });
    mocks.subscribe.mockResolvedValueOnce({ data: { image: { url: "https://provider.example/hd.png" } } });
    const { response, query } = await run();
    expect(mocks.subscribe).toHaveBeenCalledTimes(1);
    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({ upscaled_image_url: "https://storage.example/upscaled.png" }));
    expect(await response.json()).toMatchObject({ persisted: true, fileUrl: "https://storage.example/upscaled.png" });
  });

  it.each([
    { status: 413 },
    { status: 422, body: { detail: [{ type: "image_too_large" }] } },
    { status: 422, body: { detail: [{ msg: "Input image exceeds the maximum pixel count" }] } },
    { message: "Remote file is too large" },
  ])("persists the paid extraction as SVG input after a size rejection %j", async error => {
    mocks.metadata.mockResolvedValueOnce({ width: 2048, height: 2048, format: "png" });
    mocks.subscribe.mockRejectedValueOnce(error);
    const { response, query } = await run("precision");
    expect(mocks.subscribe).toHaveBeenCalledExactlyOnceWith("fal-ai/esrgan", expect.objectContaining({
      input: expect.objectContaining({ image_url: url, scale: 2.5 }),
    }));
    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({ upscaled_image_url: url, zip_url: null }));
    expect(await response.json()).toMatchObject({ persisted: true, fileUrl: url, processingMode: "native", reason: "upscale-size-limit" });
    expect(getTraceResumePlan({ ...project, upscaled_image_url: url }).resumeVectorization).toBe(true);
  });

  it.each([{ status: 422, body: { detail: [{ type: "content_policy_violation" }] } }, { status: 503 }])("surfaces unrelated failures %j", async error => {
    mocks.subscribe.mockRejectedValueOnce(error);
    const { response } = await run();
    expect(response.ok).toBe(false);
  });
});

describe("workspace model dispatch", () => {
  it.each([
    { locks: [{ x: .95, y: 0, width: .1, height: .5 }] },
    { locks: Array(6).fill({ x: 0, y: 0, width: .1, height: .1 }) },
    { locks: [], reference: { source: "invalid", rect: {} } },
  ])("rejects invalid accuracy options before a provider request", async accuracy => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup" } }));
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, sideExtension: 10, accuracy }));
    expect(response.status).toBe(400);
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });
  it.each([-5, 25, "15", null, 0.2])("rejects invalid side extension %j before charging", async sideExtension => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup" } }));
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, sideExtension }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ charged: false });
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });

  it.each([["1K", 1], ["2K", 2], ["4K", 2]])("charges the server price for %s and refunds the same attempt on failure", async (resolution, price) => {
    vi.stubEnv("NODE_ENV", "production");
    const sourceUrl = "https://storage.example/source.png";
    const request = { traceType: "mockup", aiPrompt: "PRESERVE_LOGOS", sourceUrl, metadata: { width: 800, height: 1200 } };
    const baseline = buildFlatTraceRequest(request);
    expect(baseline.input.resolution).toBe("1K");
    mocks.from.mockReturnValue(mockQuery({ data: {
      id: "project-1", user_id: "user-1", trace_type: request.traceType, ai_prompt: request.aiPrompt, original_image_url: sourceUrl,
    }, error: null }));
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, resolution, sideExtension: 20, chargeAmount: 0, requestKey: "resolution-test-key" }));
    expect(mocks.claim).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ chargeAmount: price }));
    expect(mocks.subscribe).toHaveBeenCalledExactlyOnceWith("google/nano-banana-3/edit", expect.objectContaining({ input: { ...baseline.input, resolution } }));
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ attemptId: "attempt-1" }));
    expect(await response.json()).toMatchObject({ refunded: true, refundedClaws: price });
    const project = { trace_type: "mockup" };
    expect(getTraceResumePlan(project, "standard", resolution).creditCost).toBe(price);
    expect(getTraceResumePlan(project, "precision", resolution).creditCost).toBe(price + 1);
    const saved = { ...project, generated_image_url: "saved.png" };
    expect(getTraceResumePlan(saved, "standard", resolution).creditCost).toBe(0);
    expect(getTraceResumePlan(saved, "precision", resolution).creditCost).toBe(1);
  });

  it.each(["8K", "constructor", null, ["4K"]].map(value => [value]))("rejects invalid resolution %j before charging", async resolution => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup" } }));
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, resolution }));
    expect(response.status).toBe(400);
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });

  it("does not use single-credit legacy billing for a multi-credit output", async () => {
    mocks.claim.mockResolvedValueOnce({ mode: "legacy" });
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png" } }));
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, resolution: "4K" }));
    expect(response.status).toBe(503);
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });

  it.each([
    [1024, 1024, 5.5],
    [768, 1344, 5.5],
    [512, 1024, 7.5],
    [512, 512, 8],
    [1536, 2048, 3],
  ])("maximizes garment upscale within the export budget for %sx%s", async (width, height, scale) => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", generated_image_url: "https://storage.example/generated.png" }, error: null }));
    mocks.metadata.mockResolvedValue({ width, height });
    const { POST } = await import("@/app/api/trace/route.js");
    await POST(jsonRequest({ projectId: "project-1", step: 2 }));
    expect(mocks.subscribe).toHaveBeenCalledExactlyOnceWith("fal-ai/esrgan", expect.objectContaining({
      input: expect.objectContaining({ model: "RealESRGAN_x4plus", scale, tile: 400, face: false, output_format: "png" }),
      abortSignal: expect.any(AbortSignal),
    }));
    expect(Math.max(width, height) * scale).toBeLessThanOrEqual(8192);
    expect(width * height * scale * scale).toBeLessThanOrEqual(32e6);
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it.each([{}, { data: { images: [] } }, { data: { images: [{}] } }])("refunds an unusable provider response without retrying", async result => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png" }, error: null }));
    mocks.subscribe.mockResolvedValue(result);
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "empty-output" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ refunded: true });
    expect(mocks.subscribe).toHaveBeenCalledOnce();
    expect(mocks.refund).toHaveBeenCalledOnce();
  });
  it("refunds corrupt output rather than saving it as a successful generation", async () => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png" }, error: null }));
    mocks.subscribe.mockResolvedValue({ data: { images: [{ url: "https://provider.example/output.png" }] } });
    mocks.metadata.mockResolvedValueOnce({ width: 800, height: 1200 }).mockRejectedValueOnce(new Error("Corrupt output"));
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "corrupt-output" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ refunded: true });
    expect(mocks.refund).toHaveBeenCalledOnce();
  });
  it("rejects an unreadable source before charging or calling the provider", async () => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png" }, error: null }));
    mocks.metadata.mockRejectedValueOnce(new Error("Invalid image"));
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "invalid-source" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_SOURCE_IMAGE", refunded: false });
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.subscribe).not.toHaveBeenCalled();
    expect(mocks.refund).not.toHaveBeenCalled();
  });
  it.each([
    { status: 429, message: "Rate limited" },
    { status: 503, message: "Provider unavailable" },
    { name: "TimeoutError", message: "The operation was aborted due to timeout" },
  ])("refunds a failed new attempt even when an older successful image exists: $message", async failure => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png", generated_image_url: "https://storage.example/old-output.png" }, error: null }));
    mocks.subscribe.mockRejectedValue(failure);
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "new-attempt" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "AI_PROVIDER_UNAVAILABLE", refunded: true, error: expect.stringContaining("Please wait a moment before trying again.") });
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ attemptId: "attempt-1" }));
    expect(mocks.subscribe).toHaveBeenCalledOnce();
  });
  it("returns a non-retryable content rejection and refunds the charged attempt", async () => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png" }, error: null }));
    mocks.subscribe.mockRejectedValue({ status: 422, requestId: "provider-reference-123", message: "Unprocessable Entity", body: { detail: [{ type: "content_policy_violation", categories: ["model_moderated"] }] } });
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "moderation-test" }));
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ code: "AI_CONTENT_BLOCKED", retryable: false, refunded: true,
      reference: "provider-reference-123", error: expect.stringContaining("Reference: provider-reference-123") });
    expect(body.error).toContain("automated content check");
    expect(body.error).toContain("Your workspace is still available.");
    expect(body.error).toContain("has been refunded");
    expect(mocks.refund).toHaveBeenCalledOnce();
    expect(mocks.subscribe).toHaveBeenCalledOnce();
  });
  it("does not claim a refund when the refund has not been confirmed", async () => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png" }, error: null }));
    mocks.subscribe.mockRejectedValue({ status: 422, body: { detail: [{ type: "content_policy_violation" }] } });
    mocks.refund.mockResolvedValue({ status: "failed" });
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "unconfirmed-refund" }));
    const body = await response.json();
    expect(body).toMatchObject({ refunded: false, refundPending: true });
    expect(body.error).not.toContain("has been refunded");
  });
  it("settles a previously declined attempt without submitting it again", async () => {
    const request = buildFlatTraceRequest({ traceType: "mockup", sourceUrl: "https://storage.example/source.png", metadata: { width: 800, height: 1200 } });
    const { requestFingerprint } = getTraceRequestDiagnostics({ ...request, sourceBuffer: mocks.source() });
    const errorCode = `AI_CONTENT_BLOCKED:${requestFingerprint}`;
    const attempts = mockQuery({ data: { error_code: errorCode, provider_request_id: "fal-pending-refund" } });
    attempts.limit.mockResolvedValue({ data: [{ status: "processing", error_code: errorCode, updated_at: new Date().toISOString() }] });
    const project = mockQuery({ data: { user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png" } });
    mocks.from.mockImplementation(table => table === "generation_attempts" ? attempts : project);
    mocks.claim.mockResolvedValue({ mode: "idempotent", status: "already_claimed", attempt_status: "processing", attempt_id: "attempt-1" });
    const { POST } = await import("@/app/api/trace/route.js");

    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "resume-refund-attempt" }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "AI_CONTENT_BLOCKED", refunded: true, error: expect.stringContaining("fal-pending-refund") });
    expect(mocks.subscribe).not.toHaveBeenCalled();
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ attemptId: "attempt-1", errorCode }));
  });
  it.each(["refunded", "failed"])("does not report an old rejection against a new crop while settling the old attempt (%s)", async status => {
    const errorCode = `AI_CONTENT_BLOCKED:${"a".repeat(64)}`;
    const attempts = mockQuery({ data: { error_code: errorCode, provider_request_id: "fal-pending-refund" } });
    const project = mockQuery({ data: { user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/new-crop.png" } });
    mocks.from.mockImplementation(table => table === "generation_attempts" ? attempts : project);
    mocks.claim.mockResolvedValue({ mode: "idempotent", status: "already_claimed", attempt_status: "processing", attempt_id: "attempt-1" });
    mocks.refund.mockResolvedValue({ status });
    const { POST } = await import("@/app/api/trace/route.js");
    const response = await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "resume-refund-attempt" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "PREVIOUS_CROP_DECLINED", charged: false, refunded: status === "refunded", refundPending: status !== "refunded",
      error: expect.stringContaining("Your new crop has not been submitted"),
    });
    expect(project.update).not.toHaveBeenCalled();
    expect(mocks.subscribe).not.toHaveBeenCalled();
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ attemptId: "attempt-1", errorCode }));
  });
  it("blocks an identical retry after the first decline before charging and permits a changed crop", async () => {
    const project = mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: "mockup", original_image_url: "https://storage.example/source.png" } });
    const attempts = mockQuery({ data: null });
    attempts.limit.mockResolvedValue({ data: [] });
    mocks.from.mockImplementation(table => table === "generation_attempts" ? attempts : project);
    mocks.subscribe.mockRejectedValue({ status: 422, requestId: "fal-ref-1", body: { detail: [{ type: "content_policy_violation" }] } });
    const { POST } = await import("@/app/api/trace/route.js");
    const run = requestKey => POST(jsonRequest({ projectId: "project-1", step: 1, requestKey }));

    expect((await run("first-moderation-attempt")).status).toBe(422);
    const { errorCode } = mocks.refund.mock.calls[0][0];
    expect(errorCode).toMatch(/^AI_CONTENT_BLOCKED:[a-f0-9]{64}$/);
    expect(attempts.update).toHaveBeenCalledWith(expect.objectContaining({ error_code: errorCode, provider_request_id: "fal-ref-1" }));
    const blocked = { status: "refunded", error_code: errorCode, provider_request_id: "fal-ref-1", updated_at: new Date().toISOString() };
    attempts.limit.mockResolvedValue({ data: [blocked] });
    const paused = await run("second-moderation-attempt");
    expect(attempts.limit).toHaveBeenLastCalledWith(1);
    expect(paused.status).toBe(429);
    expect(await paused.json()).toMatchObject({ code: "GARMENT_MODERATION_PAUSED", charged: false, reference: "fal-ref-1",
      retryAt: Date.parse(blocked.updated_at) + 600_000, retryable: false });
    expect(mocks.claim).toHaveBeenCalledOnce();
    expect(mocks.subscribe).toHaveBeenCalledOnce();
    expect(mocks.refund).toHaveBeenCalledOnce();

    mocks.source.mockReturnValue(Buffer.from("changed crop bytes"));
    expect((await run("changed-source-attempt")).status).toBe(422);
    expect(mocks.subscribe).toHaveBeenCalledTimes(2);
    expect(mocks.refund.mock.lastCall[0].errorCode).not.toBe(errorCode);
  });
  it.each([
    ["mockup", "PRESERVE_LOGOS", "google/nano-banana-3/edit", "1K"],
    ["mockup", "ERASE_LOGOS", "google/nano-banana-3/edit", "1K"],
    ["mockup", null, "google/nano-banana-3/edit", "1K"],
    ["logo", "LOGO_FLATTEN", "fal-ai/nano-banana-pro/edit", "4K"],
    ["pattern", "PATTERN_PRESERVE", "fal-ai/nano-banana-pro/edit", "4K"],
  ])("routes %s / %s to %s at %s", async (traceType, mode, model, resolution) => {
    mocks.from.mockReturnValue(mockQuery({ data: { id: "project-1", user_id: "user-1", trace_type: traceType, ai_prompt: mode, original_image_url: "https://storage.example/source.png" }, error: null }));
    const { POST } = await import("@/app/api/trace/route.js");
    await POST(jsonRequest({ projectId: "project-1", step: 1, requestKey: "test-request" }));
    expect(mocks.subscribe).toHaveBeenCalledExactlyOnceWith(model, expect.objectContaining({
      input: expect.objectContaining({ resolution, num_images: 1, output_format: "png", enable_web_search: false, image_urls: ["https://storage.example/source.png"], prompt: expect.any(String), system_prompt: expect.any(String) }),
      abortSignal: expect.any(AbortSignal),
    }));
  });
});
