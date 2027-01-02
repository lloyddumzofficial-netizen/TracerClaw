import { expect, test } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import sharp from "sharp";

loadEnvConfig(process.cwd());

const sourceWidth = 1536;
const sourceHeight = 1024;
const sourceSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1536" height="1024">
  <path fill="#e02020" d="M0 0h768v512H0z"/>
  <path fill="#20c020" d="M768 0h768v512H768z"/>
  <path fill="#e0c020" d="M0 512h768v512H0z"/>
  <path fill="#2020e0" d="M768 512h768v512H768z"/>
</svg>`;

async function setupCrop(page, traceType = "standard", dismissGuide = true, artwork, existing) {
  await page.setViewportSize(artwork?.viewport ?? { width: 1440, height: 1000 });
  const user = { id: "crop-test-user", email: "crop@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
  const reference = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const session = {
    access_token: `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated" })}.test`,
    refresh_token: "crop-test-refresh", token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, user,
  };
  await page.addInitScript(({ key, value }) => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    localStorage.setItem("cookie_consent", "declined");
    localStorage.setItem("desaynclaw_crop_guide_dismissed", "1");
    document.cookie = `${key}=base64-${value}; path=/; SameSite=Lax`;
  }, { key: `sb-${reference}-auth-token`, value: encode(session) });
  await page.route("**/api/**", route => route.fulfill({ json: { enabled: false } }));
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: route.request().url().includes("/projects")
    ? { id: "crop-test", name: "Crop test", trace_type: traceType, original_image_url: "https://crop.test/source.svg", generated_image_url: null, ...existing }
    : { credits: 10 } }));
  await page.route("**/api/proxy?*", route => route.fulfill(artwork
    ? { contentType: "image/jpeg", body: artwork.buffer }
    : { contentType: "image/svg+xml", body: sourceSvg }));
  await page.route("**/crop-guide-*.mp4", route => route.fulfill({ status: 204, body: "" }));
  await page.goto("/workspace/crop-test");
  if (existing) {
    await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
    await page.getByRole("button", { name: "Crop", exact: true }).click();
  }
  const guide = page.getByRole("dialog", { name: /Crop it right|Keep the complete logo|Frame the exact pattern/ });
  await expect(guide).toBeVisible();
  if (dismissGuide) {
    const proceed = guide.getByRole("button", { name: "Continue to crop", exact: true });
    await expect(proceed).toBeEnabled({ timeout: 10000 });
    await proceed.click();
  }
  await expect(page.getByAltText("Crop source", { exact: true })).toBeVisible();
  await expect(page.locator(".crop-source-meta span")).toContainText(
    `${artwork?.width ?? sourceWidth} x ${artwork?.height ?? sourceHeight}`
  );
}

async function expectCenteredArtwork(page) {
  await expect.poll(() => page.locator(".crop-canvas-stage").evaluate(stage => {
    const frame = stage.getBoundingClientRect();
    const source = stage.querySelector("img");
    const image = source.getBoundingClientRect();
    const fit = Math.min(1, (stage.clientWidth - 48) / source.naturalWidth, (stage.clientHeight - 48) / source.naturalHeight);
    return Math.max(
      Math.abs(image.left + image.width / 2 - frame.left - frame.width / 2),
      Math.abs(image.top + image.height / 2 - frame.top - frame.height / 2),
      Math.abs(image.width - source.naturalWidth * fit * .9),
      Math.abs(image.height - source.naturalHeight * fit * .9),
    );
  })).toBeLessThan(.5);
}

for (const [width, height, reducedMotion = "no-preference"] of [
  [640, 480], [640, 480, "reduce"], [8192, 384], [384, 8192], [4096, 4096],
]) {
  test(`garment artwork ${width}x${height} stays centered across guide dismissal and resize (motion: ${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    const buffer = await sharp({ create: { width, height, channels: 3, background: "#D98484" } }).jpeg().toBuffer();
    await setupCrop(page, "mockup", false, { width, height, buffer, viewport: { width: 1376, height: 900 } });
    await expectCenteredArtwork(page);
    await page.getByRole("button", { name: "Close crop guide and continue to crop" }).click();
    await expectCenteredArtwork(page);
    // A late scroll restoration must never displace the newly opened artwork.
    await page.locator(".crop-canvas-stage").evaluate(stage => stage.scrollTo(461, 371));
    await expectCenteredArtwork(page);
    for (const viewport of [{ width: 880, height: 600 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(viewport);
      await expectCenteredArtwork(page);
    }
  });
}

async function drawCrop(page) {
  const source = await page.getByAltText("Crop source", { exact: true }).boundingBox();
  await page.mouse.move(source.x + source.width * .2, source.y + source.height * .25);
  await page.mouse.down();
  await page.mouse.move(source.x + source.width * .7, source.y + source.height * .75, { steps: 16 });
  await page.mouse.up();
  const selection = page.locator(".designer-crop .ReactCrop__crop-selection");
  await expect(selection).toBeVisible();
  return selection;
}

test("crop reminder requires five seconds and appears again on every crop", async ({ page }) => {
  await setupCrop(page, "standard", false);
  const guide = page.getByRole("dialog", { name: "Crop it right. Get a cleaner result." });
  const close = guide.getByRole("button", { name: "Close crop guide and continue to crop" });
  await expect(guide.getByRole("img", { name: /Wrong crop includes sleeves/ })).toBeVisible();
  await expect(close).toBeDisabled();
  await expect(guide.getByRole("checkbox")).toHaveCount(0);
  await expect(page.locator(".crop-workspace-modal")).toHaveAttribute("inert", "");
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await page.keyboard.press("Tab");
  await expect(guide).toBeVisible();
  const source = page.locator(".crop-source-image");
  const stage = await page.locator(".crop-canvas-stage").boundingBox();
  const preview = await source.boundingBox();
  expect(preview.x + preview.width / 2).toBeCloseTo(stage.x + stage.width / 2, 0);
  expect(preview.y + preview.height / 2).toBeCloseTo(stage.y + stage.height / 2, 0);
  await page.screenshot({ path: "test-results/crop-intro-guide-desktop.png" });
  await page.waitForTimeout(3500);
  await expect(close).toBeDisabled();
  const proceed = guide.getByRole("button", { name: "Continue to crop", exact: true });
  await expect(proceed).toBeEnabled({ timeout: 10000 });
  await proceed.click();
  await expect(guide).toHaveCount(0);
  const active = await source.boundingBox();
  for (const key of ["x", "y", "width", "height"]) {
    expect(active[key]).toBeCloseTo(preview[key], 0);
  }
  await drawCrop(page);
  await page.getByRole("button", { name: "Close crop modal", exact: true }).click();
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  await page.getByRole("button", { name: "Crop", exact: true }).click();
  await expect(guide).toBeVisible();
  await expect(guide.getByRole("button", { name: /Continue in [45]s/ })).toBeDisabled();
  await expect(close).toBeDisabled();
  await page.setViewportSize({ width: 900, height: 650 });
  const bounds = await guide.boundingBox();
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(650);
  await page.screenshot({ path: "test-results/crop-intro-guide-compact.png" });
});

test("logo crop guide stays fixed with both examples visible", async ({ page }) => {
  await setupCrop(page, "logo", false);
  const guide = page.getByRole("dialog", { name: "Keep the complete logo." });
  const correct = guide.getByRole("region", { name: "Recommended logo crop" });
  const incorrect = guide.getByRole("region", { name: "Logo crop to avoid" });
  const continueButton = guide.getByRole("button", { name: /^Continue/ });
  for (const [width, height] of [[1920, 950], [1366, 650], [800, 480]]) {
    await page.setViewportSize({ width, height });
    await expect(correct.getByRole("img")).toBeInViewport({ ratio: 1 });
    await expect(incorrect.getByRole("img")).toBeInViewport({ ratio: 1 });
    const [first, second, action] = await Promise.all(
      [correct, incorrect, continueButton].map(locator => locator.boundingBox()),
    );
    expect(first.y).toBeCloseTo(second.y, 0);
    expect(first.x + first.width).toBeLessThan(second.x);
    expect(Math.max(first.y + first.height, second.y + second.height)).toBeLessThan(action.y);
    await expect(continueButton).toBeInViewport({ ratio: 1 });
    if (width === 1366) await guide.screenshot({ path: "test-results/logo-crop-intro.png" });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await guide.getByRole("button", { name: "Continue to crop", exact: true }).click();
  await expect(guide).toHaveCount(0);
  const panel = page.locator(".is-logo-workspace .crop-guide-panel");
  await expect(panel.getByRole("heading", { name: "Frame the complete logo." })).toBeVisible();
  await expect(panel.getByRole('img', { name: /Correct crop:.*lion logo/ })).toBeVisible();
  await expect(panel.getByRole('img', { name: /Wrong crop:.*lion logo/ })).toBeVisible();
  for (const height of [900, 768, 650]) {
    await page.setViewportSize({ width: 1366, height });
    await expect.poll(() => panel.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    const before = await panel.boundingBox();
    await panel.hover();
    await page.mouse.wheel(0, 800);
    await expect.poll(() => panel.evaluate(el => el.scrollTop)).toBe(0);
    await page.mouse.wheel(0, -800);
    await expect.poll(() => panel.evaluate(el => el.scrollTop)).toBe(0);
    for (const example of await panel.locator("figure").all()) {
      const bounds = await example.boundingBox();
      expect(bounds.y).toBeGreaterThanOrEqual(before.y);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(before.y + before.height + 1);
    }
    await page.screenshot({ path: `test-results/logo-guide-fixed-${height}.png` });
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.getByRole("button", { name: "Close crop modal", exact: true }).click();
  const sidebar = page.locator(".workspace-properties-panel");
  await expect(sidebar.locator(".pp-agent-card")).toHaveCount(0);
  const checklist = sidebar.getByRole("complementary", { name: "Before tracing" });
  await expect(checklist.getByText("Keep the full logo inside the crop.")).toBeInViewport();
  await expect(sidebar.getByRole("button", { name: "Export as SVG" })).toBeDisabled();
});

async function selectionInSourcePixels(page) {
  // Read image and crop in one browser frame while smooth zoom is animating.
  return page.locator(".designer-crop").evaluate((root, size) => {
    const source = root.querySelector("img").getBoundingClientRect();
    const selection = root.querySelector(".ReactCrop__crop-selection").getBoundingClientRect();
    return { x: (selection.x-source.x)/source.width*size.width, y: (selection.y-source.y)/source.height*size.height,
      width: selection.width/source.width*size.width, height: selection.height/source.height*size.height };
  }, { width: sourceWidth, height: sourceHeight });
}

for (const mode of ["mockup", "logo", "pattern"]) {
  test(`${mode} uses cursor-anchored zoom and pans without moving the crop`, async ({ page }) => {
    await setupCrop(page, mode);
    await drawCrop(page);
    const initial = await selectionInSourcePixels(page);
    const modal = page.locator(".crop-workspace-modal");
    const stage = page.locator(".crop-canvas-stage");
    await modal.getByRole("button", { name: "Actual size, 100 percent" }).click();
    await expect(modal.locator(".crop-zoom-controls strong")).toHaveText("100%");
    await expect(stage).not.toHaveAttribute("data-zooming", "true");
    const bounds = await stage.boundingBox();
    const point = { x: bounds.x + bounds.width * .5, y: bounds.y + bounds.height * .45 };
    const sourcePoint = async () => {
      const image = await page.getByAltText("Crop source", { exact: true }).boundingBox();
      return { x: (point.x - image.x) / image.width, y: (point.y - image.y) / image.height, width: image.width };
    };
    const before = await sourcePoint();
    await page.mouse.move(point.x, point.y);
    await page.mouse.wheel(0, -160);
    await expect.poll(async () => (await sourcePoint()).width).toBeGreaterThan(before.width * 1.2);
    await expect(stage).not.toHaveAttribute("data-zooming", "true");
    const after = await sourcePoint();
    expect(Math.abs(before.x - after.x) * sourceWidth).toBeLessThan(3);
    expect(Math.abs(before.y - after.y) * sourceHeight).toBeLessThan(3);
    await modal.getByRole("button", { name: "Pan tool", exact: true }).click();
    const artwork = modal.getByAltText("Crop source", { exact: true });
    const beforePan = await artwork.boundingBox();
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 55, point.y + 40, { steps: 10 });
    await page.mouse.up();
    const afterPan = await artwork.boundingBox();
    expect(afterPan.x - beforePan.x).toBeCloseTo(55, 0);
    expect(afterPan.y - beforePan.y).toBeCloseTo(40, 0);
    const panned = await selectionInSourcePixels(page);
    for (const key of ["x", "y", "width", "height"]) expect(Math.abs(panned[key] - initial[key])).toBeLessThan(1);
    await modal.getByRole("button", { name: "Crop tool", exact: true }).click();
    await stage.focus();
    await page.keyboard.down("Space");
    await expect(stage).toHaveAttribute("data-tool", "hand");
    await page.keyboard.up("Space");
    await expect(stage).toHaveAttribute("data-tool", "crop");
    await page.keyboard.press("0");
    await expect(stage).not.toHaveAttribute("data-zooming", "true");
    const fitted = await page.getByAltText("Crop source", { exact: true }).boundingBox();
    expect(fitted.width).toBeLessThan(bounds.width);
    expect(fitted.height).toBeLessThan(bounds.height);
    await page.screenshot({ path: `test-results/crop-navigation-${mode}.png` });
  });
}

for (const mode of ["standard", "logo", "pattern"]) {
  test(`${mode} crop keeps its source geometry through drag, resize, zoom and reset`, async ({ page }) => {
    await setupCrop(page, mode);
    const selection = await drawCrop(page);
    const initial = await selectionInSourcePixels(page);
    await page.locator(".crop-workspace-modal").getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(async () => {
      const box = await page.getByAltText("Crop source", { exact: true }).boundingBox();
      return page.locator(".crop-zoom-controls strong").textContent().then(text => text === `${Math.round(box.width / sourceWidth * 100)}%`);
    }).toBe(true);
    await expect(page.locator(".crop-canvas-stage")).not.toHaveAttribute("data-zooming", "true");
    const zoomed = await selectionInSourcePixels(page);
    for (const key of ["x", "y", "width", "height"]) expect(Math.abs(zoomed[key] - initial[key])).toBeLessThan(1);

    const beforeMove = await selection.boundingBox();
    await page.mouse.move(beforeMove.x + beforeMove.width / 2, beforeMove.y + beforeMove.height / 2);
    await page.mouse.down();
    await page.mouse.move(beforeMove.x + beforeMove.width / 2 + 32, beforeMove.y + beforeMove.height / 2 + 20, { steps: 12 });
    await page.mouse.up();
    const moved = await selection.boundingBox();
    expect(moved.x - beforeMove.x).toBeCloseTo(32, 0);
    expect(moved.y - beforeMove.y).toBeCloseTo(20, 0);

    await selection.locator('.ReactCrop__drag-handle[data-ord="e"]').hover();
    await page.mouse.down();
    await page.mouse.move(moved.x + moved.width - 28, moved.y + moved.height / 2, { steps: 12 });
    await page.mouse.up();
    const resized = await selection.boundingBox();
    expect(resized.width).toBeLessThan(moved.width - 25);
    expect(resized.height).toBeCloseTo(moved.height, 0);

    await selection.focus();
    await page.keyboard.press("ArrowRight");
    const keyboardMoved = await selection.boundingBox();
    expect(keyboardMoved.x).toBeGreaterThan(resized.x);
    await expect(page.locator(".crop-toolbar-right > span")).not.toHaveText("No selection");
    await page.getByRole("button", { name: "Reset selection", exact: true }).click();
    await expect(selection).toHaveCount(0);
    await expect(page.locator(".crop-toolbar-right > span")).toHaveText("No selection");
    await drawCrop(page);
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(selection).toHaveCount(0);
    await expect(page.locator(".crop-canvas-stage")).not.toHaveAttribute("data-zooming", "true");
    const resetSource = await page.getByAltText("Crop source", { exact: true }).boundingBox();
    await expect(page.locator(".crop-zoom-controls strong")).toHaveText(`${Math.round(resetSource.width / sourceWidth * 100)}%`);
  });
}

test("toolbar zoom keeps Space pan available and artwork reachable at the edge", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setupCrop(page);
  const modal = page.locator(".crop-workspace-modal");
  const stage = modal.locator(".crop-canvas-stage");
  const image = modal.getByAltText("Crop source", { exact: true });
  const frame = await stage.boundingBox();
  await modal.getByRole("button", { name: "Zoom out", exact: true }).click();
  await page.keyboard.down("Space");
  await expect(stage).toHaveAttribute("data-tool", "hand");
  const y = frame.y + frame.height / 2;
  await page.mouse.move(frame.x + 10, y);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width - 5, y, { steps: 6 });
  const edge = await image.boundingBox();
  expect(frame.x + frame.width - edge.x).toBeCloseTo(48, 0);
  await page.mouse.move(frame.x + frame.width - 25, y);
  expect((await image.boundingBox()).x).toBeCloseTo(edge.x - 20, 0);
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect(stage).toHaveAttribute("data-tool", "crop");
  await page.keyboard.press("0");
  const fitted = await image.boundingBox();
  expect(fitted.x + fitted.width / 2).toBeCloseTo(frame.x + frame.width / 2, 0);
});

test("applying a crop after zoom exports the selected source pixels with the existing upload contract", async ({ page }) => {
  await setupCrop(page);
  let uploadRequest;
  let savedCrop;
  let uploadedImage;
  await page.route("**/api/upload-url", route => {
    uploadRequest = route.request().postDataJSON();
    return route.fulfill({ json: { uploadUrl: "https://crop.test/upload", publicUrl: "https://crop.test/uploads/1796889600001_crop_1796889600000.jpg" } });
  });
  await page.route("https://crop.test/upload", route => {
    uploadedImage = route.request().postDataBuffer();
    return route.fulfill({ status: 200, body: "" });
  });
  await page.route("**/api/crop", route => {
    savedCrop = route.request().postDataJSON();
    return route.fulfill({ json: { success: true } });
  });
  await drawCrop(page);
  await expect(page.getByRole("status").filter({ hasText: "Crop input" })).toContainText("Below 1K");
  await page.locator(".crop-workspace-modal").getByRole("button", { name: "Zoom in", exact: true }).click();
  const expected = await selectionInSourcePixels(page);
  await page.getByRole("button", { name: "Apply crop", exact: true }).click();
  await expect(page.locator(".crop-workspace-modal")).toHaveCount(0);
  expect(uploadRequest).toMatchObject({ contentType: "image/png", fileName: expect.stringMatching(/\.png$/), purpose: "standard" });
  const remembered = await page.evaluate(() => JSON.parse(sessionStorage.getItem("garment:source:crop-test")));
  expect(remembered.source).toBe("https://crop.test/source.svg");
  expect(remembered.rect.width * sourceWidth).toBeCloseTo(expected.width, 0);
  expect(remembered.rect.height * sourceHeight).toBeCloseTo(expected.height, 0);
  expect(savedCrop).toEqual({
    projectId: "crop-test", croppedImageUrl: "https://crop.test/uploads/1796889600001_crop_1796889600000.jpg",
    expected: { original_image_url: "https://crop.test/source.svg", generated_image_url: null, upscaled_image_url: null, svg_url: null },
  });
  await page.route("**/rest/v1/projects?**", route => route.fulfill({ json: {
    id: "crop-test", name: "Crop test", trace_type: "mockup", original_image_url: savedCrop.croppedImageUrl, generated_image_url: null,
  } }));
  await page.reload();
  await expect(page.getByRole("button", { name: /Run Auto-Trace/ })).toBeEnabled();
  await expect(page.locator(".crop-workspace-modal")).toHaveCount(0);
  const metadata = await sharp(uploadedImage).metadata();
  expect(metadata.format).toBe("png");
  expect(Math.abs(metadata.width - expected.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(metadata.height - expected.height)).toBeLessThanOrEqual(1);
  const { data, info } = await sharp(uploadedImage).raw().toBuffer({ resolveWithObject: true });
  const topLeft = [...data.subarray((10 * info.width + 10) * info.channels, (10 * info.width + 10) * info.channels + 3)];
  const bottomRightIndex = ((info.height - 10) * info.width + info.width - 10) * info.channels;
  const bottomRight = [...data.subarray(bottomRightIndex, bottomRightIndex + 3)];
  expect(topLeft[0]).toBeGreaterThan(180);
  expect(topLeft[1]).toBeLessThan(60);
  expect(bottomRight[0]).toBeLessThan(60);
  expect(bottomRight[2]).toBeGreaterThan(180);
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  await page.getByRole("button", { name: "Crop", exact: true }).click();
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click();
  await page.getByRole("button", { name: "Use full image" }).click();
  await expect(page.getByAltText("Crop source")).toHaveAttribute("src", /source\.svg$/);
  await page.getByRole("button", { name: "Use saved crop" }).click();
  await expect(page.getByAltText("Crop source")).toHaveAttribute("src", /crop_1796889600000\.jpg$/);
});

for (const copy of [true, false]) {
  test(`recrop waits for confirmation and ${copy ? "creates an independent project" : "replaces only on explicit request"}`, async ({ page }) => {
    const artwork = { width: 4000, height: 2000 };
    artwork.buffer = await sharp({ create: { ...artwork, channels: 3, background: "#929591" } }).jpeg().toBuffer();
    await setupCrop(page, "mockup", true, artwork, {
      generated_image_url: "https://crop.test/flat.png", ai_prompt: "ERASE_LOGOS",
      svg_url: "https://crop.test/vector.svg",
    });
    const url = "https://crop.test/uploads/1796889600001_crop_1796889600000.jpg";
    const writes = [];
    let uploaded;
    await page.route("**/api/upload-url", route => {
      writes.push("sign");
      return route.fulfill({ json: { uploadUrl: "https://crop.test/upload", publicUrl: url } });
    });
    await page.route("https://crop.test/upload", route => {
      uploaded = route.request().postDataBuffer();
      return route.fulfill({ status: 200, body: "" });
    });
    await page.route(/\/api\/(upload|crop|trace)$/, route => {
      writes.push([new URL(route.request().url()).pathname, route.request().postDataJSON()]);
      return route.fulfill({ json: { success: true, projectId: "copy-test" } });
    });
    await drawCrop(page);
    const hint = page.getByRole("status").filter({ hasText: "Crop input" });
    await expect(hint).toContainText("Full crop resolution retained");
    const expected = await hint.locator("strong").innerText();
    const apply = page.getByRole("button", { name: "Apply crop", exact: true });
    const prompt = page.getByRole("dialog", { name: "Keep your current results?" });
    await apply.click();
    await expect(prompt).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(prompt).toBeHidden();
    expect(writes).toEqual([]);
    await apply.click();
    await prompt.getByRole("button", { name: copy ? "Create new version" : "Replace current results" }).click();
    await expect(page.locator(".crop-workspace-modal")).toHaveCount(0);
    const { width, height } = await sharp(uploaded).metadata();
    expect(expected).toContain(`${width} × ${height} px`);
    expect(width).toBeGreaterThan(1536);
    expect(width).toBeLessThanOrEqual(4096);
    if (copy) {
      expect(writes).toEqual(["sign", ["/api/upload", {
        imageUrl: url, projectName: "Crop test (copy)", traceType: "mockup_erase", requestId: expect.any(String),
      }]]);
      await expect(page).toHaveURL(/\/workspace\/copy-test$/);
    } else {
      expect(writes).toEqual(["sign", ["/api/crop", {
        projectId: "crop-test", croppedImageUrl: url, expected: {
          original_image_url: "https://crop.test/source.svg", generated_image_url: "https://crop.test/flat.png",
          upscaled_image_url: null, svg_url: "https://crop.test/vector.svg",
        },
      }]]);
      await expect(page.getByRole("button", { name: "Compare", exact: true })).toBeDisabled();
    }
  });
}

for (const mode of ["mockup", "logo"]) {
  test(`${mode} crop zoom stays pinned at edges and fits a panned selection`, async ({page}) => {
    await setupCrop(page, mode);
    const modal=page.locator(".crop-workspace-modal"), stage=page.locator(".crop-canvas-stage"), image=page.getByAltText("Crop source",{exact:true});
    const selection=await drawCrop(page);const crop=await selectionInSourcePixels(page);
    const bounds=await stage.boundingBox();const point={x:bounds.x+bounds.width*.2,y:bounds.y+bounds.height*.2};
    const atPoint=async()=>{const r=await image.boundingBox();return {x:(point.x-r.x)/r.width*sourceWidth,y:(point.y-r.y)/r.height*sourceHeight,width:r.width}};
    const before=await atPoint();await page.mouse.move(point.x,point.y);await page.mouse.wheel(0,240);await expect(stage).not.toHaveAttribute("data-zooming","true");
    await expect.poll(async()=> (await atPoint()).width).toBeLessThan(before.width*.9);
    await expect(stage).not.toHaveAttribute("data-zooming","true");const out=await atPoint();expect(Math.abs(out.x-before.x)).toBeLessThan(3);expect(Math.abs(out.y-before.y)).toBeLessThan(3);
    await page.mouse.wheel(0,-240);await expect.poll(async()=> (await atPoint()).width).toBeGreaterThan(out.width*1.15);await expect(stage).not.toHaveAttribute("data-zooming","true");
    const back=await atPoint();expect(Math.abs(back.x-before.x)).toBeLessThan(3);expect(Math.abs(back.y-before.y)).toBeLessThan(3);
    await modal.getByRole("button",{name:"Pan tool",exact:true}).click();const old=await image.boundingBox();
    await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+70,point.y+50,{steps:8});await page.mouse.up();
    const moved=await image.boundingBox();expect(moved.x-old.x).toBeCloseTo(70,0);expect(moved.y-old.y).toBeCloseTo(50,0);
    await modal.getByRole("button",{name:"Zoom to selection",exact:true}).click();await expect(stage).not.toHaveAttribute("data-zooming","true");
    const focused=await selection.boundingBox();expect(Math.abs(focused.x+focused.width/2-(bounds.x+bounds.width/2))).toBeLessThan(3);expect(Math.abs(focused.y+focused.height/2-(bounds.y+bounds.height/2))).toBeLessThan(3);
    const finalCrop=await selectionInSourcePixels(page);for(const key of ["x","y","width","height"])expect(Math.abs(finalCrop[key]-crop[key])).toBeLessThan(1);
    await modal.getByRole("button",{name:"Fit image",exact:true}).click();await expect(stage).not.toHaveAttribute("data-zooming","true");
    const fitted=await image.boundingBox();expect(Math.abs(fitted.x+fitted.width/2-(bounds.x+bounds.width/2))).toBeLessThan(3);expect(Math.abs(fitted.y+fitted.height/2-(bounds.y+bounds.height/2))).toBeLessThan(3);
    await page.screenshot({path:`output/crop-smooth-zoom-${mode}.png`});
  });
}

test("crop reduced-motion zoom responds immediately and keeps source pixels",async({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});await setupCrop(page,"logo");await drawCrop(page);const crop=await selectionInSourcePixels(page);
  const stage=page.locator(".crop-canvas-stage");await page.locator(".crop-workspace-modal").getByRole("button",{name:"Zoom in",exact:true}).click();await expect(stage).not.toHaveAttribute("data-zooming","true");
  const after=await selectionInSourcePixels(page);for(const key of ["x","y","width","height"])expect(Math.abs(after[key]-crop[key])).toBeLessThan(1);
});

test("crop wheel animates continuously and reverses without shifting source selection",async({page})=>{
  await setupCrop(page,"mockup");await drawCrop(page);const crop=await selectionInSourcePixels(page);
  const stage=page.locator(".crop-canvas-stage"), image=page.getByAltText("Crop source",{exact:true});const bounds=await stage.boundingBox();
  await page.evaluate(({crop,width,height})=>{
    window.cropZoomSamples=[];window.sampleCropZoom=true;
    const sample=()=>{
      if(!window.sampleCropZoom)return;
      const root=document.querySelector('.designer-crop'),image=root.querySelector('img').getBoundingClientRect(),selection=root.querySelector('.ReactCrop__crop-selection').getBoundingClientRect();
      const current={x:(selection.x-image.x)/image.width*width,y:(selection.y-image.y)/image.height*height,width:selection.width/image.width*width,height:selection.height/image.height*height};
      window.cropZoomSamples.push({width:image.width,error:Math.max(...Object.keys(crop).map(key=>Math.abs(crop[key]-current[key])))});requestAnimationFrame(sample);
    };requestAnimationFrame(sample);
  },{crop,width:sourceWidth,height:sourceHeight});
  const before=await image.boundingBox();await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.wheel(0,-120);
  await expect.poll(async()=> (await image.boundingBox()).width).toBeGreaterThan(before.width*1.05);
  const turning=await image.boundingBox();await page.mouse.wheel(0,120);
  await expect.poll(async()=> (await image.boundingBox()).width).toBeLessThan(turning.width*.99);
  await expect(stage).not.toHaveAttribute("data-zooming","true");
  const samples=await page.evaluate(()=>{window.sampleCropZoom=false;return window.cropZoomSamples});
  expect(new Set(samples.map(sample=>sample.width.toFixed(2))).size).toBeGreaterThan(3);
  expect(Math.max(...samples.map(sample=>sample.error))).toBeLessThan(1);
  const base=await image.boundingBox();await page.keyboard.down("Control");await page.mouse.wheel(0,-8);await page.keyboard.up("Control");
  await expect.poll(async()=> (await image.boundingBox()).width).toBeGreaterThan(base.width*1.02);await expect(stage).not.toHaveAttribute("data-zooming","true");
  // Move the mouse to a different part of the artwork during active zoom.
  // Sample the same artwork point on every animation frame, not just at rest.
  const drift = await stage.evaluate(async stageElement => {
    const image = stageElement.querySelector("img");
    const bounds = stageElement.getBoundingClientRect();
    const wheelAt = (x, y, deltaY) => stageElement.dispatchEvent(new WheelEvent("wheel", {
      clientX: x, clientY: y, deltaY, bubbles: true, cancelable: true,
    }));
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    wheelAt(bounds.left + bounds.width * .32, bounds.top + bounds.height * .34, -120);
    await frame();
    await frame();
    const point = { x: Math.round(bounds.left + bounds.width * .71), y: Math.round(bounds.top + bounds.height * .66) };
    const before = image.getBoundingClientRect();
    const source = { x: (point.x - before.left) / before.width, y: (point.y - before.top) / before.height };
    wheelAt(point.x, point.y, 120);
    let maxDrift = 0;
    for (let i = 0; i < 20; i++) {
      await frame();
      const rect = image.getBoundingClientRect();
      maxDrift = Math.max(maxDrift, Math.abs(rect.left + source.x * rect.width - point.x),
        Math.abs(rect.top + source.y * rect.height - point.y));
    }
    return maxDrift;
  });
  expect(drift).toBeLessThan(.2);
  await page.screenshot({path:"output/crop-smooth-zoom-ui.png"});
});
