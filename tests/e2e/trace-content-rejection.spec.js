import { expect, test } from "@playwright/test";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

for (const { code, status, message, settlement } of [
  { code: "AI_CONTENT_BLOCKED", status: 422, message: "The AI provider's automated content check stopped this generation. The Claw used for this attempt has been refunded.", settlement: { refunded: true } },
  { code: "AI_CONTENT_BLOCKED", status: 422, message: "The AI provider's automated content check stopped this generation. Your Claw refund is pending.", settlement: { refundPending: true, refunded: false } },
  { code: "GARMENT_MODERATION_PAUSED", status: 429, message: "Retries with this image are paused for a few minutes. No Claws were charged for this retry.", settlement: { charged: false } },
  { code: "PREVIOUS_CROP_DECLINED", status: 409, message: "Your previous crop was refunded. Your new crop has not been submitted yet. Run Auto-Trace to start.", settlement: { charged: false, refunded: true } },
  { code: "AI_PROVIDER_UNAVAILABLE", status: 503, message: "The AI provider couldn't complete this request right now. The Claw used for this attempt has been refunded.", settlement: { refunded: true } },
]) {
test(`${code} (${Object.keys(settlement)[0]}) explains the failure without a console exception or automatic retry`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const user = { id: "moderation-test-user", email: "moderation@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
  const reference = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const session = { access_token: `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated" })}.test`, refresh_token: "test-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  await page.addInitScript(({ key, value }) => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    localStorage.setItem("cookie_consent", "declined");
    localStorage.setItem("desaynclaw_crop_guide_dismissed", "1");
    document.cookie = `${key}=base64-${value}; path=/; SameSite=Lax`;
  }, { key: `sb-${reference}-auth-token`, value: encode(session) });
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: route.request().url().includes("/projects")
    ? { id: "moderation-test", name: "Moderation test", trace_type: "mockup", original_image_url: "https://rejection.test/crop_source.svg", generated_image_url: null }
    : { credits: 10 } }));
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><path fill="#404a52" d="M0 0h600v800H0z"/></svg>';
  await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/svg+xml", body: source }));
  await page.route("**/rejection.test/**", route => route.fulfill({ contentType: "image/svg+xml", body: source }));
  await page.route("**/api/integrations/status", route => route.fulfill({ json: { googleDrive: { connected: false } } }));
  let requests = 0, refundRequests = 0, uploads = 0;
  await page.route("**/api/trace", route => { requests++; return route.fulfill({ status, json: { error: message, code, retryable: false, reference: "fal-test-1", ...settlement } }); });
  const croppedImageUrl = "https://rejection.test/crop_again.jpg";
  await page.route("**/api/upload-url", route => {
    uploads++;
    return route.fulfill({ json: { uploadUrl: "https://rejection.test/upload", publicUrl: croppedImageUrl } });
  });
  await page.route("**/api/refund", route => { refundRequests++; return route.fulfill({ json: { success: true } }); });
  const exceptions = [];
  page.on("pageerror", error => exceptions.push(error.message));
  page.on("console", event => { if (event.type() === "error" && event.text().includes("[Trace Error]")) exceptions.push(event.text()); });
  await page.goto("/workspace/moderation-test");
  await page.getByRole('button', { name: 'Continue to crop', exact: true }).click();
  await page.getByRole("button", { name: "Close crop modal" }).click();
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  const run = page.getByRole("button", { name: /Run Auto-Trace/ });
  await run.click();
  const alert = page.locator(".canvas-area").getByRole("alert");
  if (code === "AI_PROVIDER_UNAVAILABLE" || code === "PREVIOUS_CROP_DECLINED") {
    await expect(alert).toContainText("We couldn't finish this step");
    await expect(alert).toContainText(message);
    await expect(alert.getByRole("button", { name: "Crop again" })).toHaveCount(0);
    await expect(run).toBeEnabled();
  } else {
    await expect(alert).toContainText("content check stopped this generation");
    await expect(alert).toContainText("Support reference: fal-test-1");
    await expect(run).toHaveCount(0);
    const review = page.getByRole("button", { name: "Review crop", exact: true });
    await expect(review).toBeEnabled();
    const settlementText = settlement.refunded ? "1 Claw refunded." : settlement.refundPending
      ? "Claw refund pending." : "No Claws were charged for this retry.";
    await expect(alert).toContainText(settlementText);
    await expect(alert.getByText("We couldn't finish this step", { exact: true })).toHaveCount(0);
    await alert.getByRole("button", { name: "Crop again" }).click();
    const editor = page.getByRole("dialog", { name: "Crop artwork" });
    await expect(editor.getByRole("button", { name: "Save crop" })).toBeVisible();
    const dimensions = editor.locator(".crop-source-meta span");
    await expect(dimensions).toHaveText("600 x 800 px");
    const picker = editor.locator('input[type="file"]');
    if (settlement.refunded || status === 429) {
      await picker.setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("invalid") });
      await expect(editor.getByRole("alert")).toContainText("Could not read this image");
      await expect(dimensions).toHaveText("600 x 800 px");
      const chooser = page.waitForEvent("filechooser");
      await editor.getByRole("button", { name: "Choose another image" }).click();
      await (await chooser).setFiles("public/crop-guide-front.webp");
      await expect(dimensions).toHaveText("720 x 720 px");
      await expect(editor.getByRole("alert")).toHaveCount(0);
      expect(uploads).toBe(0);
    }
    if (settlement.refunded) {
      await page.route("https://rejection.test/upload", route => route.fulfill({ status: 200, body: "" }));
      await page.route("**/api/crop", route => {
        expect(route.request().postDataJSON()).toEqual({
          projectId: "moderation-test", croppedImageUrl,
          expected: { original_image_url: "https://rejection.test/crop_source.svg", generated_image_url: null, upscaled_image_url: null, svg_url: null },
        });
        return route.fulfill({ json: { success: true } });
      });
      const sourceImage = editor.getByAltText("Crop source", { exact: true });
      await expect.poll(() => sourceImage.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
      const { x, y, width, height } = await sourceImage.boundingBox();
      await page.mouse.move(x + width * .25, y + height * .25);
      await page.mouse.down();
      await page.mouse.move(x + width * .65, y + height * .65, { steps: 12 });
      await page.mouse.up();
      await expect(editor.locator(".ReactCrop__crop-selection")).toBeVisible();
      await editor.getByRole("button", { name: "Save crop" }).click();
      await expect(alert.getByRole("button", { name: "Crop again" })).toHaveCount(0);
      await expect(run).toBeEnabled();
      expect(uploads).toBe(1);
    } else {
      await editor.getByRole("button", { name: "Close crop modal" }).click();
      await expect(alert.getByRole("button", { name: "Crop again" })).toBeVisible();
      await review.click();
      await expect(dimensions).toHaveText("600 x 800 px");
      await editor.getByRole("button", { name: "Close crop modal" }).click();
      expect(uploads).toBe(0);
    }
  }
  expect(requests).toBe(1);
  expect(refundRequests).toBe(0);
  expect(exceptions).toEqual([]);
});
}
