import { describe, expect, it } from "vitest";
import { getTraceProviderFailure } from "../../src/lib/traceProviderErrors";

describe("trace provider failure diagnostics", () => {
  it("recognizes model moderation without retaining private provider input", () => {
    const result = getTraceProviderFailure({
      requestId: "01a1bb41-2244-7ab3-a4df-1fb88bb2acbd",
      body: { detail: [{
        type: "content_policy_violation", categories: ["model_moderated"],
        input: { prompt: "PRIVATE_PROMPT", image_urls: ["PRIVATE_IMAGE_URL"] },
      }] },
    });
    expect(result).toEqual({
      contentBlocked: true, types: ["content_policy_violation"],
      categories: ["model_moderated"], requestId: "01a1bb41-2244-7ab3-a4df-1fb88bb2acbd",
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
  });

  it("does not treat schema validation as content moderation", () => {
    expect(getTraceProviderFailure({ body: { detail: [{ type: "enum", categories: [] }] } }).contentBlocked).toBe(false);
  });

  it("retains only recognized field names and image indexes when fal identifies checked inputs", () => {
    const failure = getTraceProviderFailure({ body: { detail: [
      { type: "content_policy_violation", loc: ["body", "image_urls", 0], input: "PRIVATE_URL" },
      { type: "content_policy_violation", loc: ["body", "prompt"] },
      { type: "content_policy_violation", loc: ["body", "PRIVATE_FIELD"] },
      { type: "enum", loc: ["body", "system_prompt"] },
    ] } });
    expect(failure.checkedFields).toEqual(["image_urls[0]", "prompt"]);
    expect(JSON.stringify(failure)).not.toContain("PRIVATE");
  });

  it("reads an explicit content check failure from a completed queue status", () => {
    expect(getTraceProviderFailure({ status: "COMPLETED", error_type: "content_policy_violation", request_id: "queue-id" }))
      .toMatchObject({ contentBlocked: true, requestId: "queue-id" });
    expect(getTraceProviderFailure({ status: "COMPLETED", error_type: "internal_server_error", error: "content_policy_violation" }).contentBlocked).toBe(false);
  });

  it.each([undefined, {}, { body: { detail: "Unprocessable Entity" } }, { body: { detail: [null, { categories: "invalid" }] } }])("handles unstructured errors safely", error => {
    expect(getTraceProviderFailure(error).contentBlocked).toBe(false);
  });
});
