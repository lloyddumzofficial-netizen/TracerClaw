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

test("Extend sides opens on saved projects in every tab and after reload", async ({ page, context }) => {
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


  await page.goto("/workspace/guide-first");
  const guide = page.getByRole("dialog", { name: "Extend sides" });
  await expect(guide).toBeVisible();
  await expect(guide.getByRole("link")).toHaveCount(0);
  await guide.getByRole("button", { name: "Close Extend sides guide" }).click();
  const psd = page.getByRole("dialog", { name: "Export as PSD" });
  await expect(psd.locator("video")).toHaveAttribute("src", "/video_marketing/garment-psd.mp4");
  await expect.poll(() => psd.locator("video").evaluate(v => v.currentTime > 0)).toBe(true);
  await psd.getByRole("button", { name: "Close Export as PSD guide" }).click();
  await expect(psd).toBeHidden();
  const secondTab = await context.newPage();
  await secondTab.goto("/workspace/guide-second");
  const secondGuide = secondTab.getByRole("dialog", { name: "Extend sides" });
  await expect(secondGuide).toBeVisible();
  await secondTab.keyboard.press("Escape");
  await secondTab.reload();
  await expect(secondGuide).toBeVisible();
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
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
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
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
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


async function openPaletteStudio(page) {
  await mockExportSession(page);
  await page.addInitScript(() => {
    localStorage.setItem("cookie_consent", "declined");

  });
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: {
    id: "palette-test", name: "Studio", trace_type: "mockup", original_image_url: "https://assets.test/crop.svg",
    upscaled_image_url: "https://assets.test/hd.svg", svg_url: "https://assets.test/art.svg",
  } }));
  const fixture = '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="3072" viewBox="0 0 3072 3072" preserveAspectRatio="none">' +
    '<style>.tone { fill: #ab2020; }</style><g><rect id="white" width="1000" height="1000" fill="#fff"/>' +
    '<path id="ink" fill="#aa2020" d="M0 1000H3072V2200H0Z"/><path class="tone" d="M0 2200H3072V3072H0Z"/>' +
    '<path id="fade" style="fill:rgba(170,32,32,0.4)" d="M0 0H20V10Z"/></g>' +
    '<defs><linearGradient id="d"><stop stop-color="#aa2020" offset="35%" stop-opacity="0.6"/></linearGradient>' +
    '<mask id="cut"><rect width="50" height="50" fill="#aa2020"/></mask></defs>' +
    '<g fill="none">' + '<path fill="#111" d="M0 0h1v1Z"/>'.repeat(2700) + '</g></svg>';
  await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/svg+xml",
    body: route.request().url().endsWith("art.svg") ? fixture : portraitSvg }));
  await page.goto("/workspace/palette-test");
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  await page.getByRole("button", { name: "Palette", exact: true }).click();
  const studio = page.getByRole("dialog", { name: "Palette Studio", exact: true });
  await expect(studio.locator("#ink")).toBeVisible();
  return studio;
}

test("Palette Studio fits the real viewport and edits only the chosen paints on a detailed SVG", async ({ page }) => {
  const studio = await openPaletteStudio(page);
  const button = name => studio.getByRole("button", { name, exact: true });
  const ink = studio.locator("#ink");
  const root = studio.locator('svg[viewBox="0 0 3072 3072"]');
  const bounds = await root.boundingBox();
  expect(bounds.width / bounds.height).toBeCloseTo(1600 / 3072);
  await expect(studio).toContainText("1600 × 3072 px");
  await expect(ink).toHaveCSS("opacity", "1");
  await expect(studio.locator("#white")).toHaveCSS("fill", "rgb(255, 255, 255)");
  await button("Show transparency grid").click();
  expect(await root.evaluate(el => getComputedStyle(el.getRootNode().host).backgroundImage)).toContain("conic-gradient");
  await ink.click();
  const hex = studio.getByLabel("New hex color");
  await expect(hex).toHaveValue("#aa2020");
  await hex.fill("#0044bb");
  await expect(ink).toHaveAttribute("fill", "#0044bb");
  await expect(studio.locator(".tone")).toHaveCSS("fill", "rgb(171, 32, 32)");
  await studio.getByLabel("Similar shades").press("ArrowRight");
  await expect(studio).toContainText("2 selected");
  await expect(studio.locator(".tone")).not.toHaveCSS("fill", "rgb(171, 32, 32)");
  await button("Original").click();
  await expect(ink).toHaveAttribute("fill", "#aa2020");
  await button("Edited").click();
  await button("Set color").click();
  await button("Undo").click();
  await expect(ink).toHaveAttribute("fill", "#aa2020");
  await button("Redo").click();
  await expect(ink).toHaveAttribute("fill", "#0044bb");
  let saved;
  await page.route("**/api/svg-upload-url", route => route.fulfill({ json: {
    uploadUrl: "https://assets.test/upload", publicUrl: "https://assets.test/edited.svg",
  } }));
  await page.route("https://assets.test/upload", route => {
    saved = route.request().postData();
    return route.fulfill({ status: 200, body: "" });
  });
  await page.route("**/api/save-asset", route => route.fulfill({ json: { url: "https://assets.test/edited.svg" } }));
  await button("Apply changes").click();
  await page.getByRole("dialog", { name: "Apply edited SVG?" }).getByRole("button", { name: "Apply changes" }).click();
  await expect(studio).toBeHidden();
  expect(saved).toContain('width="1600" height="3072" viewBox="0 0 3072 3072" preserveAspectRatio="none"');
  expect(saved).toContain('fill="#fff"');
  expect(saved).toContain('fill="#0044bb" d="M0 1000H3072V2200H0Z"');
  expect(saved).toContain("rgba(0, 68, 187, 0.4)");
  expect(saved).toContain('stop-color="#0044bb"');
  expect(saved).not.toContain("#ab2020");
  expect(saved).not.toContain("100%");
});

test("Palette Studio locates without editing, filters shades and protects locked colors", async ({ page }) => {
  const studio = await openPaletteStudio(page);
  const button = name => studio.getByRole("button", { name, exact: true });
  const ink = studio.locator("#ink");
  const white = studio.locator("#white");
  const inkSwatch = studio.getByRole("button", { name: /^#AA2020/ });
  await inkSwatch.hover();
  await expect(white).not.toHaveAttribute("fill", "#fff");
  await expect(ink).toHaveAttribute("fill", "#aa2020");
  await button("Undo").hover();
  await expect(white).toHaveAttribute("fill", "#fff");
  await expect(button("Undo")).toBeDisabled();
  await studio.locator(".tone").click();
  await button("Lock").click();
  await expect(button("Merge")).toBeDisabled();
  await inkSwatch.click();
  const range = studio.getByLabel("Similar shades");
  await range.press("ArrowRight");
  await expect(studio).toContainText("1 selected");
  await studio.getByLabel("New hex color").fill("#1100ff");
  await expect(ink).toHaveAttribute("fill", "#1100ff");
  await expect(studio.locator(".tone")).toHaveCSS("fill", "rgb(171, 32, 32)");
  await button("Undo").click();
  await studio.getByRole("button", { name: /^#AB2020/ }).click();
  await button("Unlock").click();
  await inkSwatch.click();
  await range.press("ArrowRight");
  await expect(studio).toContainText("2 selected");
  await button("Include #AB2020").click();
  await expect(studio).toContainText("1 selected");
});

test("Palette Studio preserves pan on keyboard inspection, fits, and explains a fully locked palette", async ({ page }) => {
  const studio = await openPaletteStudio(page);
  const button = name => studio.getByRole("button", { name, exact: true });
  const ink = studio.locator("#ink");
  const fit = await ink.boundingBox();
  await button("Zoom in").click();
  const zoom = await ink.boundingBox();
  await page.mouse.move(zoom.x + 35, zoom.y + 35);
  await page.mouse.down();
  await page.mouse.move(zoom.x + 55, zoom.y + 42, { steps: 4 });
  await page.mouse.up();
  const moved = await ink.boundingBox();
  expect(moved.x - zoom.x).toBeCloseTo(20);
  const swatches = studio.getByRole("group", { name: "Artwork colors" }).getByRole("button");
  await swatches.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(swatches.nth(1)).toBeFocused();
  await expect(studio).toContainText("Locating");
  await page.keyboard.press("Enter");
  await expect(studio).not.toContainText("Locating");
  expect(await ink.boundingBox()).toEqual(moved);
  await button("Fit").click();
  expect(await ink.boundingBox()).toEqual(fit);
  for (const swatch of await swatches.all()) {
    await swatch.click();
    await button("Lock").click();
  }
  await expect(button("Undo")).toBeDisabled();
  await button("Variations").click();
  await button("Entire artwork").click();
  await expect(studio).toContainText("All colors are locked");
  await expect(button("Use variation")).toBeDisabled();
  await expect(ink).toHaveAttribute("fill", "#aa2020");
});

test("Palette Studio keeps a manual draft when trying presets, then applies one undoable variation", async ({ page }) => {
  const studio = await openPaletteStudio(page);
  const button = name => studio.getByRole("button", { name, exact: true });
  const ink = studio.locator("#ink");
  const white = studio.locator("#white");
  const requests = [];
  page.on("request", request => {
    if (/svg-upload-url|save-asset|\/api\/trace/.test(request.url()) || request.method() === "PUT") requests.push(request.url());
  });
  await white.click();
  await button("Lock").click();
  await ink.click();
  await studio.getByLabel("New hex color").fill("#123456");
  await button("Zoom in").click();
  const before = await ink.boundingBox();
  await button("Variations").click();
  await expect(button("Selected colors")).toHaveAttribute("aria-pressed", "true");
  for (const [name, hex] of [["Royal Blue", "#1956bd"], ["Crimson", "#b41935"], ["Emerald", "#08735c"]]) {
    await button(name).click();
    await expect(ink).toHaveAttribute("fill", hex);
    await expect(studio.locator(".tone")).toHaveCSS("fill", "rgb(171, 32, 32)");
  }
  await button("Entire artwork").click();
  await expect(studio.locator(".tone")).not.toHaveCSS("fill", "rgb(171, 32, 32)");
  await expect(white).toHaveAttribute("fill", "#fff");
  expect(await ink.boundingBox()).toEqual(before);
  await button("Cancel").click();
  await expect(ink).toHaveAttribute("fill", "#123456");
  await expect(studio.getByLabel("New hex color")).toHaveValue("#123456");
  await button("Variations").click();
  await button("Sunset").click();
  await button("Use variation").click();
  await expect(ink).toHaveAttribute("fill", "#eb6330");
  await button("Undo").click();
  await expect(ink).toHaveAttribute("fill", "#123456");
  await button("Redo").click();
  await expect(ink).toHaveAttribute("fill", "#eb6330");
  expect(requests).toEqual([]);
});

test("Palette Studio applies exact team colors to the selected paints and saves without touching the rest", async ({ page }) => {
  const studio = await openPaletteStudio(page);
  const button = name => studio.getByRole("button", { name, exact: true });
  await studio.locator("#ink").click();
  await button("Variations").click();
  await studio.getByRole("button", { name: /^#FFFFFF/ }).click();
  await studio.getByRole("button", { name: /^#AB2020/ }).click();
  await button("Team colors").click();
  await expect(studio.getByLabel("Secondary HEX")).toHaveCount(0);
  await studio.getByLabel("Primary HEX").fill("#123xyz");
  await expect(button("Use variation")).toBeDisabled();
  await studio.getByLabel("Primary HEX").fill("#0057B8");
  await expect(studio.locator("#ink")).toHaveAttribute("fill", "#0057b8");
  await button("Add color").click();
  await expect(button("Use variation")).toBeDisabled();
  await expect(studio.locator("#ink")).toHaveAttribute("fill", "#0057b8");
  await studio.getByLabel("Secondary source").selectOption("#ffffff");
  await studio.getByLabel("Secondary HEX").fill("#FFD700");
  await expect(studio.locator("#white")).toHaveAttribute("fill", "#ffd700");
  await button("Add color").click();
  await expect(studio.getByLabel("Accent HEX")).toBeFocused();
  await expect(studio.getByLabel("Accent source").locator('option[value="#ffffff"]')).toBeDisabled();
  await studio.getByLabel("Accent HEX").fill("FFF");
  await expect(studio.locator(".tone")).toHaveCSS("fill", "rgb(255, 255, 255)");
  await expect(button("Add color")).toHaveCount(0);
  await button("Entire artwork").click();
  await button("Selected colors").click();
  await button("Use variation").click();
  let saved;
  await page.route("**/api/svg-upload-url", route => route.fulfill({ json: {
    uploadUrl: "https://assets.test/put-colors", publicUrl: "https://assets.test/result.svg",
  } }));
  await page.route("https://assets.test/put-colors", route => {
    saved = route.request().postData();
    return route.fulfill({ status: 200, body: "" });
  });
  await page.route("**/api/save-asset", route => route.fulfill({ json: { url: "https://assets.test/result.svg" } }));
  await page.route("**/api/proxy?*result.svg*", route => route.fulfill({ contentType: "image/svg+xml", body: saved }));
  await button("Apply changes").click();
  await page.getByRole("dialog", { name: "Apply edited SVG?" }).getByRole("button", { name: "Apply changes" }).click();
  await expect(studio).toBeHidden();
  expect(saved).toContain('fill="#0057b8"');
  expect(saved).toContain('fill="#ffd700"');
  expect(saved).toContain(".tone { fill: #ffffff");
  expect(saved).toContain('stop-color="#0057b8" offset="35%" stop-opacity="0.6"');
  expect(saved).toContain('<mask id="cut"><rect width="50" height="50" fill="#aa2020"/></mask>');
  expect(saved).toContain("rgba(0, 87, 184, 0.4)");
  expect(saved.match(/fill="#111"/g)).toHaveLength(2700);
  await page.getByRole("button", { name: "Palette", exact: true }).click();
  await expect(studio.locator("#ink")).toHaveAttribute("fill", "#0057b8");
  await expect(button("Apply changes")).toBeDisabled();
  await button("Close Palette Studio").click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as SVG", exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.svg$/i);
  expect(new URL(download.url()).searchParams.get("url")).toBe("https://assets.test/result.svg");
  // Chromium's native download can bypass page.route. Verify the mocked
  // proxy response at the exact URL passed to the download instead.
  expect(await page.evaluate(url => fetch(url).then(response => response.text()), download.url())).toBe(saved);
});

test.describe("Palette Studio touch controls", () => {
  test.use({ hasTouch: true });
  test("Palette Studio keeps the controls in reach on a touch laptop with a narrow window", async ({ page }) => {
    // Emulate a laptop with a primary mouse plus a touchscreen. Phones
    // with a coarse primary pointer are redirected by the workspace.
    await page.addInitScript(() => {
      const media = window.matchMedia.bind(window);
      window.matchMedia = query => media(query === "(pointer: coarse)" ? "not all" : query === "(pointer: fine)" ? "all" : query);
    });
    const studio = await openPaletteStudio(page);
    const button = name => studio.getByRole("button", { name, exact: true });
    await studio.locator("#ink").tap();
    const white = studio.locator("#white");
    const hold = await button("Locate").boundingBox();
    await page.mouse.move(hold.x + 10, hold.y + 10);
    await page.mouse.down();
    await expect(white).not.toHaveAttribute("fill", "#fff");
    await page.mouse.up();
    await expect(white).toHaveAttribute("fill", "#fff");
    for (const [width, height] of [[1366, 768], [1024, 600], [390, 844]]) {
      await page.setViewportSize({ width, height });
      const bounds = await studio.locator("#ink").boundingBox();
      await button("Variations").tap();
      await button("Entire artwork").tap();
      await button("Team colors").tap();
      for (const role of ["Primary", "Secondary", "Accent"]) {
        if (role !== "Primary") await button("Add color").tap();
        const hex = studio.getByLabel(role + " HEX");
        await expect(hex).toBeInViewport({ ratio: 1 });
        await hex.fill(role === "Primary" ? "#fe5500" : "#777777");
      }
      await expect(button("Use variation")).toBeInViewport({ ratio: 1 });
      expect(await studio.locator("#ink").boundingBox()).toEqual(bounds);
      expect(await studio.locator("fieldset").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await button("Cancel").tap();
    }
  });
});

test("Palette Studio supports merge, reset, undo and safe dismissal on short screens", async ({ page }) => {
  const studio = await openPaletteStudio(page);
  const button = name => studio.getByRole("button", { name, exact: true });
  await studio.locator("#ink").click();
  await button("Merge").click();
  await studio.getByRole("button", { name: /#FFFFFF/ }).click();
  await button("Merge colors").click();
  await expect(studio.locator("#ink")).toHaveAttribute("fill", "#ffffff");
  await button("Reset").click();
  await expect(studio.locator("#ink")).toHaveAttribute("fill", "#aa2020");
  await page.keyboard.press("Control+z");
  await expect(studio.locator("#ink")).toHaveAttribute("fill", "#ffffff");
  for (const [width, height] of [[1024, 600], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect(button("Apply changes")).toBeInViewport({ ratio: 1 });
    expect(await studio.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  await page.keyboard.press("Escape");
  await button("Keep editing").click();
  await expect(studio.locator("#ink")).toHaveAttribute("fill", "#ffffff");
  await button("Close Palette Studio").click();
  await button("Discard").click();
  await expect(studio).toBeHidden();
});

test("Palette Studio can retry a failed load and save without losing edits", async ({ page }) => {
  const studio = await openPaletteStudio(page);
  const button = name => studio.getByRole("button", { name, exact: true });
  await button("Close Palette Studio").click();
  const unavailable = route => route.fulfill({ status: 503, body: "" });
  await page.route("**/api/proxy?*art.svg", unavailable);
  await page.getByRole("button", { name: "Palette", exact: true }).click();
  await expect(button("Try again")).toBeVisible();
  await page.unroute("**/api/proxy?*art.svg", unavailable);
  await button("Try again").click();
  await studio.getByRole("button", { name: /^#111111/ }).press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(studio.getByLabel("New hex color")).toHaveValue("#aa2020");
  await studio.getByLabel("New hex color").fill("#ABCDEF");
  await page.route("**/api/svg-upload-url", route => route.fulfill({ status: 503, json: { error: "Upload unavailable" } }));
  await button("Apply changes").click();
  const confirm = page.getByRole("dialog", { name: "Apply edited SVG?" });
  await confirm.getByRole("button", { name: "Apply changes" }).click();
  await expect(confirm.getByRole("alert")).toContainText("Upload unavailable");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(studio.locator("#ink")).toHaveAttribute("fill", "#abcdef");
});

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
  const sideGuide = page.getByRole("dialog", { name: "Extend sides" });
  await expect.poll(() => sideGuide.locator("video").evaluate(video =>
    video.loop && video.muted && video.currentTime > 0)).toBe(true);
  await sideGuide.getByRole("button", { name: "Got it" }).click();
  await expect(sideGuide).toBeHidden();
  await expect(sideGuide.locator("video")).toHaveCount(0);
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
  await expect(extract).toHaveText("Extract design elements");
  await expect(extract.locator("svg")).toHaveCount(1);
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
    await expect(opening.getByRole("status")).toHaveAccessibleName("Preparing your artwork");
    await expect(opening.locator("svg")).toBeVisible();
    await expect(opening).toHaveText("");
    await expect.poll(() => handoffs).toBe(1);
  } finally {
    releaseHandoff();
  }
  await expect(opening).toHaveCount(0);
  linkedDesignId = "linked-design";
  await page.reload();
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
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
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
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

test("Compare keeps the artwork fitted and shares export, Drive, resolution gain and Palette Studio tools", async ({ page }) => {
  test.setTimeout(90_000);
  await mockExportSession(page);
  await page.route("**/api/design-extract?scope=access", route => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/design-extract?scope=garment&*", route => route.fulfill({ json: { projectId: null } }));
  const hd = await sharp({ create: { width: 1200, height: 2400, channels: 4, background: "#12345688" } }).png().toBuffer();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    localStorage.setItem("cookie_consent", "declined");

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
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  const open = page.getByRole("button", { name: "Compare", exact: true });
  const modal = page.getByRole("dialog", { name: "Compare artwork" });
  await expect(open).toBeEnabled();
  await expect(modal).toHaveCount(0);
  const dock = page.locator(".workspace-properties-panel .pp-scroll-region");
  const hdExport = dock.getByRole("button", { name: "Export HD PNG" });
  const extract = dock.getByRole("button", { name: "Extract design elements" });
  await expect(extract).toBeEnabled();
  for (const button of [hdExport, extract]) {
    await expect(button).toHaveCSS("background-color", "rgb(244, 244, 241)");
  }
  for (const height of [1080, 1000, 900, 850, 820, 800, 786, 760, 720, 680, 661, 600]) {
    await page.setViewportSize({ width: 1440, height });
    await expect(hdExport).toBeInViewport({ ratio: 1 });
    const [top, bottom] = await Promise.all([hdExport.boundingBox(), extract.boundingBox()]);
    expect(bottom).toMatchObject({ x: top.x, width: top.width, height: top.height });
    const [downloadIcon, layersIcon] = await Promise.all([hdExport, extract].map(button =>
      button.locator(":scope > svg").boundingBox()
    ));
    expect(layersIcon).toMatchObject({ width: downloadIcon.width, height: downloadIcon.height });
    for (const button of [hdExport, extract]) {
      const layout = await button.evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents([...el.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim()));
        const label = range.getBoundingClientRect();
        const icon = el.querySelector("svg").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return {
          iconGap: label.left - icon.right,
          offset: Math.abs((icon.left + label.right - box.left - box.right) / 2),
        };
      });
      expect(layout.offset).toBeLessThan(1);
      expect(layout.iconGap).toBeCloseTo(7, 0);
    }
    const gap = bottom.y - top.y - top.height;
    expect(gap).toBeGreaterThanOrEqual(4);
    expect(gap).toBeLessThanOrEqual(8);
    await expect(dock.getByRole("complementary", { name: "Before printing" })).toBeInViewport({ ratio: 1 });
    await expect.poll(() => dock.evaluate(el => Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)), {
      message: `HD export and all settings fit at ${height}px`,
    }).toBeLessThanOrEqual(1);
  }
  const hdDownload = page.waitForEvent("download");
  await hdExport.click();
  const hdFile = await hdDownload;
  expect(hdFile.suggestedFilename()).toBe("DesaynClaw_Comparison_Upscaled.png");
  expect((await readFile(await hdFile.path())).equals(hd)).toBe(true);
  await open.click();
  const slider = modal.getByRole("slider");
  await expect(slider).toBeVisible();
  const details = modal.getByRole("region", { name: "Artwork details" });
  await expect(details.locator("dd")).toHaveText(["600 × 1200 px", "1200 × 2400 px"]);
  const gain = modal.getByRole("region", { name: "Resolution gain" });
  await expect(gain.locator("dd")).toHaveText(["2×", "2.9 MP"]);
  await expect(gain).toContainText("Original: 0.72 MP");
  await modal.getByRole("button", { name: "Check artwork" }).click();
  const check = page.getByRole("dialog", { name: "Pattern fit" });
  await check.getByText("Review changes").click();
  await check.getByRole("button", { name: /Zoom 3/ }).first().click();
  await expect(check.getByRole("button", { name: /Zoom 3/ }).first()).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(check).toHaveCount(0);
  await expect(slider).toBeVisible();
  await expect(modal.getByRole("complementary", { name: "Before printing" })).toHaveCount(0);
  await expect(modal.getByRole("button", { name: "Inspect print readiness" })).toHaveCount(0);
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
  const colors = modal.getByRole("combobox", { name: "PNG color source" });
  const sidebar = modal.getByRole("complementary", { name: "Export and tools" });
  async function layout() {
    return modal.evaluate(el => {
      const box = node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height];
      };
      const sidebar = el.querySelector("aside");
      return [box(el), box(sidebar), ...Array.from(sidebar.children, box),
        ...Array.from(sidebar.querySelectorAll("button,select"), box)];
    });
  }
  for (const [width, height] of [[1440, 900], [1366, 840], [1024, 580]]) {
    await page.setViewportSize({ width, height });
    const baseline = await layout();
    let releasePalette;
    const pendingPalette = new Promise(resolve => { releasePalette = resolve; });
    await page.route("**/api/proxy?*output.svg", async route => {
      await pendingPalette;
      await route.fulfill({ contentType: "image/svg+xml", body: portraitSvg });
    }, { times: 1 });
    await colors.selectOption("palette");
    try {
      await expect(modal.getByRole("status")).toContainText("Loading palette");
      expect(await layout()).toEqual(baseline);
    } finally {
      releasePalette();
    }
    await expect(details).toContainText("Palette PNG");
    expect(await layout()).toEqual(baseline);
    expect(await sidebar.evaluate(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
    await colors.selectOption("raster");
    expect(await layout()).toEqual(baseline);
  }
  await colors.selectOption("palette");
  await expect(modal.getByRole("img", { name: "Palette colors" })).toBeVisible();
  await expect(details).toContainText("Palette PNG");
  const paletteReady = page.waitForEvent("download");
  await pngButton.click();
  const paletteFile = await paletteReady;
  expect(paletteFile.suggestedFilename()).toBe("DesaynClaw_Comparison_Palette.png");
  const png = sharp(await paletteFile.path());
  await expect(png.metadata()).resolves.toMatchObject({ format: "png", width: 1200, height: 2400 });
  const pixel = await png.extract({ left: 15, top: 15, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  expect([...pixel]).toEqual([181, 0, 24]);
  await colors.selectOption("raster");
  const errorBaseline = await layout();
  await page.route("**/api/proxy?*output.svg", route => route.fulfill({ status: 503, body: "" }), { times: 1 });
  await colors.selectOption("palette");
  await expect(modal.getByRole("alert")).toContainText("Palette unavailable");
  await expect(pngButton).toBeDisabled();
  expect(await layout()).toEqual(errorBaseline);
  await colors.selectOption("raster");
  expect(await layout()).toEqual(errorBaseline);
  await expect(pngButton).toBeEnabled();
  const jpeg = await sharp(hd).jpeg().toBuffer();
  await page.route("**/api/proxy?*hd.png", route => route.fulfill({ contentType: "image/jpeg", body: jpeg }));
  expect(await sharp(await savePng()).metadata()).toMatchObject({ format: "png", width: 1200, height: 2400 });
  await page.route("**/api/proxy?*hd.png", route => route.fulfill({ status: 503, body: "" }), { times: 1 });
  await pngButton.click();
  await expect(modal.getByRole("alert")).toContainText("Could not download the artwork");
  await expect(pngButton).toBeEnabled();
  expect(await layout()).toEqual(errorBaseline);
  await modal.getByRole("button", { name: "Split" }).click();
  await expect(slider).toHaveValue("50");
  await slider.press("Home");
  await expect(slider).toHaveValue("0");
  for (const format of ["SVG", "PSD"]) {
    const ready = page.waitForEvent("download");
    await modal.getByRole("button", { name: "Export as " + format }).click();
    expect((await ready).suggestedFilename()).toMatch(new RegExp("\\." + format + "$", "i"));
  }
  await modal.getByRole("button", { name: "Download all (ZIP)" }).click();
  await expect(modal.getByRole("alert")).toContainText("ZIP unavailable");
  await modal.getByRole("button", { name: "Save to Google Drive" }).click();
  await expect(modal.getByRole("button", { name: "Open Drive folder" })).toBeEnabled();
  const expectedSize = await modal.evaluate(el => [el.offsetWidth, el.offsetHeight]);
  await modal.getByRole("button", { name: "Done" }).click();
  await expect(open).toBeFocused();
  await page.getByRole("button", { name: "Close panel", exact: true }).click();
  await open.click();
  await expect(slider).toHaveValue("50");
  await modal.getByRole("button", { name: "Palette Studio" }).click();
  await expect(modal).toBeHidden();
  await expect(page.locator(".palette-premium-overlay")).toBeVisible();
  const mismatched = await sharp(hd).resize(1800, 2400, { fit: "fill" }).png().toBuffer();
  let releaseRaster;
  const pendingRaster = new Promise(resolve => { releaseRaster = resolve; });
  await page.route("https://assets.test/hd.png", async route => {
    await pendingRaster;
    await route.fulfill({ contentType: "image/png", body: mismatched });
  });
  await page.reload();
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  await open.click();
  try {
    await expect(gain.locator("dd")).toHaveText(["—", "—"]);
    expect(await modal.evaluate(el => [el.offsetWidth, el.offsetHeight])).toEqual(expectedSize);
  } finally {
    releaseRaster();
  }
  await expect(gain.locator("dd")).toHaveText([/W 3×\s*H 2×/, "4.3 MP"]);
  expect(await modal.evaluate(el => [el.offsetWidth, el.offsetHeight])).toEqual(expectedSize);
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: {
    id: "compare-export", name: "Comparison", trace_type: "mockup",
    original_image_url: "https://assets.test/crop.svg", upscaled_image_url: "https://assets.test/hd.png",
    generated_image_url: "https://assets.test/flat.svg",
    svg_url: "https://assets.test/projects/compare-export/palette/vector_1796889600000.svg",
  } }));
  await page.reload();
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  await open.click();
  await expect(colors).toHaveValue("palette");
  await expect(details).toContainText("Palette PNG");
  expect(await modal.evaluate(el => [el.offsetWidth, el.offsetHeight])).toEqual(expectedSize);

  // A tiny landscape crop with a much larger saved HD file uses the same
  // dialog dimensions as the earlier portrait project.
  const large = await sharp({ create: { width: 5548, height: 4923, channels: 3, background: "#204080" } }).png().toBuffer();
  const small = await sharp({ create: { width: 271, height: 240, channels: 3, background: "#204080" } }).png().toBuffer();
  await page.route("https://assets.test/crop.svg", route => route.fulfill({ contentType: "image/png", body: small }));
  await page.route("https://assets.test/hd.png", route => route.fulfill({ contentType: "image/png", body: large }));
  await page.reload();
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  await open.click();
  await expect(gain.locator("dd").last()).toHaveText("27.3 MP");
  expect(await modal.evaluate(el => [el.offsetWidth, el.offsetHeight])).toEqual(expectedSize);
  expect(await sidebar.evaluate(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await modal.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await modal.getByRole("button", { name: "Done" }).scrollIntoViewIfNeeded();
  await expect(modal.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
});

test("an extended garment stays registered with its crop when reopened, inspected and downloaded", async ({ page }) => {
  await mockExportSession(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("cookie_consent", "declined");

  });
  const project = {
    id: "extended", name: "Extended", trace_type: "mockup",
    original_image_url: "https://assets.test/crop_1.png", generated_image_url: "https://assets.test/extended.png",
  };
  const crop = await sharp(Buffer.from(portraitSvg)).png().toBuffer();
  const wide = await sharp(crop).extend({ left: 90, right: 90, background: "#bf2424" }).png().toBuffer();
  await page.route("**/rest/v1/**", route => route.fulfill({ json: route.request().url().includes("/projects") ? project : { credits: 0 } }));
  await page.route("**/api/**", route => route.fulfill({ json: { enabled: false } }));
  const serve = route => route.fulfill({ contentType: "image/png", body: route.request().url().includes("extended.png") ? wide : crop });
  await page.route("https://assets.test/**", serve);
  await page.route("**/api/proxy?*", serve);
  await page.goto("/workspace/extended");
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  await expect(page.getByRole("button", { name: /Resume HD/ })).toBeEnabled();
  await expect(page.getByRole("combobox", { name: /Extend sides/ })).toHaveCount(0);
  const image = page.getByRole("img", { name: "Output", exact: true });
  await expect.poll(async () => {
    const box = await image.boundingBox();
    return box && box.width / box.height;
  }).toBeCloseTo(.65);
  await image.hover();
  const lenses = page.locator(".workspace-detail-lens");
  await expect(lenses.first()).toBeVisible();
  await image.hover({ position: { x: 8, y: 200 } });
  await expect(lenses.first()).toBeHidden();
  await expect(lenses.last()).toBeVisible();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "Compare artwork" });
  await expect(modal).toContainText("780 × 1200 px");
  const bounds = await modal.getByRole("slider").boundingBox();
  expect(bounds.width / bounds.height).toBeCloseTo(.65);
  await modal.getByRole("button", { name: "Check artwork" }).click();
  const review = page.getByRole("dialog", { name: "Pattern fit" });
  await review.getByLabel("Crop width").fill("20");
  await review.getByLabel("Panel width").fill("26");
  await expect(review).toContainText("26 in wide · 15% per side");
  await review.getByRole("button", { name: "Middle" }).click();
  await expect(review.getByRole("img", { name: "Left edge · Right edge" })).toBeVisible();
  await review.getByText("Edit sides", { exact: true }).click();
  async function editedPng() {
    const file = page.waitForEvent("download");
    await review.getByText("Download edited PNG").click();
    return sharp(await (await file).path());
  }
  await review.getByRole("button", { name: "Left", exact: true }).click();
  await review.getByRole("button", { name: "10%", exact: true }).click();
  const left = await editedPng();
  expect(await left.metadata()).toMatchObject({ width: 750, height: 1200 });
  const kept = await left.extract({ left: 60, top: 0, width: 690, height: 1200 }).ensureAlpha().raw().toBuffer();
  const original = await sharp(wide).extract({ left: 90, top: 0, width: 690, height: 1200 }).ensureAlpha().raw().toBuffer();
  expect(kept.equals(original)).toBe(true);
  await review.getByText("Restore center only").click();
  const restored = await (await editedPng()).ensureAlpha().raw().toBuffer();
  expect(restored.equals(await sharp(crop).ensureAlpha().raw().toBuffer())).toBe(true);
  await review.getByText("Done").click();
  const download = page.waitForEvent("download");
  await modal.getByRole("button", { name: "Download as PNG" }).click();
  expect((await readFile(await (await download).path())).equals(wide)).toBe(true);
});

for (const hd of [true, false]) {
  test(`${hd ? "HD" : "Flat"} output without SVG supports direct PNG, comparison and both detail lenses`, async ({ page }) => {
    await mockExportSession(page);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(() => {
      localStorage.setItem("cookie_consent", "declined");

    });
    const project = {
      id: "partial", name: "Partial", trace_type: "mockup",
      original_image_url: "https://assets.test/crop_1.jpg", generated_image_url: "https://assets.test/flat.png",
      upscaled_image_url: hd ? "https://assets.test/hd.png" : null,
    };
    await page.route("**/rest/v1/**", route => route.fulfill({ json: route.request().url().includes("/projects") ? project : { credits: 0 } }));
    await page.route("**/api/**", route => route.fulfill({ json: { enabled: false } }));
    const artwork = await sharp(Buffer.from(portraitSvg)).png().toBuffer();
    await page.route("https://assets.test/**", route => route.fulfill({ contentType: "image/png", body: artwork }));
    await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/png", body: artwork }));
    await page.goto("/workspace/partial");
    await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
    const retry = page.getByRole("button", { name: hd ? /Retry SVG.*No Claws/ : /Resume HD.*No Claws/ });
    await expect(retry).toBeEnabled();
    const saved = page.getByRole("complementary", { name: "Saved artwork" });
    await expect(saved).toBeInViewport({ ratio: 1 });
    await expect(saved.getByRole("status")).toContainText(hd ? "HD Upscale saved" : "Flat Extract saved");
    await expect(page.getByRole("button", { name: "Export as SVG" })).toBeDisabled();
    const lenses = page.locator(".workspace-detail-lens");
    await expect(lenses).toHaveCount(2);
    for (const name of ["Original", "Output"]) {
      const image = page.getByRole("img", { name, exact: true });
      await expect(image).toHaveCSS("opacity", "1");
      await image.hover();
      await expect(lenses.first()).toBeVisible();
      await expect(lenses.last()).toBeVisible();
      const values = await lenses.evaluateAll(items => items.map(el => [...el.getContext("2d").getImageData(el.width / 2, el.height / 2, 1, 1).data]));
      expect(values[0][3]).toBe(255);
      expect(values[0]).toEqual(values[1]);
      await page.mouse.move(0, 0);
      await expect(lenses.first()).toBeHidden();
      await expect(lenses.last()).toBeHidden();
    }
    const ready = page.waitForEvent("download");
    await page.getByRole("button", { name: hd ? "Export HD PNG" : "Download as PNG" }).click();
    const file = await ready;
    expect(file.suggestedFilename()).toBe(`DesaynClaw_Partial_${hd ? "Upscaled" : "Flat"}.png`);
    expect((await readFile(await file.path())).equals(artwork)).toBe(true);
    await page.getByRole("button", { name: "Compare", exact: true }).click();
    const modal = page.getByRole("dialog", { name: "Compare artwork" });
    await expect(modal.getByRole("slider")).toBeVisible();
    await expect(modal.getByRole("button", { name: "Download as PNG" })).toBeEnabled();
    await expect(modal.getByRole("button", { name: "Palette Studio" })).toBeDisabled();
    await expect(modal.getByRole("combobox")).toHaveCount(0);
    await modal.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Before / After Compare" }).click();
    await expect(modal).toBeVisible();
  });
}
