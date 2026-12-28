import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loadEnvConfig } from "@next/env";
import sharp from "sharp";

loadEnvConfig(process.cwd());
const assetHost = "https://image-tool.test";
const user = { id: "image-tool-test-user", email: "image-tool@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };

async function setup(page, { completed = false, credits = 16 } = {}) {
  await page.setViewportSize({ width: 1800, height: 1000 });
  const reference = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  const tokenPart = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${tokenPart({ alg: "HS256", typ: "JWT" })}.${tokenPart({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated" })}.test-signature`;
  const session = { access_token: token, refresh_token: "test-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  await page.addInitScript(({ cookie, session }) => {
    localStorage.setItem("cookie_consent", "declined");
    document.cookie = `${cookie}=base64-${session}; path=/; SameSite=Lax`;
  }, { cookie: `sb-${reference}-auth-token`, session: Buffer.from(JSON.stringify(session)).toString("base64url") });

  const cutout = await readFile("public/tool-agent-cutouts/yellow-v2/04-bg-remover-agent.png");
  const source = await sharp(cutout).flatten({ background: "#dce0dc" }).png().toBuffer();
  const project = { id: "bg-ui-test", name: "Cora sample", trace_type: "bg_remover", original_image_url: `${assetHost}/source.png`, generated_image_url: completed ? `${assetHost}/cutout.png` : null };
  const requests = { uploads: [], removals: [], storage: 0 };
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => {
    const url = route.request().url();
    return route.fulfill({ json: url.includes("trace_type=eq.upscale") ? [] : url.includes("/projects") ? project : url.includes("/profiles") ? { credits } : [] });
  });
  await page.route(`${assetHost}/**`, route => {
    if (route.request().method() === "PUT") { requests.storage++; return route.fulfill({ status: 200, body: "" }); }
    return route.fulfill({ contentType: "image/png", body: route.request().url().endsWith("cutout.png") ? cutout : source });
  });
  await page.route("**/api/upload-url", route => route.fulfill({ json: { uploadUrl: `${assetHost}/upload`, publicUrl: `${assetHost}/source.png` } }));
  await page.route("**/api/upload", route => {
    requests.uploads.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true, projectId: project.id } });
  });
  await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/png", body: cutout }));
  await page.route("**/api/public-stats", route => route.fulfill({ json: { success: true, totalUsers: 1, completedExtractions: 1, reviewCount: 0, avatars: [] } }));
  await page.route("**/api/upscale?balance=1", route => route.fulfill({ json: { balance: credits } }));
  return { source, project, requests };
}

test("background remover uses the shared onboarding, split workspace, processing and export UI", async ({ page }) => {
  const fixture = await setup(page);
  let finish;
  const processing = new Promise(resolve => { finish = resolve; });
  await page.route("**/api/remove-bg", async route => {
    fixture.requests.removals.push(route.request().postDataJSON());
    await processing;
    await route.fulfill({ json: { transparent_image_url: `${assetHost}/cutout.png` } });
  });
  await page.goto("/bg-remover");
  await expect(page.getByRole("heading", { name: /Keep the subject\.\s*Remove the rest\./ })).toBeVisible();
  await expect(page.getByAltText("DesaynClaw emblem cutout sample")).toBeVisible();
  await expect(page.getByText("20MB", { exact: false })).toBeVisible();
  await page.screenshot({ path: "scratch/bg-remover-entry.png" });
  await page.locator('input[type="file"]').setInputFiles({ name: "Cora source.png", mimeType: "image/png", buffer: fixture.source });
  await expect(page).toHaveURL(/\/bg-remover\/bg-ui-test$/);
  expect(fixture.requests.storage).toBe(1);
  expect(fixture.requests.uploads[0]).toMatchObject({ traceType: "bg_remover", imageUrl: `${assetHost}/source.png` });
  const panel = page.getByRole("complementary", { name: "Background Removal Settings", exact: true });
  await expect(panel.locator("strong").filter({ hasText: /^Transparent cutout$/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Download Transparent PNG" })).toBeDisabled();
  await panel.getByRole("button", { name: "Close settings panel" }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Open Background Removal Settings" }).click();
  await expect(panel.getByRole("button", { name: "Close settings panel" })).toBeFocused();
  await expect(page.getByText("1. Remove Background", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Remove background", exact: true }).click();
  await expect(page.getByText("Stage 1 of 1", { exact: false })).toBeVisible();
  expect(fixture.requests.removals[0]).toMatchObject({ projectId: "bg-ui-test", keepOriginal: true });
  expect(fixture.requests.removals[0].requestKey).toBeTruthy();
  finish();
  await expect(page.getByAltText("Artwork with transparent background")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Download Transparent PNG" })).toBeEnabled();
  await expect(page.locator(".studio-credit-pill > span")).toHaveText("15");
  await panel.getByRole("button", { name: "Light", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(page.getByRole("status", { name: "Zoom 125 percent" })).toHaveText("125%");
  await page.getByRole("button", { name: "Fit artwork to canvas" }).click();
  await page.screenshot({ path: "scratch/bg-remover-workspace.png" });
  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Download Transparent PNG" }).click();
  expect((await download).suggestedFilename()).toContain("Transparent.png");
  await panel.getByRole("button", { name: /New Image/i }).click();
  await expect(page).toHaveURL(/\/bg-remover$/);
  await expect(page.getByRole("button", { name: "Browse image" })).toBeVisible();
});

test("failed removal retains the source and can be retried; completed projects restore transparently", async ({ page }) => {
  await setup(page);
  let attempts = 0;
  await page.route("**/api/remove-bg", route => {
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 500, json: { error: "Cutout failed. Please retry." } })
      : route.fulfill({ json: { transparent_image_url: `${assetHost}/cutout.png` } });
  });
  await page.goto("/bg-remover/bg-ui-test");
  await page.getByRole("button", { name: "Remove background", exact: true }).last().click();
  await expect(page.getByText("Cutout failed. Please retry.", { exact: true })).toBeVisible();
  await expect(page.getByAltText("Original uploaded artwork")).toBeVisible();
  await page.getByRole("button", { name: "Try background removal again" }).click();
  await expect(page.getByAltText("Artwork with transparent background")).toBeVisible();
  expect(attempts).toBe(2);
});

test("completed background removal fits shorter screens and preserves the correct agent", async ({ page }) => {
  await setup(page, { completed: true });
  await page.setViewportSize({ width: 1366, height: 650 });
  await page.goto("/bg-remover/bg-ui-test");
  const panel = page.getByRole("complementary", { name: "Background Removal Settings", exact: true });
  await expect(panel.getByText("Cora", { exact: true })).toBeVisible();
  await expect(page.getByAltText("Artwork with transparent background")).toBeVisible();
  const bounds = await panel.evaluate(el => {
    const card = el.querySelector('[aria-label="Cora, your cutout agent"]');
    const footer = el.querySelector("footer");
    const cardBounds = card.getBoundingClientRect();
    return { cardFits: cardBounds.bottom <= footer.getBoundingClientRect().top && cardBounds.height >= 80, scrolls: el.scrollHeight > el.clientHeight };
  });
  expect(bounds).toEqual({ cardFits: true, scrolls: false });
  await expect(panel.getByText(/6×|Luma|Upscale/)).toHaveCount(0);
  await page.screenshot({ path: "scratch/bg-remover-short-screen.png" });
});

test("background remover entry retains the desktop guard", async ({ page, context }) => {
  await setup(page);
  const device = await context.newCDPSession(page);
  await device.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/bg-remover");
  await expect(page).toHaveURL(url => url.pathname === "/");
  await expect(page.getByRole("button", { name: "Browse image" })).toHaveCount(0);
});

test("Image Upscaler shows both credit costs and submits the selected resolution", async ({ page }) => {
  const fixture = await setup(page);
  let submitted;
  await page.route("**/api/upscale", async route => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { success: true, requestId: "pilot-ui-job", projectId: "upscale-test" } });
  });
  await page.route("**/api/upscale?projectId=*", route => route.fulfill({ json: { success: true, status: "COMPLETED", upscaledUrl: `${assetHost}/cutout.png` } }));
  await page.goto("/upscale");
  await expect(page.getByRole("heading", { name: "Upscale your image" })).toBeVisible();
  const tiers = page.getByRole("region", { name: "Output resolution" });
  await expect(tiers.getByText("Choose after upload")).toBeVisible();
  await expect(tiers.getByRole("definition")).toHaveText(["1 credit", "2 credits"]);
  const smallSource = await sharp(fixture.source).resize({ width: 1200 }).png().toBuffer();
  await page.locator('input[type="file"]').setInputFiles({ name: "source.png", mimeType: "image/png", buffer: smallSource });
  await expect(page.getByText("Upscale preview")).toBeVisible();
  const canvasSurfaces = page.locator('[class*="canvasSurface"]');
  await expect(canvasSurfaces).toHaveCount(2);
  for (const surface of await canvasSurfaces.all()) {
    await expect(surface).toHaveCSS("background-color", "rgb(17, 19, 21)");
    await expect(surface).toHaveCSS("background-size", "24px 24px");
    await expect(surface).toHaveCSS("background-image", /radial-gradient\(circle, rgba\(244, 244, 241, 0\.08\) 0px, rgba\(244, 244, 241, 0\.08\) 0\.75px, .*0\.9px\)/);
  }
  const panel = page.getByRole("complementary", { name: "Image Upscale Settings", exact: true });
  await expect(panel.getByRole("button", { name: "Upscale to 2K · 1 credit", exact: true })).toBeEnabled();
  await expect(panel.getByRole("button", { name: "Download Upscaled PNG" })).toBeDisabled();
  await expect(panel.getByText("Cora", { exact: true })).toHaveCount(0);
  await expect(panel.getByRole("radio", { name: /2K.*1 credit/ })).toBeChecked();
  await panel.getByRole("radio", { name: /4K.*2 credits/ }).check();
  await panel.getByRole("button", { name: "Upscale to 4K · 2 credits", exact: true }).click();
  await expect(page.getByAltText("Upscaled artwork", { exact: true })).toBeVisible();
  expect(submitted.resolution).toBe("4K");
  await expect(panel.getByRole("button", { name: "Download Upscaled PNG" })).toBeEnabled();
  await expect(page.getByText("Rate this generation", { exact: false })).toHaveCount(0);
});

test("upscale controls fit laptop and desktop screens with zero credits", async ({ page }) => {
  await setup(page, { credits: 0 });
  await page.goto("/upscale");
  const slider = page.getByRole("slider", { name: /Compare sample/ });
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("51");
  const sizes = [[1920, 960], [1366, 768], [1024, 600]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect(page.getByRole("button", { name: "Browse image" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("link", { name: "Background Remover" })).toBeInViewport({ ratio: 1 });
    const upload = await page.getByRole("region", { name: "Choose artwork to upscale" }).boundingBox();
    const example = await page.getByRole("region", { name: "Image upscale sample" }).boundingBox();
    expect(example.x).toBeGreaterThan(upload.x + upload.width);
    expect(example.y).toBeCloseTo(upload.y, 0);
    expect(example.height).toBeCloseTo(upload.height, 0);
    await expect(slider).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `scratch/upscale-entry-${width}.png` });
  }
  await page.locator('input[type="file"]').setInputFiles("public/marketing/features/upscale-sample.webp");
  const panel = page.getByRole("complementary", { name: "Image Upscale Settings" });
  await expect(panel.getByRole("button", { name: "Buy Upscale Credits" })).toBeEnabled();
  await panel.getByRole("radio", { name: /2K/ }).press("ArrowRight");
  await expect(panel.getByRole("radio", { name: /4K/ })).toBeChecked();
  await expect(page.getByText("2286 × 4096 px")).toBeVisible();
  const frame = page.locator('span[style*="--ratio"]');
  await expect(frame).toBeVisible();
  for (const [width, height] of [...sizes, [1280, 685], [1440, 810]]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `scratch/upscale-panel-${width}.png` });
    const overflow = await panel.evaluate(node => Math.max(...[...node.children].flatMap(child =>
      [child.scrollHeight - child.clientHeight, child.scrollWidth - child.clientWidth]
    )));
    expect.soft(overflow, `Inspector overflow at ${width} × ${height}`).toBeLessThanOrEqual(1);
    await expect(panel.getByRole("button", { name: "New image" })).toBeInViewport({ ratio: 1 });
  }
});

test("small images can start either upscale tier with one upload", async ({ page }) => {
  const fixture = await setup(page);
  const jobs = [];
  await page.route("**/api/upscale", route => {
    jobs.push(route.request().postDataJSON());
    return route.fulfill({ json: { projectId: "small", status: "COMPLETED", upscaledUrl: `${assetHost}/cutout.png` } });
  });
  await page.goto("/upscale");
  const tiny = await sharp(fixture.source).resize(512, 384).png().toBuffer();
  await page.locator('input[type="file"]').setInputFiles({ name: "tiny.png", mimeType: "image/png", buffer: tiny });
  const panel = page.getByRole("complementary", { name: "Image Upscale Settings", exact: true });
  await expect(panel.getByRole("button", { name: "Upscale to 2K · 1 credit", exact: true })).toBeEnabled();
  await expect(page.getByText("2048 × 1536 px")).toBeVisible();
  await panel.getByRole("radio", { name: /4K/ }).check();
  await expect(page.getByText("4096 × 3072 px")).toBeVisible();
  await panel.getByRole("button", { name: "Upscale to 4K · 2 credits" }).click();
  await expect(panel.getByRole("button", { name: "Download Upscaled PNG" })).toBeEnabled();
  expect(fixture.requests.storage).toBe(1);
  expect(jobs.map(job => job.resolution)).toEqual(["4K"]);
});

test("QR Ph pilot presents a ₱89 separate Upscale Credit pack and refreshes its balance", async ({ page }) => {
  await setup(page, { credits: 0 });
  let paid = false;
  await page.route("**/api/upscale?balance=1", route => route.fulfill({ json: { balance: paid ? 10 : 0 } }));
  await page.route("**/api/payments/paymongo/checkout", route => {
    expect(route.request().postDataJSON()).toEqual({ plan: "upscalepilot" });
    return route.fulfill({ json: { localPaymentId: "test-upscale-pack", qrImageUrl: `${assetHost}/source.png`, amount: 8900, currency: "PHP" } });
  });
  await page.route("**/api/payments/paymongo/status?*", route => {
    paid = true;
    return route.fulfill({ json: { status: "paid", credits: 10 } });
  });
  await page.goto("/upscale");
  await expect(page.locator(".studio-credit-pill > span")).toHaveText("0");
  await page.getByRole("button", { name: "Buy Upscale Credits" }).click();
  const dialog = page.getByRole("dialog", { name: "Buy Upscale Credits" });
  await expect(dialog.getByRole("heading", { name: "Choose your credit pack" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Essential.*10 credits.*₱89/ })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: /Plus.*25 credits.*₱219/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Studio.*50 credits.*₱429/ })).toBeVisible();
  await dialog.getByRole("button", { name: /Pay with QR Ph.*₱89/ }).click();
  await expect(dialog.getByRole("status")).toHaveText("Paid");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".studio-credit-pill > span")).toHaveText("10");
});

test("Upscale packs keep prices and provider selection aligned and return to the Upscale wallet", async ({ page }) => {
  await setup(page, { credits: 0 });
  let paid = false;
  await page.route("**/api/upscale?balance=1", route => route.fulfill({ json: { balance: paid ? 25 : 0 } }));
  await page.route("**/api/payments/dodo/checkout", route => {
    expect(route.request().postDataJSON()).toMatchObject({ plan: "upscaleplus", billingCurrency: "USD" });
    return route.fulfill({ json: { checkoutUrl: "http://localhost:3000/upscale?topup=dodo-return&paymentId=payment-plus" } });
  });
  await page.route("**/api/payments/dodo/status?*", route => {
    paid = true;
    return route.fulfill({ json: { status: "paid", wallet: "upscale", credits: 25, balance: 25 } });
  });
  await page.goto("/upscale");
  await page.getByRole("button", { name: "Buy Upscale Credits" }).click();
  const dialog = page.getByRole("dialog", { name: "Buy Upscale Credits" });
  const plus = dialog.getByRole("button", { name: /Plus.*25 credits.*₱219/ });
  await expect(plus).toBeVisible();
  const before = await dialog.boundingBox();
  await plus.click();
  await expect(plus).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: /Pay with QR Ph.*₱219/ })).toBeVisible();
  const international = dialog.getByRole("button", { name: /Pay by card.*5\.49/ });
  await expect(international).toBeVisible();
  expect(await dialog.boundingBox()).toEqual(before);
  await dialog.screenshot({ path: "scratch/upscale-credit-packs-preview.png" });
  await international.click();
  await expect(page.locator(".studio-credit-pill > span")).toHaveText("25");
});

test("recent upscale projects open the correct saved result without another generation", async ({ page }) => {
  const fixture = await setup(page);
  const saved = { id: "saved-upscale", name: "Saved client logo", trace_type: "upscale", original_image_url: `${assetHost}/source.png`, generated_image_url: `${assetHost}/cutout.png`, ai_prompt: "fal:topaz/upscale/image/precision:saved-job", client_request_id: "saved-request", created_at: new Date().toISOString() };
  await page.addInitScript(() => {
    localStorage.setItem("ai_disclaimer_seen", "1");
    localStorage.setItem("onboarding_seen", "1");
  });
  await page.route("**/rest/v1/projects*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("id")) {
      expect(url.searchParams.get("user_id")).toBe(`eq.${user.id}`);
      expect(url.searchParams.get("trace_type")).toBe("eq.upscale");
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ json: [saved] });
  });
  let submissions = 0;
  await page.route("**/api/upscale", route => { submissions++; return route.abort(); });
  await page.goto("/");
  await page.getByRole("button", { name: /Saved client logo/ }).click();
  await expect(page).toHaveURL(/\/upscale\?projectId=saved-upscale$/);
  await expect(page.getByRole("heading", { name: "Upscale Studio", exact: true })).toBeVisible();
  await expect(page.getByAltText("Upscaled artwork", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Upscaled PNG" })).toBeEnabled();
  await page.getByRole("button", { name: "Close settings panel" }).click();
  await page.getByRole("button", { name: "Open Image Upscale Settings" }).click();
  await expect(page.getByRole("button", { name: "Download Upscaled PNG" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Close settings panel" })).toBeFocused();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Upscaled PNG" }).click();
  expect((await downloaded).suggestedFilename()).toContain("upscaled_");
  expect(submissions).toBe(0);
  expect(fixture.requests.storage).toBe(0);
  await page.getByRole("button", { name: /New Image/i }).click();
  await expect(page).toHaveURL(/\/upscale$/);
  await expect(page.getByRole("button", { name: "Browse image" })).toBeVisible();
});

test("saved 4K upscale shows true pixels and downloads the selected sharpness without a new job", async ({ page }) => {
  await setup(page);
  const source = await sharp(Buffer.from('<svg width="828" height="828"><rect width="828" height="828" fill="white"/><path fill="#222" d="M0 0H414V828H0Z"/></svg>')).png().toBuffer();
  const raw = await sharp(source).resize(4096).blur(3).png().toBuffer();
  await page.route(`${assetHost}/source.png`, route => route.fulfill({ contentType: "image/png", body: source }));
  await page.route(`${assetHost}/upscaled_result.png`, route => route.fulfill({ contentType: "image/png", body: raw, headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: {
    id: "crisp", name: "Poster", trace_type: "upscale", upscale_resolution: "4K",
    original_image_url: `${assetHost}/source.png`, generated_image_url: `${assetHost}/upscaled_result.png`,
    created_at: new Date().toISOString(),
  } }));
  let submissions = 0;
  await page.route("**/api/upscale", route => { submissions++; return route.abort(); });
  await page.goto("/upscale?projectId=crisp");
  const image = page.getByAltText("Upscaled artwork", { exact: true });
  const download = page.getByRole("button", { name: "Download Upscaled PNG" });
  await expect(download).toBeEnabled();
  await expect(image).toBeVisible();
  const fitWidth = (await image.boundingBox()).width;
  expect(fitWidth).toBeLessThan(828);
  await expect(page.getByLabel("Canvas zoom controls").locator("output")).toHaveText(Math.round(fitWidth / 4096 * 100) + "%");
  await page.getByRole("button", { name: "View output at actual size" }).click();
  await expect(image).toHaveCSS("width", "4096px");
  const original = page.getByAltText("Original uploaded artwork");
  await expect(original).toHaveCSS("width", "4096px");
  const start = await image.boundingBox();
  await page.mouse.move(start.x + 2048, start.y + 2048);
  await page.mouse.down();
  await page.mouse.move(start.x + 2148, start.y + 2048, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await image.boundingBox()).x - start.x)).toBe(100);
  await expect.poll(async () => original.evaluate(img => img.parentElement.parentElement.scrollLeft))
    .toBeCloseTo(await image.evaluate(img => img.parentElement.parentElement.scrollLeft), -1);
  const save = async () => {
    const event = page.waitForEvent("download");
    await download.click();
    return readFile(await (await event).path());
  };
  const enhanced = await save();
  expect(await sharp(enhanced).metadata()).toMatchObject({ width: 4096, height: 4096, format: "png" });
  const edge = async file => {
    const data = await sharp(file).extract({ left: 2046, top: 2048, width: 4, height: 1 }).greyscale().raw().toBuffer();
    return data[3] - data[0];
  };
  expect(await edge(enhanced)).toBeGreaterThan(await edge(raw));
  await page.getByRole("checkbox", { name: "Sharpen details" }).uncheck();
  expect((await save()).equals(raw)).toBe(true);
  await page.getByRole("button", { name: "Fit artwork to canvas" }).click();
  await expect(image).toHaveCSS("width", fitWidth + "px");
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data, ...args) {
      if (data instanceof Blob) throw new Error("Worker unavailable");
      return send.call(this, data, ...args);
    };
  });
  await page.reload();
  await expect(page.getByText("Sharpening unavailable · Original output")).toBeVisible();
  expect((await save()).equals(raw)).toBe(true);
  expect(submissions).toBe(0);
});

test("a missing saved upscale offers recovery without starting a generation", async ({ page }) => {
  await setup(page);
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: null }));
  await page.goto("/upscale?projectId=expired-project");
  await expect(page.getByRole("alert").filter({ hasText: "unavailable or has expired" })).toBeVisible();
  await page.getByRole("button", { name: "Choose another image" }).click();
  await expect(page).toHaveURL(/\/upscale$/);
  await expect(page.getByRole("button", { name: "Browse image" })).toBeVisible();
});

test("opening another saved project cannot display an older job's late result", async ({ page }) => {
  await setup(page, { credits: 0 });
  const base = { trace_type: "upscale", original_image_url: `${assetHost}/source.png`, created_at: new Date().toISOString(), refunded: false };
  let finish;
  let requested;
  let returned = false;
  const pending = new Promise(resolve => { finish = resolve; });
  const started = new Promise(resolve => { requested = resolve; });
  let submissions = 0;
  await page.route("**/api/upscale", route => { submissions++; return route.abort(); });
  await page.route("**/rest/v1/projects*", route => {
    const id = new URL(route.request().url()).searchParams.get("id")?.replace("eq.", "");
    return route.fulfill({ json: { ...base, id, name: id, ai_prompt: `fal:topaz/upscale/image/precision:${id}`, generated_image_url: id === "ready-project" ? `${assetHost}/cutout.png` : null } });
  });
  await page.route("**/api/upscale?projectId=*", async route => {
    requested();
    await pending;
    await route.fulfill({ json: { status: "COMPLETED", upscaledUrl: `${assetHost}/source.png` } });
    returned = true;
  });
  await page.goto("/upscale?projectId=pending-project");
  await started;
  await page.evaluate(() => window.history.pushState(null, "", "/upscale?projectId=ready-project"));
  const result = page.getByAltText("Upscaled artwork", { exact: true });
  await expect(result).toHaveAttribute("src", `${assetHost}/cutout.png`);
  finish();
  await expect.poll(() => returned).toBe(true);
  await expect(result).toHaveAttribute("src", `${assetHost}/cutout.png`);
  await expect(page.getByRole("button", { name: "Download Upscaled PNG" })).toBeEnabled();
  expect(submissions).toBe(0);
});

test("a refunded historical job allows choosing a resolution for a fresh generation", async ({ page }) => {
  const fixture = await setup(page);
  const source = await sharp(fixture.source).resize({ width: 1200 }).png().toBuffer();
  await page.route(`${assetHost}/source.png`, route => route.fulfill({ contentType: "image/png", body: source }));
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: {
    id: "old-paid-project", name: "Historical artwork", original_image_url: `${assetHost}/source.png`,
    generated_image_url: null, ai_prompt: "fal:topaz/upscale/image/precision:old-job", created_at: new Date().toISOString(),
  } }));
  await page.route("**/api/upscale?projectId=*", route => route.fulfill({ status: 500, json: { error: "This generation failed and was refunded.", refunded: true } }));
  let submitted;
  await page.route("**/api/upscale", route => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { projectId: "new-project", status: "COMPLETED", upscaledUrl: `${assetHost}/cutout.png` } });
  });
  await page.goto("/upscale?projectId=old-paid-project");
  const resolution = page.getByRole("radio", { name: /4K.*2 credits/ });
  await expect(resolution).toBeEnabled();
  await resolution.check();
  await page.getByRole("button", { name: "Upscale to 4K · 2 credits", exact: true }).last().click();
  await expect(page.getByAltText("Upscaled artwork", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/upscale$/);
  expect(submitted.resolution).toBe("4K");
  expect(submitted.idempotencyKey).not.toBe("restored-old-paid-project");
});

test("queued upscale progress reports elapsed time and handles a longer wait without a fake percentage", async ({ page }) => {
  const fixture = await setup(page);
  await page.clock.install();
  let finish;
  const completed = new Promise(resolve => { finish = resolve; });
  let polls = 0;
  await page.route("**/api/upscale", route => route.fulfill({ json: { projectId: "queued-project", requestId: "queued-job" } }));
  await page.route("**/api/upscale?projectId=*", async route => {
    polls++;
    if (polls === 1) return route.fulfill({ json: { status: "IN_QUEUE" } });
    await completed;
    await route.fulfill({ json: { status: "COMPLETED", upscaledUrl: `${assetHost}/cutout.png` } });
  });
  await page.goto("/upscale");
  const source = await sharp(fixture.source).resize({ width: 1200 }).png().toBuffer();
  await page.locator('input[type="file"]').setInputFiles({ name: "source.png", mimeType: "image/png", buffer: source });
  await page.getByRole("button", { name: "Upscale to 2K · 1 credit", exact: true }).last().click();
  await expect(page.getByText("Queued", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  await expect(page.locator(".processing-layer-header")).not.toContainText("%");
  await page.clock.fastForward(46000);
  await expect(page.getByText("Taking longer than usual. Your source is still available.")).toBeVisible();
  await expect(page.locator(".processing-layer-header")).toContainText("elapsed");
  await page.screenshot({ path: "scratch/ux-upscale-queued.png" });
  finish();
  await expect(page.getByAltText("Upscaled artwork", { exact: true })).toBeVisible();
});

test("workspace chooser supports keyboard selection, trapped focus and Escape", async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => {
    localStorage.setItem("ai_disclaimer_seen", "1");
    localStorage.setItem("onboarding_seen", "1");
  });
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: [] }));
  await page.route("**/api/design-extract?scope=access", route => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/design-extract?offset=0", route => route.fulfill({ json: { projects: [] } }));
  await page.goto("/");
  const dashboard = page.getByRole("region", { name: "Project dashboard" });
  await expect(dashboard.getByRole("navigation", { name: "Project workspaces" }).getByRole("button", { name: "Design Extract", exact: true })).toBeVisible();
  const trigger = dashboard.getByRole("button", { name: "New Project", exact: true });
  await trigger.press("Enter");
  const chooser = page.getByRole("dialog", { name: "Choose a workspace" });
  const garment = chooser.getByRole("button", { name: "Garment Extract", exact: true });
  const design = chooser.getByRole("button", { name: "Design Extract", exact: true });
  await expect(garment).toBeFocused();
  for (const card of [garment, design]) {
    const artwork = await card.locator("[data-tool-thumbnail]").boundingBox();
    const title = await card.getByRole("heading").boundingBox();
    const action = await card.getByText("Open workspace").boundingBox();
    expect(Math.abs(artwork.y - title.y)).toBeLessThan(1);
    expect(Math.abs(artwork.y + artwork.height - action.y - action.height)).toBeLessThan(1);
  }
  const resting = await garment.boundingBox();
  const neighbor = await design.boundingBox();
  const copy = garment.getByRole("heading", { name: "Garment Extract" }).locator("..");
  await expect(copy).toHaveCSS("transform", "none");
  await garment.hover();
  await expect.poll(async () => (await garment.boundingBox()).width).toBeGreaterThan(resting.width);
  await expect(copy).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, -5)");
  expect(await design.boundingBox()).toEqual(neighbor);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(garment).toHaveCSS("transform", "none");
  await expect(copy).toHaveCSS("transform", "none");
  await page.mouse.move(0, 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await chooser.screenshot({ path: "scratch/workspace-icons-refined.png" });
  await page.keyboard.press("Tab");
  await expect(design).toBeFocused();
  await page.keyboard.press("Tab");
  const upscale = chooser.getByRole("button", { name: "Upscale Studio", exact: true });
  await expect(upscale).toBeFocused();
  await expect(upscale.getByText("New")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(chooser.getByRole("button", { name: "Logo Vectorizer", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const details = page.getByRole("dialog", { name: "New project details" });
  await expect(details.locator('input[type="text"]')).toBeFocused();
  await details.getByRole("button", { name: "Cancel", exact: true }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(details.getByRole("button", { name: "Close workspace chooser" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(trigger).toBeFocused();
  const previous = { requestKey: "previous", projectId: "previous-project", createdAt: Date.now(),
    imageUrl: `${assetHost}/source.png`, upscaledUrl: `${assetHost}/cutout.png`, resolution: "4K" };
  const key = `desaynclaw:upscale-attempt:${user.id}`;
  await page.evaluate(([key, value]) => sessionStorage.setItem(key, JSON.stringify(value)), [key, previous]);
  await trigger.click();
  await upscale.click();
  await expect(page).toHaveURL(/\/upscale\?new=1$/);
  await expect(page.getByRole("button", { name: "Browse image" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Browse image" })).toBeVisible();
  expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBe(JSON.stringify(previous));
});

test("workspace chooser carries a dropped image into Upscale Studio", async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => {
    localStorage.setItem("ai_disclaimer_seen", "1");
    localStorage.setItem("onboarding_seen", "1");
  });
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: [] }));
  await page.goto("/");
  const upload = page.getByTitle("Browse or drop an image");
  await expect(upload).toBeVisible();
  await upload.evaluate(async button => {
    const canvas = document.createElement("canvas");
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([blob], "poster.png", { type: "image/png" }));
    button.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  await page.getByRole("dialog", { name: "Choose a workspace" }).getByRole("button", { name: "Upscale Studio" }).click();
  await expect(page.getByTitle("poster.png")).toBeVisible();
});

for (const { width, motion } of [
  { width: 1440, motion: "no-preference" },
  { width: 1440, motion: "reduce" },
  { width: 390, motion: "no-preference" },
]) {
  test(`dashboard brand and credits stay readable (${width}, ${motion})`, async ({ page }) => {
    await setup(page);
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: motion });
    await page.addInitScript(userId => {
      localStorage.setItem("ai_disclaimer_seen", "1");
      localStorage.setItem("onboarding_seen", "1");
      localStorage.setItem(`desaynclaw:orbit:last-seen:${userId}`, String(Date.now()));
    }, user.id);
    await page.route("**/rest/v1/projects*", route => route.fulfill({ json: [] }));
    await page.goto("/");
    const dashboard = page.getByRole("region", { name: "Project dashboard" });
    const brand = dashboard.getByRole("link", { name: "DesaynClaw dashboard" });
    await expect(brand).toBeInViewport();
    await expect(dashboard.getByRole("button", { name: /Claws available/ })).toBeInViewport();
    await expect(brand).toHaveAttribute("href", "#start");
    await brand.focus();
    await expect(brand).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}

test("Claw messages show the required amount and actual balance for Precision SVG", async ({ page }) => {
  await setup(page, { credits: 1 });
  await page.addInitScript(() => localStorage.setItem("desaynclaw_crop_guide_dismissed", "1"));
  const project = { id: "credit-ui-project", name: "Client logo", trace_type: "logo", original_image_url: `${assetHost}/crop_source.png`, generated_image_url: null, upscaled_image_url: null, svg_url: null };
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: project }));
  await page.route("**/api/integrations/status", route => route.fulfill({ json: { googleDrive: { connected: false } } }));
  await page.goto("/workspace/credit-ui-project");
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click({ timeout: 10000 });
  await page.getByRole("button", { name: "Close crop modal" }).click();
  await page.getByRole("button", { name: /Precision SVG/ }).click();
  await expect(page.getByText("Requires 2 Claws. Your balance: 1 Claw.", { exact: true })).toBeVisible();
  await page.screenshot({ path: "scratch/ux-claw-balance.png" });
});

test("a server-rejected charge uses an accurate credit dialog and supports Escape", async ({ page }) => {
  await setup(page, { credits: 2 });
  await page.addInitScript(() => localStorage.setItem("desaynclaw_crop_guide_dismissed", "1"));
  const project = { id: "credit-dialog-project", name: "Client logo", trace_type: "logo", original_image_url: `${assetHost}/crop_source.png`, generated_image_url: null, upscaled_image_url: null, svg_url: null };
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: project }));
  await page.route("**/api/integrations/status", route => route.fulfill({ json: { googleDrive: { connected: false } } }));
  await page.route("**/api/trace", route => route.fulfill({ status: 403, json: { error: "INSUFFICIENT_CREDITS" } }));
  await page.goto("/workspace/credit-dialog-project");
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click({ timeout: 10000 });
  await page.getByRole("button", { name: "Close crop modal" }).click();
  await page.getByRole("button", { name: /Precision SVG/ }).click();
  const run = page.getByRole("button", { name: /Run Auto-Trace/ });
  await run.click();
  const dialog = page.getByRole("dialog", { name: "More Claws needed" });
  await expect(dialog).toContainText("This action requires 2 Claws. Your balance is 0 Claws.");
  await expect(dialog).not.toContainText("0 Traces Remaining");
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("an uncertain upscale POST retries the same paid attempt and restores its download after reload", async ({ page }) => {
  const fixture = await setup(page);
  const source = await sharp(fixture.source).resize({ width: 1200 }).png().toBuffer();
  await page.route(`${assetHost}/source.png`, route => route.fulfill({ contentType: "image/png", body: source }));
  const submissions = [];
  await page.route("**/api/upscale", route => {
    submissions.push(route.request().postDataJSON());
    return submissions.length === 1 ? route.abort("failed")
      : route.fulfill({ json: { success: true, status: "IN_QUEUE", projectId: "recovered-job", requestId: "same-provider-job" } });
  });
  await page.route("**/api/upscale?projectId=*", route => route.fulfill({ json: { status: "COMPLETED", upscaledUrl: `${assetHost}/cutout.png` } }));
  await page.goto("/upscale");
  await page.locator('input[type="file"]').setInputFiles({ name: "source.png", mimeType: "image/png", buffer: source });
  await page.getByRole("button", { name: "Upscale to 2K · 1 credit", exact: true }).last().click();
  await page.getByRole("button", { name: "Check upscale status", exact: true }).last().click();
  await expect(page.getByAltText("Upscaled artwork", { exact: true })).toBeVisible();
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toEqual(submissions[1]);
  expect(fixture.requests.storage).toBe(1);
  await page.reload();
  await expect(page.getByAltText("Upscaled artwork", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Upscaled PNG" })).toBeEnabled();
  expect(submissions).toHaveLength(2);
  await page.getByRole("button", { name: /New Image/i }).click();
  await expect(page.getByRole("button", { name: "Browse image" })).toBeVisible();
});

test("a stored pending paid upscale resumes even with zero remaining credits", async ({ page }) => {
  const fixture = await setup(page, { credits: 0 });
  let submissions = 0;
  let polls = 0;
  await page.addInitScript(({ assetHost, userId }) => {
    sessionStorage.setItem(`desaynclaw:upscale-attempt:${userId}`, JSON.stringify({
      requestKey: "saved-paid-attempt", imageUrl: `${assetHost}/source.png`, resolution: "4K", name: "Restored source.png", projectId: "pending-project", createdAt: Date.now(),
    }));
  }, { assetHost, userId: user.id });
  const source = await sharp(fixture.source).resize({ width: 1200 }).png().toBuffer();
  await page.route(`${assetHost}/source.png`, route => route.fulfill({ contentType: "image/png", body: source }));
  await page.route("**/api/upscale", route => { submissions++; return route.abort(); });
  await page.route("**/api/upscale?projectId=*", route => {
    polls++;
    expect(new URL(route.request().url()).searchParams.get("projectId")).toBe("pending-project");
    return route.fulfill({ json: { status: "COMPLETED", upscaledUrl: `${assetHost}/cutout.png` } });
  });
  await page.goto("/upscale");
  await expect(page.getByAltText("Original uploaded artwork", { exact: true })).toBeVisible();
  await expect(page.getByAltText("Upscaled artwork", { exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: /4K.*2 credits/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /2K.*1 credit/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Download Upscaled PNG" })).toBeEnabled();
  expect(submissions).toBe(0);
  expect(polls).toBe(1);
});

test("reload recovers a paid project after a transient status failure without another submission", async ({ page }) => {
  const fixture = await setup(page);
  const source = await sharp(fixture.source).resize({ width: 1200 }).png().toBuffer();
  await page.route(`${assetHost}/source.png`, route => route.fulfill({ contentType: "image/png", body: source }));
  let submissions = 0;
  let polls = 0;
  await page.route("**/api/upscale", route => {
    submissions++;
    return route.fulfill({ json: { projectId: "paid-project", requestId: "paid-job" } });
  });
  await page.route("**/api/upscale?projectId=*", route => {
    polls++;
    return polls === 1 ? route.fulfill({ status: 503, json: { error: "Storage temporarily unavailable", retryable: true } })
      : route.fulfill({ json: { status: "COMPLETED", upscaledUrl: `${assetHost}/cutout.png` } });
  });
  await page.goto("/upscale");
  await page.locator('input[type="file"]').setInputFiles({ name: "source.png", mimeType: "image/png", buffer: source });
  await page.getByRole("button", { name: "Upscale to 2K · 1 credit", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Check upscale status", exact: true }).last()).toBeVisible();
  await page.reload();
  await expect(page.getByAltText("Upscaled artwork", { exact: true })).toBeVisible();
  expect(submissions).toBe(1);
  expect(polls).toBe(2);
  expect(fixture.requests.storage).toBe(1);
});

test("replacement uses the upload flow and insufficient credits open the existing top-up UI", async ({ page }) => {
  const fixture = await setup(page, { credits: 0 });
  let removeRequests = 0;
  await page.route("**/api/remove-bg", route => { removeRequests++; return route.abort(); });
  await page.goto("/bg-remover/bg-ui-test");
  const panel = page.getByRole("complementary", { name: "Background Removal Settings", exact: true });
  await panel.getByRole("button", { name: "Get more Claws", exact: true }).click();
  expect(removeRequests).toBe(0);
  await expect(page.getByRole("heading", { name: "Plans & Pricing", exact: true })).toBeVisible();
  const topUpModal = page.locator(".top-up-modal");
  const plansBounds = await topUpModal.boundingBox();
  expect(plansBounds.height).toBeLessThanOrEqual(680);
  const tiersBounds = await topUpModal.locator(".top-up-pricing-table").boundingBox();
  expect(plansBounds.y + plansBounds.height - tiersBounds.y - tiersBounds.height).toBeLessThanOrEqual(32);
  await expect(page.getByLabel('Display currency')).toBeVisible();
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Claw Activity', exact: true })).toBeVisible();
  expect((await topUpModal.boundingBox()).width).toBe(plansBounds.width);
  await page.getByRole('tab', { name: 'Plans', exact: true }).click();
  await page.locator('.top-up-plan-card').filter({ has: page.getByRole('heading', { name: 'Basic', exact: true }) }).getByRole('button', { name: 'Select Plan', exact: true }).click();
  await expect(page.locator('.top-up-payment-hero')).toBeVisible();
  const backToPlans = page.getByRole("button", { name: /Back to plans/ });
  await expect(backToPlans).toBeInViewport();
  const [paymentBounds, backBounds] = await Promise.all([topUpModal.boundingBox(), backToPlans.boundingBox()]);
  expect(paymentBounds.height).toBeCloseTo(plansBounds.height, 0);
  expect(paymentBounds.width).toBe(plansBounds.width);
  expect(paymentBounds.y + paymentBounds.height - backBounds.y - backBounds.height).toBeLessThanOrEqual(32);
  const qrFixture = `data:image/png;base64,${fixture.source.toString("base64")}`;
  await page.route("**/api/payments/paymongo/checkout", route => route.fulfill({
    json: { qrImageUrl: qrFixture, localPaymentId: "mock-payment", amount: 15900, currency: "PHP" },
  }));
  await page.route("**/api/payments/paymongo/status?*", route => route.fulfill({ json: { status: "pending" } }));
  await topUpModal.getByRole("button", { name: /Pay with QR Ph/ }).click();
  await expect(topUpModal.getByRole("img", { name: "QRPh payment code" })).toHaveCSS("width", "320px");
  await expect(topUpModal.getByRole("status").filter({ hasText: "Waiting for payment" })).toBeVisible();
  await page.getByRole("button", { name: "Close top-up plans", exact: true }).click();
  await page.goto("/bg-remover/bg-ui-test");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Replace source", exact: true }).click();
  await (await chooser).setFiles({ name: "replacement.png", mimeType: "image/png", buffer: fixture.source });
  await expect.poll(() => fixture.requests.uploads.length).toBe(1);
  expect(fixture.requests.uploads[0].traceType).toBe("bg_remover");
});

test("drag-and-drop upload retains the existing server fallback", async ({ page }) => {
  const fixture = await setup(page);
  await page.route(`${assetHost}/upload`, route => route.fulfill({ status: 403, body: "Direct upload unavailable" }));
  let fallback = false;
  await page.route("**/api/upload-direct", route => {
    fallback = true;
    expect(route.request().postData()).toContain("bg_remover");
    return route.fulfill({ json: { publicUrl: `${assetHost}/source.png` } });
  });
  await page.goto("/bg-remover");
  const transfer = await page.evaluateHandle(base64 => {
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "dropped.png", { type: "image/png" }));
    return data;
  }, fixture.source.toString("base64"));
  await page.getByRole("main", { name: "Choose artwork for background removal" }).dispatchEvent("drop", { dataTransfer: transfer });
  await expect(page).toHaveURL(/\/bg-remover\/bg-ui-test$/);
  expect(fallback).toBe(true);
});
