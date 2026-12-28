import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { initializeCanvas, readPsd } from "ag-psd";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const portraitSvg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="600" height="1200" viewBox="0 0 600 1200">
    <rect width="600" height="1200" fill="#b50018" />
    <path d="M80 1100L300 90l220 1010z" fill="#111" />
    <circle cx="300" cy="540" r="120" fill="#eee" />
  </svg>
`;

test("the PSD guide shows at most once in 24 hours across Garment projects and tabs", async ({ page, context }) => {
  const start = Date.UTC(2026, 11, 10, 8);
  const day = 24 * 60 * 60 * 1000;
  const key = "desaynclaw:workspace-guide:garment-export-psd:last-shown";
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    localStorage.setItem("cookie_consent", "declined");
  });
  await context.route("**/rest/v1/projects*", route => route.fulfill({ json: {
    id: new URL(route.request().url()).searchParams.get("id")?.slice(3),
    name: "Garment guide test", trace_type: "mockup",
    original_image_url: "https://assets.test/crop.svg", generated_image_url: "https://assets.test/generated.svg",
  } }));
  await context.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/svg+xml", body: portraitSvg }));

  await page.clock.setFixedTime(start);
  await page.goto("/workspace/guide-first");
  const guide = page.getByRole("dialog", { name: "Export as PSD" });
  await expect(guide).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(String(start));

  const secondTab = await context.newPage();
  await secondTab.clock.setFixedTime(start + day - 1);
  const secondGuide = secondTab.getByRole("dialog", { name: "Export as PSD" });
  await secondTab.goto("/workspace/guide-second");
  await expect(secondTab.locator(".garment-canvas-pane").first()).toBeVisible();
  await expect(secondGuide).toBeHidden();
  await guide.getByRole("button", { name: "Got it" }).click();
  await secondTab.reload();
  await expect(secondTab.locator(".garment-canvas-pane").first()).toBeVisible();
  await expect(secondGuide).toBeHidden();
  expect(await secondTab.evaluate(key => localStorage.getItem(key), key)).toBe(String(start));

  await secondTab.clock.setFixedTime(start + day);
  await secondTab.reload();
  await expect(secondGuide).toBeVisible();
  expect(await secondTab.evaluate(key => localStorage.getItem(key), key)).toBe(String(start + day));
});

test("Pattern Workspace keeps the shared production tools with pattern-specific guidance", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    localStorage.setItem("cookie_consent", "declined");
  });

  await page.route("**/rest/v1/projects*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "pattern-workspace-test",
        name: "Pattern workspace test",
        original_image_url: "https://assets.test/crop_pattern.svg",
        generated_image_url: "https://assets.test/generated.svg",
        upscaled_image_url: "https://assets.test/upscaled.svg",
        svg_url: "https://assets.test/output.svg",
        trace_type: "pattern",
        ai_prompt: "PATTERN_PRESERVE",
      }),
    });
  });

  await page.route("**/api/proxy?*", async (route) => {
    await route.fulfill({ status: 200, contentType: "image/svg+xml", body: portraitSvg });
  });

  await page.goto("/workspace/pattern-workspace-test");

  await expect(page.getByText("PATTERN WORKSPACE", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "1. PATTERN RETRACE" })).toBeVisible();
  await expect(page.getByText("AI Retrace Settings", { exact: true })).toBeVisible();
  await expect(page.getByText("Crop to the exact artwork boundary before retracing.", { exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Before printing" })).toContainText("Check the edges where the pattern repeats.");
  await expect(page.getByText("Maya", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Export as SVG/i })).toBeEnabled();
  await page.getByRole("button", { name: "Close panel", exact: true }).click();
  await expect(page.locator(".garment-settings-content")).toHaveAttribute("inert", "");
  await page.getByRole("button", { name: "Open AI Trace Settings" }).click();
  await expect(page.getByRole("button", { name: "Close panel", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "Download all (ZIP)" })).toBeEnabled();
  await expect(page.getByRole("button", { name: /Palette Preview/i })).toBeEnabled();
  await expect(page.getByRole("button", { name: /Before.*After Compare/i })).toBeEnabled();
  for (const height of [1000, 910, 800, 720, 640, 600]) {
    await page.setViewportSize({ width: 1800, height });
    await page.evaluate(() => document.fonts.ready);
    const guide = page.getByRole("complementary", { name: "Before printing" });
    await expect(guide.getByRole("button", { name: "Inspect print readiness" })).toBeVisible();
    await expect(guide).toBeInViewport({ ratio: 1 });
  }
});

test("print inspector checks the HD raster without moving the sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 640 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    localStorage.setItem("cookie_consent", "declined");
    localStorage.setItem("desaynclaw:workspace-guide:garment-export-psd:last-shown", String(Date.now()));
  });
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 1800;
    const context = canvas.getContext("2d");
    context.fillRect(0, 0, 1200, 1800);
    context.clearRect(1199, 1799, 1, 1);
    return canvas.toDataURL().split(",")[1];
  });
  const project = {
    id: "print-test", trace_type: "mockup", name: "Print test",
    original_image_url: "https://assets.test/crop_123.jpg",
    generated_image_url: "https://assets.test/flat.svg",
    upscaled_image_url: "https://assets.test/hd.png",
    svg_url: "https://assets.test/output.svg",
  };
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: project }));
  await page.route("**/api/proxy?*", route => route.fulfill(route.request().url().endsWith("hd.png")
    ? { contentType: "image/png", body: Buffer.from(png, "base64") }
    : { contentType: "image/svg+xml", body: portraitSvg }));
  await page.goto("/workspace/print-test");
  const card = page.getByRole("complementary", { name: "Before printing" });
  const inspect = card.getByRole("button", { name: "Inspect print readiness" });
  await expect(inspect).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(card).toBeInViewport({ ratio: 1 });
  const rect = await card.boundingBox();
  await inspect.click();
  const dialog = page.getByRole("dialog", { name: "Print Readiness Inspector" });
  await expect(dialog).toContainText("1200 × 1800 px");
  await expect(dialog).toContainText("Detected");
  await dialog.getByLabel("Width").fill("4");
  await expect(dialog.getByLabel("Height")).toHaveAttribute("placeholder", "6");
  await expect(dialog).toContainText("Meets your resolution target");
  await dialog.getByLabel("Unit").selectOption("cm");
  await expect(dialog.getByLabel("Width")).toHaveValue("10.16");
  await dialog.getByLabel("Height").fill("20");
  await expect(dialog).toContainText("Below target");
  await expect(dialog).toContainText("Doesn’t match");
  await expect(dialog).toContainText("15.24 cm at this width");
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  expect(await card.boundingBox()).toEqual(rect);

  project.upscaled_image_url = null;
  project.generated_image_url = null;
  await page.reload();
  await inspect.click();
  await expect(dialog).toContainText("Only the SVG is available");
  await expect(dialog.getByLabel("Width")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close inspector" }).click();
  await expect(dialog).toHaveCount(0);
});

async function mockExportSession(page) {
  const user = { id: "garment-export-user", email: "garment-export@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const session = { access_token: `${encode({ alg: "HS256" })}.${encode({ sub: user.id, exp: expires })}.test`, refresh_token: "test", token_type: "bearer", expires_at: expires, user };
  const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  await page.addInitScript(({ key, data }) => {
    document.cookie = `${key}=base64-${data}; path=/; SameSite=Lax`;
  }, { key: `sb-${ref}-auth-token`, data: encode(session) });
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
}

test("zoomed portrait artwork pans without resizing either canvas pane", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 1000 });
  await mockExportSession(page);
  let handoffs = 0;
  let releaseHandoff;
  const handoffResponse = new Promise(resolve => { releaseHandoff = resolve; });
  await page.route("**/api/design-extract?scope=access", route => route.fulfill({ json: { enabled: true } }));
  let linkedDesignId = null;
  await page.route("**/api/design-extract?scope=garment&*", route => route.fulfill({ json: { projectId: linkedDesignId } }));
  await page.route(url => url.pathname === "/api/design-extract" && !url.search, async route => {
    handoffs++;
    await handoffResponse;
    return route.fulfill({ status: 400, json: { error: "Test handoff intercepted" } });
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    const nativeMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query) => query === "(pointer: coarse)"
      ? { ...nativeMatchMedia(query), matches: false }
      : nativeMatchMedia(query);
    localStorage.setItem("cookie_consent", "declined");
  });

  await page.route("**/rest/v1/projects*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "canvas-navigation-test",
        name: "Canvas navigation test",
        original_image_url: "https://assets.test/original.svg",
        generated_image_url: "https://assets.test/generated.svg",
        upscaled_image_url: "https://assets.test/upscaled.svg",
        svg_url: "https://assets.test/output.svg",
        trace_type: "standard",
      }),
    });
  });

  await page.route("**/api/proxy?*", async (route) => {
    await route.fulfill({ status: 200, contentType: "image/svg+xml", body: portraitSvg });
  });

  await page.goto("/workspace/canvas-navigation-test");
  const psdGuide = page.getByRole("dialog", { name: "Export as PSD" });
  await expect.poll(() => psdGuide.locator("video").evaluate(video =>
    video.loop && video.muted && video.currentTime > 0)).toBe(true);
  await psdGuide.getByRole("button", { name: "Got it" }).click();
  await expect(psdGuide).toBeHidden();
  await expect(psdGuide.locator("video")).toHaveCount(0);
  const panes = page.locator(".garment-canvas-pane");
  await expect(panes).toHaveCount(2);
  await expect(panes.first()).toBeVisible();

  const initialWidths = await panes.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().width));
  expect(Math.abs(initialWidths[0] - initialWidths[1])).toBeLessThanOrEqual(1);

  const leftSurface = page.locator(".workspace-canvas-surface").first();
  const box = await leftSurface.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let index = 0; index < 8; index += 1) {
    await page.mouse.wheel(0, -180);
  }

  await expect(page.locator(".workspace-zoom-value")).toHaveText(/(?:4\d\d|500)%/);
  await page.waitForTimeout(250);

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 180, box.y + box.height / 2 - 120, { steps: 12 });
  await page.mouse.up();

  const result = await page.evaluate(() => {
    const paneElements = [...document.querySelectorAll(".garment-canvas-pane")];
    const surfaces = [...document.querySelectorAll(".workspace-canvas-surface")];
    const zoomSpaces = [...document.querySelectorAll(".workspace-canvas-zoom-space")];
    const artworks = [...document.querySelectorAll(".workspace-canvas-artwork")];
    return {
      paneWidths: paneElements.map((element) => element.getBoundingClientRect().width),
      surfaceWidths: surfaces.map((element) => element.clientWidth),
      scrollLeft: surfaces.map((element) => element.scrollLeft),
      scrollTop: surfaces.map((element) => element.scrollTop),
      horizontalMargins: zoomSpaces.map((space, index) => (
        space.getBoundingClientRect().width - artworks[index].getBoundingClientRect().width
      )),
    };
  });

  expect(Math.abs(result.paneWidths[0] - result.paneWidths[1])).toBeLessThanOrEqual(1);
  expect(Math.abs(result.paneWidths[0] - initialWidths[0])).toBeLessThanOrEqual(1);
  expect(Math.abs(result.surfaceWidths[0] - result.surfaceWidths[1])).toBeLessThanOrEqual(1);
  expect(Math.abs(result.scrollLeft[0] - result.scrollLeft[1])).toBeLessThanOrEqual(1);
  expect(Math.abs(result.scrollTop[0] - result.scrollTop[1])).toBeLessThanOrEqual(1);
  expect(result.horizontalMargins.every((margin) => margin >= 47 && margin <= 49)).toBe(true);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as PSD", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.psd$/);
  const psd = readPsd(await readFile(await file.path()), {
    skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true,
  });
  expect(psd).toMatchObject({ width: 600, height: 1200, children: [{ name: "Garment artwork" }] });
  const shapes = psd.children[0].children;
  expect(shapes).toHaveLength(3);
  expect(shapes.every(shape => shape.vectorMask?.paths.length > 0)).toBe(true);

  const denseSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1200">${'<rect width="8" height="8" fill="#123"/>'.repeat(2001)}</svg>`;
  const outputProxy = url => url.pathname === "/api/proxy" && url.searchParams.get("url") === "https://assets.test/output.svg";
  await page.route(outputProxy, route => route.fulfill({ contentType: "image/svg+xml", body: denseSvg }), { times: 1 });
  const psdButton = page.getByRole("button", { name: "Export as PSD", exact: true });
  const denseDownload = page.waitForEvent("download");
  await psdButton.click();
  const densePsd = readPsd(await readFile(await (await denseDownload).path()), {
    skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true,
  });
  expect(densePsd.children[0].children).toHaveLength(2001);
  expect(densePsd.children[0].children.every(layer => layer.vectorMask && !layer.placedLayer)).toBe(true);

  const gradientSvg = portraitSvg.replace("<rect", '<defs><linearGradient id="paint"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><rect').replace('fill="#b50018"', 'fill="url(#paint)"');
  await page.route(outputProxy, route => route.fulfill({ contentType: "image/svg+xml", body: gradientSvg }), { times: 1 });
  const gradientDownload = page.waitForEvent("download");
  await psdButton.click();
  const gradientPsd = readPsd(await readFile(await (await gradientDownload).path()), {
    skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true,
  });
  expect(gradientPsd.children[0].children[0].vectorFill).toMatchObject({
    type: "solid", style: "linear",
    colorStops: [{ color: { r: 255, g: 0, b: 0 } }, { color: { r: 0, g: 0, b: 255 } }],
  });
  expect(gradientPsd.children[0].children[0].vectorMask.paths).toHaveLength(1);

  const transformedSvg = gradientSvg.replace('<linearGradient id="paint">',
    '<linearGradient id="paint" gradientUnits="userSpaceOnUse" x1="35" y1="20" x2="415" y2="260" gradientTransform="translate(40 70) skewX(25)">');
  await page.route(outputProxy, route => route.fulfill({ contentType: "image/svg+xml", body: transformedSvg }), { times: 1 });
  const transformedDownload = page.waitForEvent("download");
  await psdButton.click();
  initializeCanvas(() => { throw new Error("This test reads PSD pixels as bytes"); },
    (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
  const transformedPsd = readPsd(await readFile(await (await transformedDownload).path()), {
    useImageData: true, skipLayerImageData: true, skipThumbnail: true,
  });
  const gradientShape = transformedPsd.children[0].children[0];
  expect(gradientShape.vectorFill).toMatchObject({ type: "solid", style: "linear", align: true });
  expect(gradientShape.vectorFill.angle).not.toBe(0);
  expect(gradientShape.vectorMask.paths).toHaveLength(1);
  expect(gradientShape.placedLayer).toBeUndefined();
  const samplePoints = [[70, 150], [250, 50], [390, 120], [550, 100]];
  const svgPixels = await page.evaluate(async ({ svg, points }) => {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
    } finally {
      URL.revokeObjectURL(url);
    }
  }, { svg: transformedSvg, points: samplePoints });
  for (const [index, [x, y]] of samplePoints.entries()) {
    const offset = (y * transformedPsd.width + x) * 4;
    const psdPixel = transformedPsd.imageData.data.slice(offset, offset + 4);
    svgPixels[index].forEach((channel, i) => expect(Math.abs(psdPixel[i] - channel)).toBeLessThanOrEqual(2));
  }

  const radialSvg = gradientSvg.replaceAll("linearGradient", "radialGradient");
  await page.route(outputProxy, route => route.fulfill({ contentType: "image/svg+xml", body: radialSvg }), { times: 1 });
  await psdButton.click();
  await expect(page.getByRole("alert").filter({ hasText: "missing inline linear gradient stops" })).toBeVisible();

  await page.route(outputProxy, route => route.fulfill({ status: 502 }), { times: 1 });
  await psdButton.click();
  const alert = page.getByRole("alert").filter({ hasText: "Could not load the SVG for Photoshop export." });
  await expect(alert).toBeVisible();
  const panel = await page.locator(".workspace-properties-panel").boundingBox();
  const callout = await alert.boundingBox();
  expect(callout.x + callout.width).toBeLessThan(panel.x);
  await page.getByRole("button", { name: "Dismiss message" }).click();
  await expect(alert).toHaveCount(0);
  const tools = page.locator(".garment-stage-tools");
  for (const width of [900, 1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: 720 });
    const zoom = await tools.getByRole("toolbar", { name: "Canvas zoom controls" }).boundingBox();
    for (const name of ["Crop", "Compare", "Palette"]) {
      const tool = tools.getByRole("button", { name, exact: true });
      await expect(tool).toBeInViewport({ ratio: 1 });
      const box = await tool.boundingBox();
      expect(box.x + box.width, `${name} clears zoom at ${width}px`).toBeLessThan(zoom.x);
    }
    const title = await page.locator(".studio-title-wrap h1").boundingBox();
    const actions = await page.locator(".studio-top-actions").boundingBox();
    expect(title.x + title.width).toBeLessThan(actions.x);
  }
  const settings = page.locator(".workspace-properties-panel .pp-scroll-region");
  for (const height of [1000, 760, 680, 600]) {
    await page.setViewportSize({ width: 1440, height });
    await expect(settings.getByRole("complementary", { name: "Before printing" })).toBeInViewport({ ratio: 1 });
    await expect.poll(() => settings.evaluate(region => region.scrollHeight - region.clientHeight), {
      message: `Garment settings fit at ${height}px`,
    }).toBeLessThanOrEqual(1);
  }
  const extract = page.getByRole("button", { name: "Extract design elements", exact: true });
  await expect(extract.getByText("New", { exact: true })).toBeVisible();
  await extract.click();
  const confirmation = page.getByRole("dialog", { name: "Open Design Extract?" });
  await expect(confirmation).toBeVisible();
  expect(handoffs).toBe(0);
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(extract).toBeFocused();
  expect(handoffs).toBe(0);
  await extract.click();
  await confirmation.getByRole("button", { name: "Continue" }).click();
  const opening = page.getByRole("dialog", { name: "Opening Design Extract" });
  try {
    await expect(opening).toBeVisible();
    await expect(opening).toBeInViewport({ ratio: 1 });
    await expect(opening.getByRole("status")).toContainText("Preparing your artwork");
    await expect.poll(() => opening.locator("svg").evaluate(svg => getComputedStyle(svg.parentElement, "::before").animationName)).not.toBe("none");
    await expect.poll(() => handoffs).toBe(1);
  } finally {
    releaseHandoff();
  }
  await expect(opening).toHaveCount(0);
  linkedDesignId = "linked-design";
  await page.reload();
  await expect(psdGuide).toBeHidden();
  await expect(extract).toHaveCount(0);
  await page.getByRole("button", { name: "Already in Design Extract" }).click();
  await expect(page).toHaveURL(/\/design-extract\/linked-design$/);
  expect(handoffs).toBe(1);
});

test("stage switch keeps the shared animation visible until the preview is decoded", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.setItem("cookie_consent", "declined");
  });

  await page.route("**/rest/v1/projects*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "preview-transition-test",
        name: "Preview transition test",
        original_image_url: "https://assets.test/original.svg",
        generated_image_url: "https://assets.test/generated.svg",
        upscaled_image_url: "https://assets.test/upscaled.svg",
        svg_url: "https://assets.test/output.svg",
        trace_type: "standard",
      }),
    });
  });

  let releaseOutput;
  const outputReady = new Promise(resolve => { releaseOutput = resolve; });
  await page.route("**/api/proxy?*", async (route) => {
    if (route.request().url().includes("output.svg")) {
      await outputReady;
    }
    await route.fulfill({ status: 200, contentType: "image/svg+xml", body: portraitSvg });
  });

  await page.goto("/workspace/preview-transition-test");
  const canvas = page.locator(".garment-canvas-grid .workspace-canvas-surface");
  await expect(canvas).toHaveCount(2);
  for (const surface of await canvas.all()) {
    await expect(surface).toHaveCSS("background-color", "rgb(17, 19, 21)");
    await expect(surface).toHaveCSS("background-size", "24px 24px");
    await expect(surface).toHaveCSS("background-image", /radial-gradient\(circle, rgba\(244, 244, 241, 0\.08\) 0px, rgba\(244, 244, 241, 0\.08\) 0\.75px, .*0\.9px\)/);
  }
  await page.getByRole("dialog", { name: "Export as PSD" }).getByRole("button", { name: "Got it" }).click();
  await expect(page.locator(".garment-canvas-pane.is-output .workspace-output-raster > img")).toHaveCSS("opacity", "1");
  await page.getByRole("button", { name: "3. VECTOR SVG" }).click();

  const transition = page.getByRole("status", { name: "Preparing preview" });
  try {
    await expect(transition).toBeVisible();
    const backdrop = page.locator(".workspace-preview-backdrop");
    await expect(backdrop).toBeVisible();
    await expect(backdrop).toHaveAttribute("src", /upscaled\.svg/);
    await expect(backdrop).toHaveCSS("filter", "blur(4px)");
    const crest = transition.locator("[data-opening-mark] svg");
    await expect(crest).toBeVisible();
    await expect(crest).toHaveAttribute("width", "72");
    const dots = transition.locator("[data-opening-dots] > span");
    await expect(dots).toHaveCount(3);
    await expect.poll(
      () => dots.evaluateAll(nodes => Math.min(...nodes.map(dot => new DOMMatrix(getComputedStyle(dot).transform).m42))),
      { intervals: [45] }
    ).toBeLessThan(-1);
    await expect(page.locator(".garment-canvas-pane.is-output .workspace-canvas-artwork")).toHaveClass(/is-preview-preparing/);
  } finally {
    releaseOutput();
  }

  await expect(transition).toHaveCount(0, { timeout: 2500 });
  await expect(page.locator(".garment-canvas-pane.is-output .workspace-canvas-artwork svg")).toBeVisible();
});

test("Compare keeps the artwork fitted and shares export, Drive, inspection and Palette Studio tools", async ({ page }) => {
  await mockExportSession(page);
  const hd = await sharp({ create: { width: 1200, height: 2400, channels: 4, background: "#12345688" } }).png().toBuffer();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    localStorage.setItem("cookie_consent", "declined");
    localStorage.setItem("desaynclaw:workspace-guide:garment-export-psd:last-shown", String(Date.now()));
  });
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: {
    id: "compare-export", name: "Comparison", trace_type: "mockup",
    original_image_url: "https://assets.test/crop.svg", upscaled_image_url: "https://assets.test/hd.png",
    generated_image_url: "https://assets.test/flat.svg", svg_url: "https://assets.test/output.svg",
  } }));
  await page.route("https://assets.test/**", route => route.fulfill({ contentType: "image/svg+xml", body: portraitSvg }));
  await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/svg+xml", body: portraitSvg }));
  await page.route("**/*hd.png", route => route.fulfill({ contentType: "image/png", body: hd }));
  await page.route("**/api/integrations/status", route => route.fulfill({ json: { googleDrive: { connected: true } } }));
  await page.route("**/api/integrations/google-drive/export", route => route.fulfill({ json: {
    files: ["file"], folderUrl: "https://drive.google.com/test", exportSignature: "gdrive:v2:test",
  } }));
  await page.route("**/api/prepare-zip", route => route.fulfill({ status: 503, json: { error: "ZIP unavailable" } }));
  await page.goto("/workspace/compare-export");
  const open = page.getByRole("button", { name: "Compare", exact: true });
  const modal = page.getByRole("dialog", { name: "Compare artwork" });
  await expect(open).toBeEnabled();
  await expect(modal).toHaveCount(0);
  await open.click();
  const slider = modal.getByRole("slider");
  await expect(slider).toBeVisible();
  const details = modal.getByRole("region", { name: "Artwork details" });
  await expect(details.locator("dd")).toHaveText(["600 × 1200 px", "1200 × 2400 px"]);
  for (const [width, height] of [[1440, 900], [1366, 840], [1280, 786], [1024, 580], [1024, 600], [1280, 661], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    const tools = modal.getByRole("complementary", { name: "Export and tools" });
    const art = await slider.boundingBox();
    expect(art.width / art.height).toBeCloseTo(.5);
    expect(art.x + art.width).toBeLessThan((await tools.boundingBox()).x);
    await expect(modal.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
    expect(await tools.evaluate(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
  }
  const art = await slider.boundingBox();
  await page.mouse.move(art.x + art.width / 2, art.y + art.height / 2);
  await page.mouse.down();
  await page.mouse.move(art.x + art.width * .75, art.y + art.height / 2);
  await page.mouse.up();
  expect(Number(await slider.inputValue())).toBeGreaterThan(70);
  const pngButton = modal.getByRole("button", { name: "Download as PNG" });
  const savePng = async () => {
    const ready = page.waitForEvent("download");
    await pngButton.click();
    const download = await ready;
    expect(download.suggestedFilename()).toBe("DesaynClaw_Comparison_Upscaled.png");
    return readFile(await download.path());
  };
  expect((await savePng()).equals(hd)).toBe(true);
  const jpeg = await sharp(hd).jpeg().toBuffer();
  await page.route("**/api/proxy?*hd.png", route => route.fulfill({ contentType: "image/jpeg", body: jpeg }));
  expect(await sharp(await savePng()).metadata()).toMatchObject({ format: "png", width: 1200, height: 2400 });
  await page.route("**/api/proxy?*hd.png", route => route.fulfill({ status: 503, body: "" }), { times: 1 });
  await pngButton.click();
  await expect(modal.getByRole("alert")).toContainText("Could not download the artwork");
  await expect(pngButton).toBeEnabled();
  await modal.getByRole("button", { name: "Split" }).click();
  await expect(slider).toHaveValue("50");
  await slider.press("Home");
  await expect(slider).toHaveValue("0");
  await modal.getByRole("button", { name: "Inspect print readiness" }).click();
  await expect(page.getByRole("dialog", { name: "Print Readiness Inspector" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toBeVisible();
  for (const format of ["SVG", "PSD"]) {
    const ready = page.waitForEvent("download");
    await modal.getByRole("button", { name: "Export as " + format }).click();
    expect((await ready).suggestedFilename()).toMatch(new RegExp("\\." + format + "$", "i"));
  }
  await modal.getByRole("button", { name: "Download all (ZIP)" }).click();
  await expect(modal.getByRole("alert")).toContainText("ZIP unavailable");
  await modal.getByRole("button", { name: "Save to Google Drive" }).click();
  await expect(modal.getByRole("button", { name: "Open Drive folder" })).toBeEnabled();
  await modal.getByRole("button", { name: "Done" }).click();
  await expect(open).toBeFocused();
  await page.getByRole("button", { name: "Close panel", exact: true }).click();
  await open.click();
  await expect(slider).toHaveValue("50");
  await modal.getByRole("button", { name: "Palette Studio" }).click();
  await expect(modal).toBeHidden();
  await expect(page.locator(".palette-premium-overlay")).toBeVisible();
});
