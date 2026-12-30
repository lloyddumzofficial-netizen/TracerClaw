import { expect, test } from "@playwright/test";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());
const source = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><path fill="#404a52" d="M0 0h600v800H0z"/><path fill="#ddd" d="M0 500L600 200v160L0 660z"/><circle fill="#FFD700" cx="180" cy="160" r="85"/><circle fill="#FFD700" cx="410" cy="640" r="85"/></svg>';

async function setupGarment(page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  const user = { id: "progress-test-user", email: "progress@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const reference = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  const session = {
    access_token: `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated" })}.test`,
    refresh_token: "test-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user,
  };
  await page.addInitScript(({ key, value }) => {
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 0 });
    localStorage.setItem("cookie_consent", "declined");
    localStorage.setItem("desaynclaw_crop_guide_dismissed", "1");
    document.cookie = `${key}=base64-${value}; path=/; SameSite=Lax`;
  }, { key: `sb-${reference}-auth-token`, value: encode(session) });
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/api/design-extract?scope=access", route => route.fulfill({ json: { enabled: true, refinement: true } }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: route.request().url().includes("/projects")
    ? { id: "progress-test", name: "Progress test", trace_type: "mockup", original_image_url: "https://progress.test/crop_source.svg", generated_image_url: null }
    : { credits: 10 } }));
  await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/svg+xml", body: source }));
  await page.route("**/progress.test/**", route => route.fulfill({ contentType: "image/svg+xml", body: source }));
  await page.route("**/crop-guide-*.mp4", route => route.fulfill({ status: 204, body: "" }));
}

async function openGarment(page) {
  await page.goto("/workspace/progress-test");
  await expect(page.getByRole("button", { name: "Refine design", exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue to crop', exact: true }).click();
  await page.getByRole("button", { name: "Close crop modal" }).click();
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
}

test("Extend sides plays after crop on every open and replays on demand", async ({ page }) => {
  await setupGarment(page);
  await page.goto("/workspace/progress-test");
  const guide = page.getByRole("dialog", { name: "Extend sides" });
  const video = guide.locator("video");
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click();
  await expect(guide).toBeHidden();
  await page.getByRole("button", { name: "Close crop modal" }).click();
  await expect(guide).toBeVisible();
  await expect(video).toHaveAttribute("src", "/video_marketing/garment-extend-sides.mp4");
  await expect.poll(() => video.evaluate(v => v.muted && v.loop && v.videoWidth > 0 && v.currentTime > 0)).toBe(true);
  await expect(page.getByRole("dialog", { name: "Export as PSD" })).toHaveCount(0);
  await guide.getByRole("button", { name: "Got it" }).click();
  await expect(page.locator("video[src*='garment-extend-sides']")).toHaveCount(0);
  await page.getByRole("button", { name: "Crop", exact: true }).click();
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click();
  await page.getByRole("button", { name: "Close crop modal" }).click();
  await expect(page.getByRole("button", { name: "Replay Extend sides demo" })).toBeVisible();
  await expect(guide).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click();
  await page.getByRole("button", { name: "Close crop modal" }).click();
  await expect(guide).toBeVisible();
  await guide.getByRole("button", { name: "Got it" }).click();
  const replay = page.getByRole("button", { name: "Replay Extend sides demo" });
  await expect(replay).toBeVisible();
  await expect(guide).toBeHidden();
  await replay.click();
  await expect(video).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(replay).toBeFocused();
});

test("a new HD garment gets its rainbow reveal even when SVG needs a retry", async ({ page }) => {
  await setupGarment(page);
  await page.route("**/api/trace", route => {
    const step = route.request().postDataJSON().step;
    return route.fulfill({ json: { persisted: true, fileUrl: `https://progress.test/step-${step}.svg`, mimeType: "image/png" } });
  });
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  await page.route("**/api/trace-step3", async route => {
    await pending;
    await route.fulfill({ status: 503, json: { error: "Vector service unavailable", retryable: true } });
  });
  await openGarment(page);
  await page.getByRole("button", { name: /Run Auto-Trace/ }).click();
  await expect(page.getByLabel("Vector SVG progress")).toBeVisible();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 5000)));
  finish();
  await expect(page.getByRole("button", { name: /Retry SVG/ })).toBeVisible();
  const output = page.getByRole("img", { name: "Output", exact: true });
  await expect(output).toHaveAttribute("src", /step-2\.svg$/);
  await expect(output).toHaveCSS("opacity", "1");
  const glow = page.locator('.workspace-output-raster canvas[class*="layerGlow"]');
  await page.clock.runFor(350);
  await expect(glow).toHaveAttribute("height", "768");
  await page.clock.runFor(400);
  expect(await glow.evaluate(el => Number(el.style.opacity))).toBeGreaterThan(.5);
  await page.clock.runFor(1200);
  await expect(glow).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Compare artwork" })).toHaveCount(0);
  const vector = page.getByRole("button", { name: "3. VECTOR SVG", exact: true });
  await expect(vector).not.toHaveAttribute("aria-description", "Complete");

  // A later SVG-only retry reuses the HD image and must not replay its glow.
  await page.route("**/api/trace-step3", route => route.fulfill({ json: { svg_url: "https://progress.test/final.svg" } }));
  await page.getByRole("button", { name: /Retry SVG/ }).click();
  await expect(vector).toHaveAttribute("aria-description", "Complete");
  await expect(output).toHaveCSS("opacity", "1");
  await page.clock.runFor(650);
  await expect(page.getByRole("status", { name: "Preparing preview" })).toHaveCount(0);
  await expect(glow).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Compare artwork" })).toBeVisible();
});

for (const reduced of [false, true]) {
  test(`auto compare waits for a slow HD garment ${reduced ? "with reduced motion" : "and its rainbow glow"}`, async ({ page }) => {
    await setupGarment(page);
    if (reduced) await page.addInitScript(() => localStorage.setItem("garment-reduced-motion", "true"));
    await page.route("**/api/trace", route => route.fulfill({ json: {
      persisted: true, fileUrl: `https://progress.test/step-${route.request().postDataJSON().step}.svg`, mimeType: "image/png",
    } }));
    await page.route("**/api/trace-step3", route => route.fulfill({ json: { svg_url: "https://progress.test/final.svg" } }));
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route("**/api/proxy?*step-2.svg", async route => {
      await pending;
      await route.fulfill({ contentType: "image/svg+xml", body: source });
    });
    await openGarment(page);
    await page.getByRole("button", { name: /Run Auto-Trace/ }).click();
    const modal = page.getByRole("dialog", { name: "Compare artwork" });
    const glow = page.locator('.workspace-output-raster canvas[class*="layerGlow"]');
    const output = page.getByRole("img", { name: "Output", exact: true });
    await expect(output).toHaveAttribute("src", /step-2\.svg$/);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 5000)));
    await expect(modal).toHaveCount(0);
    release();
    await expect(output).toHaveCSS("opacity", "1");
    await page.clock.runFor(150);
    if (!reduced) {
      await expect(glow).toBeVisible();
      await expect(modal).toHaveCount(0);
    } else {
      await expect(glow).toHaveCount(0);
    }
    await page.clock.runFor(1100);
    await expect(glow).toHaveCount(0);
    await expect(modal).toBeVisible();
    await page.clock.resume();
    await modal.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "1. FLAT EXTRACT" }).click();
    await page.getByRole("button", { name: "2. HD UPSCALE" }).click();
    await expect(page.getByRole("status", { name: "Preparing preview" })).toHaveCount(0);
    await expect(modal).toHaveCount(0);
  });
}

test("garment progress waits for actual stage results and shows elapsed time", async ({ page }) => {
  await setupGarment(page);
  const releases = [];
  const stages = [0, 1, 2].map(index => new Promise(resolve => { releases[index] = resolve; }));
  await page.route("**/api/trace", async route => {
    const step = route.request().postDataJSON().step;
    await stages[step - 1];
    await route.fulfill({ json: { persisted: true, fileUrl: "https://progress.test/step-1.svg", mimeType: "image/png",
      ...(step === 2 && { processingMode: "native", reason: "upscale-size-limit" }) } });
  });
  await page.route("**/api/trace-step3", async route => {
    await stages[2];
    await route.fulfill({ json: { svg_url: "https://progress.test/final.svg" } });
  });
  await openGarment(page);
  await expect(page.getByLabel("Maya, your garment panel agent")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download all (ZIP)" })).toBeVisible();
  const beforeTracing = page.getByRole("complementary", { name: "Before tracing" });
  await expect(beforeTracing).toBeInViewport({ ratio: 1 });
  const settings = page.locator(".workspace-properties-panel");
  const verifySidebar = async height => {
    await page.setViewportSize({ width: 1440, height });
    await expect.poll(() => settings.evaluate(panel => {
      const region = panel.querySelector(".pp-scroll-region");
      const colors = panel.querySelector("#trace-color-detail").getBoundingClientRect();
      const resolution = panel.querySelector("[role=radiogroup]")?.getBoundingClientRect();
      const { top, bottom, left, right } = region.getBoundingClientRect();
      const items = [...region.querySelectorAll("button, select, aside, dl, [role=radiogroup], [role=radiogroup] label")];
      const outside = items.filter(item => {
        const rect = item.getBoundingClientRect();
        return !rect.height || rect.top < top - 1 || rect.bottom > bottom + 1 ||
          rect.left < left - 1 || rect.right > right + 1 || item.scrollWidth > item.clientWidth + 1;
      }).map(item => item.textContent.trim());
      if (resolution && (colors.bottom > resolution.top || Math.abs(colors.width - resolution.width) > 1)) outside.push("Stacked settings");
      const checklistSlot = region.querySelector("aside").parentElement.getBoundingClientRect();
      if (Math.abs(bottom - checklistSlot.bottom) > 1) outside.push("Unused space below checklist");
      return { overflow: Math.max(0, region.scrollHeight - region.clientHeight - 1), outside };
    }), { message: `Keep Complete Design controls fit at ${height}px` }).toEqual({ overflow: 0, outside: [] });
  };
  const resolution = page.getByRole("radiogroup", { name: "Resolution" });
  const sides = page.getByRole("combobox", { name: /Extend sides/ });
  await expect(sides).toHaveValue("0");
  await sides.selectOption("15");
  await expect(resolution.getByRole("radio", { name: "1K, 1 Claw" })).toBeChecked();
  await resolution.getByRole("radio", { name: "2K, 2 Claws" }).check();
  await expect(page.getByRole("button", { name: /Run Auto-Trace.*2 Claws/ })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(resolution.getByRole("radio", { name: "4K, 2 Claws" })).toBeChecked();
  await page.getByRole("button", { name: /Precision SVG/ }).click();
  await expect(page.getByRole("button", { name: /Run Auto-Trace.*3 Claws/ })).toBeVisible();
  await page.getByRole("button", { name: /Standard SVG/ }).click();
  await expect(page.getByRole("button", { name: /Run Auto-Trace.*2 Claws/ })).toBeVisible();
  for (const height of [1080, 960, 920, 850, 768, 720, 680, 600]) await verifySidebar(height);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByRole("complementary", { name: "Before printing" })).toHaveCount(0);
  const request = page.waitForRequest("**/api/trace");
  await page.getByRole("button", { name: /Run Auto-Trace/ }).click();
  expect((await request).postDataJSON()).toMatchObject({ step: 1, resolution: "4K", sideExtension: 15 });
  const trace = page.locator('[data-trace="source"]');
  const active = page.locator('section[aria-label$=" progress"] h2[role="status"]');
  const checks = page.getByRole("group", { name: "Completed steps" });
  const bar = page.getByRole("progressbar");
  await expect(active).toHaveText("Flat Extract");
  await expect(page.getByRole("list", { name: "Trace progress" })).toHaveCount(0);
  await expect(page.getByText(/Stage \d+ of \d+/)).toHaveCount(0);
  // System reduced motion must not silently disable the workspace preview.
  await expect(page.locator("[data-trace-glow]")).toBeVisible();
  const sweep = page.locator('[class*="artworkSweep"]');
  await expect(sweep).toHaveCSS("animation-name", /traceWipe/);
  await expect(sweep).toHaveCSS("animation-duration", "4.4s");
  await expect(sweep).toHaveCSS("animation-direction", "normal");
  await expect(sweep).toHaveCSS("animation-iteration-count", "infinite");
  expect(await sweep.evaluate(node => {
    const matrix = new DOMMatrix(getComputedStyle(node).transform);
    return [matrix.b, matrix.c, matrix.e];
  })).toEqual([0, 0, 0]);
  await expect(trace.locator("[data-pen][transform]")).toHaveCount(3);
  await expect(trace.locator("[data-line][d]")).toHaveCount(3);
  const positions = () => trace.locator("[data-pen]").evaluateAll(pens => pens.map(pen => pen.getAttribute("transform")));
  const start = await positions();
  await page.clock.runFor(300);
  const moved = await positions();
  for (const [i, point] of start.entries()) expect(moved[i]).not.toBe(point);
  await expect(bar).not.toHaveAttribute("aria-valuenow");
  // Cursor checks take real time. Measure the jump from a frozen baseline.
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 5000)));
  const elapsed = page.getByText(/^\d+:\d{2} elapsed$/);
  const readSeconds = async () => {
    const [minutes, seconds] = (await elapsed.innerText()).match(/\d+/g).map(Number);
    return minutes * 60 + seconds;
  };
  const baseline = await readSeconds();
  await page.clock.fastForward(15000);
  await expect.poll(readSeconds).toBe(baseline + 15);
  await page.clock.resume();
  await page.getByRole("button", { name: "Shortcuts", exact: true }).click();
  const reduce = page.getByRole("checkbox", { name: /Reduced Motion/ });
  await reduce.check();
  await expect(sweep).toHaveCSS("animation-name", "none");
  await expect(page.locator("[data-trace-glow]")).toHaveCount(0);
  await expect(trace.locator("[data-pen][transform]")).toHaveCount(0);
  await reduce.uncheck();
  await page.getByRole("button", { name: "Close keyboard shortcuts" }).click();
  await expect(trace.locator("[data-pen][transform]")).toHaveCount(3);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.fastForward(300000);
  await expect(active).toHaveText("Flat Extract");
  await expect(checks).toBeEmpty();
  releases[0]();
  await expect(active).toHaveText("HD Upscale");
  await expect(checks).toHaveText("Extracted");
  await expect(trace).toBeVisible();
  releases[1]();
  await expect(active).toHaveText("Vector SVG");
  // Native-size recovery didn't actually upscale the artwork.
  await expect(checks).toHaveText("Extracted");
  await expect(trace).toBeVisible();
  const vectorTab = page.getByRole("button", { name: "3. VECTOR SVG", exact: true });
  const hdTab = page.getByRole("button", { name: "2. NATIVE SIZE", exact: true });
  await expect(vectorTab).toHaveAttribute("aria-pressed", "true");
  await expect(bar).not.toHaveAttribute("aria-valuenow");
  await page.clock.fastForward(300000);
  await expect(active).toHaveText("Vector SVG");
  const resultLight = page.locator('.workspace-output-raster canvas[class*="layerGlow"]');
  await expect(resultLight).toHaveCount(0);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 5000)));
  releases[2]();
  await expect(trace).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  await expect(hdTab).toHaveAttribute("aria-pressed", "true");
  await expect(hdTab).not.toHaveAttribute("aria-description", "Complete");
  await expect(vectorTab).toHaveAttribute("aria-description", "Complete");
  await expect(page.getByRole("img", { name: "Output", exact: true })).toHaveAttribute("src", /step-1\.svg$/);
  await expect(page.getByRole("img", { name: "Output", exact: true })).toHaveCSS("opacity", "1");
  await page.clock.runFor(350);
  await expect(resultLight).toHaveAttribute("height", "768");
  await page.clock.runFor(320);
  await expect(resultLight).toBeVisible();
  expect(await resultLight.evaluate(canvas => {
    const ctx = canvas.getContext("2d");
    const alpha = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
    return Number(canvas.style.opacity) > .5 && alpha(1, 1) > alpha(canvas.width / 2, canvas.height / 2);
  })).toBe(true);
  await page.clock.runFor(900);
  await expect(resultLight).toHaveCount(0);
  await page.clock.resume();
  const save = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download as PNG" }).click();
  expect((await save).suggestedFilename()).toMatch(/_Flat\.png$/);
  await page.getByRole("button", { name: "Close comparison", exact: true }).click();
  await vectorTab.click();
  await expect(vectorTab).toHaveAttribute("aria-pressed", "true");
  await hdTab.click();
  await expect(page.getByRole("status", { name: "Preparing preview" })).toHaveCount(0);
  await expect(resultLight).toHaveCount(0);
  for (const name of ["Export as SVG", "Export as PSD", "Download all (ZIP)"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeEnabled();
  }
  const checklist = page.getByRole("complementary", { name: "Before printing" });
  await expect(beforeTracing).toHaveCount(0);
  await expect(checklist).toBeInViewport({ ratio: 1 });
  const alignment = await checklist.evaluate(card => {
    const border = card.getBoundingClientRect();
    const slot = card.parentElement.getBoundingClientRect();
    const actions = card.closest(".pp-scroll-region").querySelector(".pp-actions-section .pp-svg-btn").parentElement.getBoundingClientRect();
    return { top: border.top - slot.top, bottom: slot.bottom - border.bottom, left: border.left - actions.left, right: border.right - actions.right };
  });
  expect(Math.abs(alignment.top - alignment.bottom)).toBeLessThan(1);
  expect(Math.abs(alignment.left)).toBeLessThan(1);
  expect(Math.abs(alignment.right)).toBeLessThan(1);
  await verifySidebar(600);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route("**/api/design-extract", async route => {
    expect(route.request().postDataJSON()).toEqual({ sourceProjectId: "progress-test" });
    await route.fulfill({ json: { project: { id: "refined-handoff", revision: 0, source_url: "https://progress.test/step-1.svg", manifest: { width: 600, height: 800, layers: [], workspaceMode: "refine" } } } });
  });
  await page.route("**/api/design-extract/refined-handoff", route => route.fulfill({ json: {
    project: { id: "refined-handoff", revision: 0, source_url: "https://progress.test/step-1.svg", manifest: { width: 600, height: 800, layers: [], workspaceMode: "refine" } },
    job: null, billing: { mode: "paid", priceVersion: "design-extract-v1", prices: { refine: 2 }, balance: 10 },
  } }));
  await page.getByRole("button", { name: "Refine design", exact: true }).click();
  await page.getByRole("dialog", { name: "Open Design Extract?" }).getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/design-extract\/refined-handoff$/);
  await expect(page.getByRole("button", { name: "Refine design · 2 Claws", exact: true })).toBeEnabled();
});
