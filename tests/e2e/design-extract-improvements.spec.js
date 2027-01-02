import { test, expect } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import sharp from "sharp";
import JSZip from "jszip";
import { getLayerImageData, initializeCanvas, readPsd } from "ag-psd";
import { readFile } from "node:fs/promises";
import { selectVariant } from "../../src/lib/designExtractVariants";
loadEnvConfig(process.cwd());

async function session(page) {
  const user = { id: "improvements-admin", email: "admin@test.com", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const auth = { access_token: `${encode({ alg: "HS256" })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.test`, refresh_token: "test", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  await page.addInitScript(({ key, value }) => { document.cookie = `${key}=base64-${value}; path=/; SameSite=Lax`; localStorage.setItem("cookie_consent", "declined"); }, { key: `sb-${ref}-auth-token`, value: encode(auth) });
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  const fixture = await sharp({ create: { width: 40, height: 60, channels: 4, background: { r: 241, g: 43, b: 93, alpha: .8 } } }).png().toBuffer();
  await page.route("https://improvements.test/**", route => route.fulfill({ contentType: "image/png", body: fixture }));
  return fixture;
}
const layer = { id: "element", url: "https://improvements.test/layer.png", name: "Artwork", width: 40, height: 60, visible: true, locked: false, composition: { x: 10, y: 20, scale: 1 }, layout: { x: 300, y: 0, scale: 2 } };
const document = layers => ({ id: "improvements", revision: 0, source_url: "https://improvements.test/source.png", manifest: { version: 1, width: 400, height: 600, layers } });

test("layer allowance opens with the project and stays aligned while refreshing", async ({ page }) => {
  await session(page);
  const layers = [layer, { ...layer, id: "second", name: "Badge", layout: { ...layer.layout, x: 500 } }];
  const project = document(layers);
  const layerIds = layers.map(item => item.id);
  const allowance = { state: "locked", remaining: { upscale: 2, svg: 2 } };
  await page.route("**/api/design-extract/improvements", route => {
    if (route.request().method() === "PATCH") {
      project.revision++;
      project.manifest.layers = route.request().postDataJSON().layers;
      return route.fulfill({ json: { project } });
    }
    return route.fulfill({ json: { project, job: { id: "batch", kind: "extract", status: "accepted" },
      nanoExtraction: true, finishSummary: { layerIds, allowance } } });
  });
  let reads = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/api/design-extract/improvements/finish?*", async route => {
    reads++;
    await gate;
    return route.fulfill({ json: { layerIds, allowance: { state: "unlocked", remaining: { upscale: 1, svg: 2 } } } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const tools = page.getByRole("region", { name: "Layer actions" });
  const list = page.getByRole("region", { name: "Layer list", exact: true });
  const price = tools.getByText("1 Claw", { exact: true });
  for (const name of ["Artwork", "Badge"]) {
    await list.getByRole("button", { name: new RegExp(name) }).click();
    await expect(price).toBeVisible();
    await expect(tools.getByText("2 included")).toHaveCount(2);
  }
  expect(reads).toBe(0);
  const title = await tools.getByText("Unlock both once", { exact: true }).boundingBox();
  const cost = await price.boundingBox();
  expect(Math.abs(title.y + title.height / 2 - cost.y - cost.height / 2)).toBeLessThan(1);
  const row = tools.getByRole("button", { name: "Upscale image", exact: true });
  const before = await row.boundingBox();
  try {
    await page.getByLabel("Layer name", { exact: true }).fill("Team badge");
    await expect.poll(() => reads).toBe(1);
    await expect(price).toBeVisible();
    expect(await row.boundingBox()).toEqual(before);
  } finally { release(); }
  await expect(tools.getByText("1 left")).toBeVisible();
  expect(await row.boundingBox()).toEqual(before);
  await list.getByRole("button", { name: /Artwork/ }).click();
  await expect(tools.getByText("1 left")).toBeVisible();
  expect(reads).toBe(1);
});

test("restore missing layers reopens the recorded sheet without submitting a new extraction", async ({ page }) => {
  await session(page);
  const graphics = ["Badge", "Left panel", "Right panel", "Background"].map((name, index) => ({
    ...layer, id: `graphic-${index}`, name, layout: { ...layer.layout, x: 300 + index * 120 },
  }));
  const calls = [];
  await page.route("**/api/design-extract/improvements", route => {
    if (route.request().method() === "POST") calls.push(route.request().postDataJSON());
    const partial = calls.length === 0;
    return route.fulfill({ json: {
      project: document(partial ? graphics.slice(0, 2) : graphics),
      job: { kind: "extract", id: "recorded", status: "accepted", canRestoreNanoLayers: partial },
    } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const restore = page.getByRole("button", { name: /Restore missing layers/ });
  await expect(restore).toBeInViewport();
  await restore.click();
  await expect(restore).toHaveCount(0);
  for (const { name } of graphics) {
    await expect(page.getByRole("button", { name: `Select ${name}`, exact: true })).toBeInViewport();
  }
  expect(calls).toEqual([{ action: "restore-nano-layers", jobId: "recorded", revision: 0 }]);
});

test("canvas corner resize preserves proportions and saves the new scale", async ({ page }) => {
  await session(page);
  let project = document([layer]);
  await page.route("**/api/design-extract/improvements", route => {
    if (route.request().method() === "PATCH") {
      project = { ...project, revision: project.revision + 1, manifest: { ...project.manifest, layers: route.request().postDataJSON().layers } };
    }
    return route.fulfill({ json: { project, job: null } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const artwork = page.getByRole("button", { name: "Select Artwork", exact: true });
  await artwork.click();
  const corner = artwork.locator('[data-resize-corner="nw"]');
  await expect(corner).toBeVisible();
  await corner.hover();
  const before = await artwork.boundingBox();
  const handle = await corner.boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - before.width / 2, y - before.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = await artwork.boundingBox();
  expect(after.x + after.width).toBeCloseTo(before.x + before.width, 0);
  expect(after.y + after.height).toBeCloseTo(before.y + before.height, 0);
  expect(after.width / before.width).toBeCloseTo(1.5);
  expect(after.height / before.height).toBeCloseTo(1.5);
  await expect.poll(() => project.revision).toBeGreaterThan(0);
  expect(project.manifest.layers[0].layout.scale).toBeCloseTo(3);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => project.manifest.layers[0].layout.scale).toBe(2);
});

test("Design Extract guide loops and only the toolbar submits extraction", async ({ page }) => {
  await session(page);
  const project = document([]);
  const billing = { mode: "paid", balance: 4, priceVersion: "design-extract-v1", prices: { extract: 2 } };
  let submissions = 0;
  await page.route("**/api/design-extract/improvements", route => {
    if (route.request().method() === "POST") {
      submissions++;
      expect(route.request().postDataJSON().acknowledgedClaws).toBe(2);
      return route.fulfill({ json: { job: { id: "extract", kind: "extract", status: "queued" } } });
    }
    return route.fulfill({ json: { project, job: null, billing } });
  });
  await page.goto("/design-extract/improvements");
  const intro = page.getByRole("dialog", { name: "Design Extract" });
  const video = intro.locator("video");
  await expect.poll(() => video.evaluate(element => element.loop && element.muted && element.currentTime > 0)).toBe(true);
  const fitError = await video.evaluate(element => {
    const { width, height } = element.getBoundingClientRect();
    return Math.abs(height * element.videoWidth / element.videoHeight - width);
  });
  expect(fitError).toBeLessThan(1);
  await intro.getByRole("button", { name: "Got it" }).click();
  await expect(intro).toBeHidden();
  expect(submissions).toBe(0);
  await page.reload();
  await expect(intro).toBeHidden();
  expect(submissions).toBe(0);
  await page.getByRole("toolbar").getByRole("button", { name: "Extract elements · 2 Claws" }).click();
  const trace = page.locator('[data-trace="source"]');
  await expect(trace).toBeVisible();
  // The display-only fixture must keep showing activity without a made-up outline.
  await expect(trace.locator("[data-scan]")).toHaveCount(0);
  await expect(page.locator('[class*="artworkSweep"]')).toHaveCSS("animation-name", /traceWipe/);
  await expect(trace.locator("[data-pen][transform]")).toHaveCount(2);
  await expect(trace.locator("[data-pen]").first()).toHaveCSS("opacity", "1");
  await expect.poll(() => submissions).toBe(1);
  await expect(intro).toBeHidden();
});

test("PNG color controls persist and export the adjusted appearance", async ({ page }) => {
  const png = await session(page);
  let project = document([layer]);
  await page.route("**/api/design-extract/improvements**", route => {
    if (route.request().url().includes("/asset")) return route.fulfill({ body: png, contentType: "image/png" });
    if (route.request().method() === "PATCH") {
      project = { ...project, revision: project.revision + 1, manifest: { ...project.manifest, layers: route.request().postDataJSON().layers } };
    }
    return route.fulfill({ json: { project, job: null } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const artwork = page.getByRole("button", { name: "Select Artwork", exact: true });
  await artwork.click();
  const properties = page.getByRole("complementary", { name: "Layer properties" });
  const { width } = await properties.boundingBox();
  await page.getByRole("button", { name: "Adjust colors" }).click();
  const picker = page.getByRole("complementary", { name: "Adjust colors" });
  await expect(properties).toBeHidden();
  expect((await picker.boundingBox()).width).toBe(width);
  await picker.getByRole("button", { name: "Violet" }).click();
  await expect(artwork.getByRole("img")).toHaveCSS("filter", /hue-rotate\(-90deg\)/);
  await picker.getByRole("slider", { name: "Hue" }).press("ArrowRight");
  await expect(artwork.getByRole("img")).toHaveCSS("filter", /hue-rotate\(-89deg\)/);
  await picker.getByRole("slider", { name: "Brightness" }).press("End");
  await expect(artwork.getByRole("img")).toHaveCSS("filter", /brightness\(2\)/);
  await picker.getByRole("button", { name: "Back to layer properties" }).click();
  await properties.getByRole("button", { name: "Adjust colors" }).click();
  await expect(picker.getByRole("slider", { name: "Hue" })).toHaveValue("-89");
  await picker.getByRole("button", { name: "Reset" }).click();
  await expect(artwork.getByRole("img")).toHaveCSS("filter", "none");
  await page.getByRole("slider", { name: "Saturation" }).press("Home");
  await expect(picker.getByRole("img", { name: "Color adjustment preview" })).toHaveCount(0);
  await expect(artwork.getByRole("img")).toHaveCSS("filter", /saturate\(0\)/);
  await expect(picker.getByRole("button", { name: "Apply colors" })).toHaveCount(0);
  await picker.getByRole("button", { name: "Back to layer properties" }).click();
  await expect(properties).toBeVisible();
  await expect(artwork.getByRole("img")).toHaveCSS("filter", /saturate\(0\)/);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PNG", exact: true }).click();
  const bytes = await readFile(await (await download).path());
  const [r, g, b, alpha] = await sharp(bytes).ensureAlpha().raw().toBuffer();
  expect(r).toBe(g);
  expect(g).toBe(b);
  expect(alpha).toBeLessThan(255);
  expect(alpha).toBeGreaterThan(0);
  await page.reload();
  await expect(artwork.getByRole("img")).toHaveCSS("filter", /saturate\(0\)/);
});

test("returning home keeps projects and the balance visible during refresh", async ({ page }) => {
  await session(page);
  await page.addInitScript(() => {
    localStorage.setItem("desaynclaw:orbit:last-seen:improvements-admin", String(Date.now()));
    localStorage.setItem("ai_disclaimer_seen", "true");
  });
  const project = { ...document([layer]), name: "Returning artwork", trace_type: "design_extract", created_at: new Date().toISOString(), original_image_url: "https://improvements.test/source.png" };
  let returning = false;
  let releaseRefresh;
  const refresh = new Promise(resolve => { releaseRefresh = resolve; });
  let releaseOpening;
  const opening = new Promise(resolve => { releaseOpening = resolve; });
  await page.route("**/rest/v1/profiles*", async route => {
    if (returning) await refresh;
    await route.fulfill({ json: { credits: returning ? 41 : 42 } });
  });
  await page.route("**/api/design-extract?**", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("scope")) return route.fulfill({ json: { enabled: true } });
    if (returning) await refresh;
    return route.fulfill({ json: { projects: [project] } });
  });
  await page.route("**/api/design-extract/improvements", async route => {
    await opening;
    return route.fulfill({ json: { project, job: null } });
  });

  try {
    await page.goto("/");
    await expect(page.getByRole("button", { name: /42 Claws available/ })).toBeVisible();
    const returningCard = page.getByRole("button", { name: /Returning artwork/ });
    await page.locator(".recent-card").filter({ has: returningCard }).getByRole("button", { name: "Favorite project" }).click();
    const favorites = page.getByRole("button", { name: "Favorites", exact: true });
    await favorites.click();
    const search = page.getByRole("searchbox", { name: "Search recent projects" });
    await search.fill("Returning");
    const listView = page.getByRole("button", { name: "List view" });
    await listView.click();
    await returningCard.press("Enter");
    const loader = page.getByRole("status", { name: "Opening saved project" });
    await expect(loader).toHaveText("Opening workspace");
    await expect(page).toHaveURL(/\/design-extract\/improvements$/);
    await expect(loader).toBeVisible();
    // The seeded preview must already be centered even if the GET is stalled.
    const canvas = page.getByRole("region", { name: "Design canvas", exact: true });
    const source = canvas.getByRole("img", { name: "Original flat design" });
    await expect(source).toBeAttached();
    await expect.poll(async () => {
      const [viewport, artwork] = await Promise.all([canvas.boundingBox(), source.boundingBox()]);
      return viewport && artwork ? Math.abs(artwork.x + artwork.width / 2 - viewport.x - viewport.width / 2) : Infinity;
    }).toBeLessThan(2);
    releaseOpening();
    const guide = page.getByRole("dialog", { name: "Design Extract", exact: true });
    await expect(guide).toBeHidden();
    await expect(loader).toBeHidden();
    await page.getByRole("button", { name: "Close Design Extract guide" }).click();
    returning = true;
    await page.getByRole("button", { name: "Go to Home" }).click();
    await expect(returningCard).toBeFocused();
    await expect(favorites).toHaveAttribute("aria-pressed", "true");
    await expect(search).toHaveValue("Returning");
    await expect(listView).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: /42 Claws available/ })).toBeVisible();
    await expect(page.locator(".recent-projects .skeleton-card")).toHaveCount(0);
  } finally {
    releaseOpening();
    releaseRefresh();
  }
  await expect(page.getByRole("button", { name: /41 Claws available/ })).toBeVisible();
});

test("garment pair opens the shared crop dialog before showing a preview", async ({ page }) => {
  test.setTimeout(60000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const png = await session(page);
  await page.addInitScript(() => {
    localStorage.setItem("desaynclaw:orbit:last-seen:improvements-admin", String(Date.now()));
    localStorage.setItem("ai_disclaimer_seen", "true");
  });
  await page.goto("/");
  await page.locator(".hero-action-bar").getByRole("button", { name: "New Project" }).click();
  await page.locator('[data-workspace-card="garment"]').click();
  const setup = page.getByRole("dialog", { name: "New project details", includeHidden: true });
  await expect.poll(async () => (await setup.boundingBox()).width).toBeLessThan(500);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const singleWidth = (await setup.boundingBox()).width;
  await setup.getByRole("button", { name: "Front + Back" }).click();
  const uploadPanel = setup.getByRole("region", { name: "Front and back crops" });
  const slide = await uploadPanel.evaluate(panel => {
    const animation = panel.getAnimations().find(candidate => candidate instanceof CSSAnimation);
    if (!animation) return null;
    animation.pause();
    const duration = animation.effect.getTiming().duration;
    const offsetAt = progress => {
      animation.currentTime = duration * progress;
      return new DOMMatrixReadOnly(getComputedStyle(panel).transform).m41;
    };
    const start = offsetAt(.15);
    const end = offsetAt(.8);
    animation.play();
    return { start, end };
  });
  expect(slide).not.toBeNull();
  expect(slide.start).toBeLessThan(-150);
  expect(slide.end - slide.start).toBeGreaterThan(150);
  await expect.poll(async () => (await setup.boundingBox()).width).toBeGreaterThan(singleWidth + 300);
  await expect(setup.getByRole("button", { name: "Browse file for front" })).toBeInViewport();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setup.getByRole("button", { name: "Single side" }).click();
  await expect(uploadPanel).toHaveCount(0);
  await setup.getByRole("button", { name: "Front + Back" }).click();
  const reducedFrames = await uploadPanel.evaluate(panel => {
    const animation = panel.getAnimations().find(candidate => candidate instanceof CSSAnimation);
    return animation?.effect.getKeyframes().map(frame => frame.clipPath);
  });
  expect(reducedFrames).toEqual(["inset(0px 65% 0px 0px)", "inset(0px)"]);
  const file = { name: "DAVRAA_2026_FINAL.png", mimeType: "image/png", buffer: png };
  await setup.locator('input[type="file"]').setInputFiles(file);
  await expect(setup.getByAltText("Front torso crop", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click({ timeout: 15000 });
  const crop = page.getByRole("dialog", { name: "Crop front torso" });
  await expect(crop.getByText("Front + Back · Step 1 of 2")).toBeVisible();
  const source = crop.getByAltText("Crop source");
  await expect(source).toHaveCSS("opacity", "1");
  const { x, y, width, height } = await source.boundingBox();
  await page.mouse.move(x + width * .2, y + height * .2);
  await page.mouse.down();
  await page.mouse.move(x + width * .8, y + height * .8, { steps: 5 });
  await page.mouse.up();
  await crop.getByRole("button", { name: "Apply front crop" }).click();
  await expect(crop.getByRole("status").filter({ hasText: "Front crop ready" })).toBeVisible();
  await expect(crop).toBeHidden();
  await expect(setup.getByText("Crop ready", { exact: true })).toBeVisible();
  await expect(setup.getByAltText("Front torso crop", { exact: true })).toHaveCount(0);
  await expect(setup.getByRole("button", { name: "Browse file for back" })).toBeVisible();
  await expect(setup.getByText("Draft saved on this device.")).toBeVisible();
  await expect(setup.getByRole("textbox", { name: "Project Name" })).toHaveValue("DAVRAA 2026 Final");
  await setup.getByRole("button", { name: "Close draft" }).click();
  await page.reload();
  const draftCard = page.locator(".recent-card").filter({ hasText: "Draft" });
  await draftCard.getByRole("button", { name: /Draft.*DAVRAA 2026 Final/ }).click();
  await expect(setup.getByRole("button", { name: "Browse file for back" })).toBeVisible();
  const backImage = await page.evaluateHandle(bytes => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "back.png", { type: "image/png" }));
    return transfer;
  }, [...png]);
  await setup.locator("[data-drag-active]").dispatchEvent("drop", { dataTransfer: backImage });
  await expect(setup.getByAltText("Back torso crop", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click({ timeout: 15000 });
  const backCrop = page.getByRole("dialog", { name: "Crop back torso" });
  await expect(backCrop.getByText("Front + Back · Step 2 of 2")).toBeVisible();
  await backCrop.getByRole("button", { name: "Close crop modal" }).click();
  await expect(setup.getByText("Crop ready", { exact: true })).toBeVisible();
  await expect(setup.getByRole("button", { name: "Browse file for back" })).toBeVisible();
  const generate = setup.getByRole("button", { name: "Generate both · 2 Claws" });
  await expect(generate).toBeDisabled();
  await setup.locator('input[type="file"]').setInputFiles({ ...file, name: "back.png" });
  await page.getByRole("button", { name: "Continue to crop", exact: true }).click({ timeout: 15000 });
  const backSource = backCrop.getByAltText("Crop source");
  await expect(backSource).toHaveCSS("opacity", "1");
  const box = await backSource.boundingBox();
  await page.mouse.move(box.x + box.width * .2, box.y + box.height * .2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .8, box.y + box.height * .8, { steps: 5 });
  await page.mouse.up();
  await page.route("**/api/upload-url", route => {
    const data = route.request().postDataJSON();
    expect(data.purpose).toBe("standard");
    return route.fulfill({ json: { uploadUrl: `https://pair.test/${data.fileName}`, publicUrl: `https://pair.test/users/improvements-admin/${data.fileName}` } });
  });
  let releaseBack;
  const backUpload = new Promise(resolve => { releaseBack = resolve; });
  await page.route("https://pair.test/**", async route => {
    if (route.request().url().endsWith("garment-back.jpg")) await backUpload;
    await route.fulfill({ status: 200 });
  });
  let submissions = 0;
  let statusPolls = 0;
  await page.route("**/api/garment-pair**", route => {
    if (route.request().method() === "POST") {
      submissions++;
      const { id, front, back, mode, name } = route.request().postDataJSON();
      expect(front).toMatch(/garment-front\.jpg$/);
      expect(back).toMatch(/garment-back\.jpg$/);
      expect(mode).toBe("mockup_erase");
      expect(name).toBe("DAVRAA 2026 Final");
      return route.fulfill({ json: { id }, status: 202 });
    }
    const poll = statusPolls++;
    return route.fulfill({ json: { pairId: "paired-project", sides: ["front", "back"].map(side => {
      const status = poll >= (side === "front" ? 1 : 2) ? "completed" : "processing";
      const url = `https://improvements.test/${side}.png`;
      const projectId = `${side}-project`;
      return { side, status, url, projectId, project: { id: projectId, trace_type: "mockup",
        original_image_url: url, generated_image_url: status === "completed" ? url : null } };
    }) } });
  });
  await page.route("**/rest/v1/projects?**", route => {
    const id = new URL(route.request().url()).searchParams.get("id")?.slice(3);
    if (!id) return route.fallback();
    const url = `https://improvements.test/${id}.png`;
    return route.fulfill({ json: { id, trace_type: "mockup", garment_pair_role: id === "back-project" ? "back" : "front",
      generated_image_url: url, original_image_url: url } });
  });
  const finishStages = [];
  await page.route("**/api/trace", route => {
    const input = route.request().postDataJSON();
    finishStages.push([input.projectId, input.step]);
    return route.fulfill({ json: { fileUrl: "https://improvements.test/upscaled.png", persisted: true } });
  });
  await page.route("**/api/trace-step3", route => {
    const input = route.request().postDataJSON();
    finishStages.push([input.projectId, "svg"]);
    return route.fulfill({ json: { svg_url: "https://improvements.test/result.svg" } });
  });
  await backCrop.getByRole("button", { name: "Apply back crop" }).click();
  await expect(backCrop.getByRole("status").filter({ hasText: "Back crop ready" })).toBeVisible();
  await expect(generate).toBeEnabled();
  await expect(setup.getByText("Draft saved on this device.")).toBeVisible();
  await setup.getByRole("button", { name: "Close draft" }).click();
  await page.reload();
  await draftCard.getByRole("button", { name: /Draft.*DAVRAA 2026 Final/ }).click();
  await expect(setup.getByAltText("Front torso crop", { exact: true })).toBeVisible();
  await expect(setup.getByAltText("Back torso crop", { exact: true })).toBeVisible();
  expect(submissions).toBe(0);
  await generate.click();
  const transfer = page.getByRole("dialog", { name: "Opening Garment Extract" });
  try {
    await expect(transfer.getByRole("status")).toHaveAccessibleName("Uploading both sides");
    await expect(transfer.locator("svg")).toBeVisible();
    await expect(transfer).toHaveText("");
    expect(submissions).toBe(0);
  } finally {
    releaseBack();
  }
  await expect.poll(() => submissions).toBe(1);
  await expect(page.locator(".garment-workspace-ui .garment-canvas-pair")).toBeVisible();
  expect(await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("desaynclaw-garment-drafts", 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const count = db.transaction("drafts").objectStore("drafts").count();
      count.onsuccess = () => { db.close(); resolve(count.result); };
      count.onerror = () => { db.close(); reject(count.error); };
    };
  }))).toBe(0);
  const sidebar = page.locator('.garment-settings-dock[aria-label="AI Trace Settings"]');
  await expect(sidebar).not.toHaveAttribute("data-retracted", "true");
  await expect(page.getByLabel("Front Flat Extract progress")).toBeVisible();
  await expect(page.getByRole("group", { name: "Completed steps" })).toBeEmpty();
  await expect(sidebar).toHaveAttribute("data-retracted", "true");
  await expect(page.getByLabel("Back Flat Extract progress")).toBeVisible();
  await expect(page.getByRole("group", { name: "Completed steps" })).toHaveText("Front");
  await expect(sidebar.getByRole("link", { name: "Download front" })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  const backDownload = sidebar.getByRole("link", { name: "Download back" });
  await expect(backDownload).toBeVisible();
  await expect(backDownload).toHaveAttribute("href", /[?&]download=garment-back\.png$/);
  await expect(sidebar.getByRole("button", { name: "Front", exact: true })).toBeVisible();
  await expect(sidebar.getByText("Automatically balances detail and performance for the best vector output.")).toBeVisible();
  const savedArtwork = sidebar.getByRole("complementary", { name: "Saved artwork" });
  await expect(savedArtwork).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 780 });
  await expect.poll(async () => {
    const tracingGuide = await savedArtwork.boundingBox();
    const tracingFooter = await page.locator(".studio-statusbar").boundingBox();
    return tracingGuide.y + tracingGuide.height - tracingFooter.y;
  }).toBeLessThanOrEqual(0);
  await expect.poll(() => sidebar.locator(".pp-scroll-region").evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await sidebar.getByRole("button", { name: /Resume HD \+ SVG/ }).click();
  await expect.poll(() => finishStages).toEqual([["back-project", 2], ["back-project", "svg"]]);
  await expect(page.getByRole("link", { name: "Open workspace" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/garment-pair\/[^/?]+\?side=back$/);
  expect(submissions).toBe(1);
  await page.goto("/workspace/back-project");
  await expect(page.locator(".garment-workspace-ui .garment-canvas-pair")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Export as PSD" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/garment-pair\/paired-project\?side=back$/);
  await expect(page.getByRole("heading", { name: "Garment Extract · Front + Back" })).toBeVisible();
  await expect(page.locator(".studio-topbar").getByRole("group", { name: "Garment side" })).toHaveCount(0);
  const sidebarSwitch = sidebar.getByRole("group", { name: "Garment side" });
  await sidebarSwitch.getByRole("button", { name: "Front" }).click();
  await expect(sidebarSwitch.getByRole("button", { name: "Front" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(sidebarSwitch.getByRole("button", { name: "Front" })).toHaveAttribute("aria-pressed", "true");
});

test("Garment pair keeps the crop and support reference when repeat extraction is paused", async ({ page }) => {
  await session(page);
  const crop = "https://improvements.test/front.png";
  const back = { id: "back-project", trace_type: "mockup", garment_pair_role: "back", original_image_url: crop, generated_image_url: crop, svg_url: "https://improvements.test/back.svg" };
  await page.route("**/rest/v1/projects?**", route => route.fulfill({ json: back }));
  await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"/>' }));
  let retryCalls = 0;
  await page.route("**/api/garment-pair**", route => {
    if (route.request().method() === "PATCH") retryCalls += 1;
    return route.fulfill({ json: { sides: [
      { side: "front", status: "refunded", attemptId: "front-attempt", projectId: "front-project",
        project: { id: "front-project", trace_type: "mockup", original_image_url: crop },
        moderation: { reference: "fal-front-reference", retryAt: Date.now() + 60_000 } },
      { side: "back", status: "completed", projectId: back.id, project: back, url: back.generated_image_url },
    ] } });
  });
  await page.goto("/garment-pair/paused-pair?side=front");
  const alert = page.getByRole("alert").filter({ hasText: "fal-front-reference" });
  await expect(alert).toContainText("1 Claw refunded.");
  await expect(alert.getByRole("link", { name: "Download front crop" })).toBeVisible();
  await expect(alert.getByRole("link", { name: "Contact support" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry Front · 1 Claw" })).toHaveCount(0);
  await page.getByRole("group", { name: "Garment side" }).getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("button", { name: "Export as SVG" })).toBeEnabled();
  expect(retryCalls).toBe(0);
});

test("paired garments can inspect both seams without changing project files", async ({ page }) => {
  const png = await session(page);
  const sides = ["front", "back"].map(side => {
    const url = "https://improvements.test/" + side + ".png";
    const project = { id: side, trace_type: "mockup", garment_pair_role: side,
      original_image_url: url, generated_image_url: url };
    return { side, projectId: side, url, project, status: "completed" };
  });
  await page.route("**/api/garment-pair?**", route => route.fulfill({ json: { sides } }));
  await page.route("**/rest/v1/projects?**", route => route.fulfill({ json: sides[0].project }));
  await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/png", body: png }));
  await page.goto("/garment-pair/seams");
  await page.getByRole("button", { name: "Check side seams" }).click();
  const review = page.getByRole("dialog", { name: "Check side seams" });
  await review.getByText("Left to right").click();
  await expect(review).toContainText("Back right · Front left");
  await review.getByRole("slider").press("ArrowRight");
  await expect(review).toContainText("0.5%");
  await review.getByText("Reset offset").click();
  await expect(review.getByRole("slider")).toHaveValue("0");
  await review.getByText("Done").click();
  await expect(review).toHaveCount(0);
});

test("paired workspace shows automatic HD and SVG progress without a resume click", async ({ page }) => {
  await session(page);
  const resultUrl = "https://improvements.test/front.png";
  const backCropUrl = "https://improvements.test/back.webp";
  const project = { id: "front-project", trace_type: "mockup", garment_pair_role: "front",
    original_image_url: resultUrl, generated_image_url: resultUrl };
  await page.route("**/rest/v1/projects?**", route => route.fulfill({ json: project }));
  let poll = 0;
  await page.route("**/api/garment-pair?**", route => {
    const stage = poll++;
    return route.fulfill({ json: { sides: [
      { side: "front", status: "completed", projectId: project.id, url: resultUrl,
        finishStage: stage === 0 ? "step2" : stage === 1 ? "step3" : null,
        project: { ...project, upscaled_image_url: stage > 0 ? "https://improvements.test/hd.png" : null,
          svg_url: stage > 1 ? "https://improvements.test/vector.svg" : null } },
      { side: "back", status: "refunded", projectId: "back-project",
        project: { id: "back-project", trace_type: "mockup", original_image_url: backCropUrl } },
    ] } });
  });
  await page.goto("/garment-pair/automatic-finishing");
  const checks = page.getByRole("group", { name: "Completed steps" });
  const dock = page.locator(".garment-settings-dock");
  await expect(page.getByLabel("HD Upscale progress")).toBeVisible();
  await expect(checks).toHaveText("Extracted");
  await expect(dock).toHaveAttribute("data-retracted", "true");
  // The shared tracing overlay paints the gradient on the emblem's outline.
  await expect(page.getByLabel("HD Upscale progress").locator("svg:has(linearGradient) path").first()).toHaveCSS("stroke", /url\(/);
  await expect(page.getByLabel("Vector SVG progress")).toBeVisible();
  await expect(checks.locator("span")).toHaveText(["Extracted", "Upscaled"]);
  await expect(dock).toHaveAttribute("data-retracted", "true");
  await expect(page.getByRole("button", { name: "Export as SVG" })).toBeEnabled();
  await expect(dock).not.toHaveAttribute("data-retracted", "true");
  await page.setViewportSize({ width: 1440, height: 920 });
  await expect(page.getByRole("button", { name: "Download all (ZIP)" })).toHaveCSS("flex-direction", "column");
  await expect.poll(() => page.locator(".pp-scroll-region").evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1440, height: 780 });
  const printingGuide = page.getByRole("complementary", { name: "Before printing" });
  await expect(printingGuide).toBeVisible();
  const footerBounds = await page.locator(".studio-statusbar").boundingBox();
  await expect.poll(async () => {
    const guideBounds = await printingGuide.boundingBox();
    return guideBounds.y + guideBounds.height;
  }).toBeLessThanOrEqual(footerBounds.y);
  expect(await page.locator(".pp-scroll-region").evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
  const sides = page.getByRole("group", { name: "Garment side" });
  await sides.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Back extraction failed. 1 Claw refunded." })).toBeVisible();
  await expect(dock.getByLabel("Color Detail")).toBeDisabled();
  await expect(dock.getByText("SVG Mode", { exact: true })).toBeVisible();
  for (const name of [/Standard SVG/, /Precision SVG/, "Download back", "Extract design elements", "Export as SVG",
    "Export as PSD", "Download all (ZIP)", "Save to Drive", "Palette preview", "Before / After Compare"]) {
    const control = dock.getByRole("button", { name });
    await expect(control).toBeVisible();
    await expect(control).toBeDisabled();
  }
  await expect(printingGuide).toBeVisible();
  await expect.poll(async () => {
    const guideBounds = await printingGuide.boundingBox();
    return guideBounds.y + guideBounds.height;
  }).toBeLessThanOrEqual(footerBounds.y);
  await expect(page.getByRole("link", { name: "Return to projects" })).toHaveAttribute("href", "/#start");
  await expect(page.getByRole("link", { name: "Download back crop" })).toHaveAttribute("href",
    `/api/proxy?url=${encodeURIComponent(backCropUrl)}&download=garment-back-crop.webp`);
  await expect(page.getByRole("button", { name: "Crop Image First" })).toHaveCount(0);
  await sides.getByRole("button", { name: "Front" }).click();
  await expect(page.getByRole("button", { name: "Export as SVG" })).toBeEnabled();
});

test("homepage only highlights and accepts image drops inside the upload box", async ({ page }) => {
  await session(page);
  await page.addInitScript(() => {
    localStorage.setItem("desaynclaw:orbit:last-seen:improvements-admin", String(Date.now()));
    localStorage.setItem("ai_disclaimer_seen", "true");
  });
  await page.goto("/");
  const dashboard = page.getByRole("region", { name: "Project dashboard" });
  const outside = dashboard.locator("header").first();
  const zone = dashboard.getByRole("region", { name: "Upload files" });
  const chooser = page.getByText("What are you creating?", { exact: true });
  await expect(zone).toBeVisible();
  const image = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["artwork"], "artwork.webp", { type: "image/webp" }));
    return transfer;
  });
  await outside.dispatchEvent("dragover", { dataTransfer: image });
  await expect(zone).toHaveAttribute("data-drag-active", "false");
  await zone.dispatchEvent("dragover", { dataTransfer: image });
  await expect(zone).toHaveAttribute("data-drag-active", "true");
  await expect(page.getByText("Drop your image anywhere")).toHaveCount(0);
  await zone.dispatchEvent("dragleave", { dataTransfer: image });
  await expect(zone).toHaveAttribute("data-drag-active", "false");
  await outside.dispatchEvent("drop", { dataTransfer: image });
  await expect(chooser).toBeHidden();
  await zone.dispatchEvent("drop", { dataTransfer: image });
  await expect(chooser).toBeVisible();
  await expect(zone).toHaveAttribute("data-drag-active", "false");
});

test("project manager shows a single card for a paired garment", async ({ page }) => {
  await session(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("desaynclaw:orbit:last-seen:improvements-admin", String(Date.now()));
    localStorage.setItem("ai_disclaimer_seen", "true");
  });
  await page.route("**/rest/v1/projects?**", route => route.fulfill({ json: ["pair", "front", "back"].map(role => ({
    id: `paired-${role}`, name: role === "pair" ? "Paired jersey" : `Hidden ${role}`, trace_type: "mockup",
    garment_pair_role: role, created_at: new Date().toISOString(),
  })) }));
  let releaseStatus;
  const status = new Promise(resolve => { releaseStatus = resolve; });
  await page.route("**/api/garment-pair?id=paired-pair", async route => {
    await status;
    return route.fulfill({ status: 404, json: { error: "Could not load extraction status." } });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Paired jersey/ })).toHaveCount(1);
  await expect(page.getByText("1 project", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Hidden (front|back)/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Workspace menu for/ }).click();
  await page.getByRole("button", { name: /View all projects/i }).click();
  const dialog = page.getByRole("dialog", { name: "All Projects" });
  await expect(dialog.getByRole("button", { name: /Paired jersey/ })).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: /Hidden (front|back)/ })).toHaveCount(0);
  try {
    await dialog.getByRole("button", { name: /Paired jersey/ }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    const loader = page.getByRole("status", { name: "Opening saved project" });
    await expect(loader).toHaveText("Opening workspace");
    await expect(page).toHaveURL(/\/garment-pair\/paired-pair$/);
    await expect(loader).toBeVisible();
    await expect(loader.locator("..")).toHaveCSS("animation-name", "none");
    await expect(loader.locator("svg")).toHaveCSS("animation-name", "none");
    releaseStatus();
    await expect(loader).toBeHidden();
    await expect(page.locator(".studio-statusbar").getByRole("alert")).toHaveText("Could not load extraction status.");
  } finally {
    releaseStatus();
  }
});

test("opening a saved single-side garment keeps the loader until the workspace is ready", async ({ page }) => {
  await session(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.setItem("desaynclaw:orbit:last-seen:improvements-admin", String(Date.now()));
    localStorage.setItem("ai_disclaimer_seen", "true");
  });
  const project = {
    id: "saved-jersey",
    name: "Saved jersey",
    trace_type: "mockup",
    created_at: new Date().toISOString(),
    original_image_url: "https://improvements.test/original.png",
    generated_image_url: "https://improvements.test/flat.png",
  };
  let releaseProject;
  const loadingProject = new Promise(resolve => { releaseProject = resolve; });
  await page.route("**/rest/v1/projects?**", async route => {
    if (!new URL(route.request().url()).searchParams.has("id")) {
      return route.fulfill({ json: [project] });
    }
    await loadingProject;
    return route.fulfill({ json: project });
  });

  try {
    await page.goto("/");
    await page.getByRole("button", { name: /Saved jersey/ }).click();
    const loader = page.getByRole("status", { name: "Opening saved project" });
    await expect(loader).toHaveText("Opening workspace");
    await expect(page).toHaveURL(/\/workspace\/saved-jersey$/);
    await expect(loader).toBeVisible();
    const logo = loader.locator("svg");
    await expect(logo.locator("stop").first()).toHaveCSS("stop-color", "rgb(244, 244, 241)");
    await expect(logo.locator("path")).toHaveCSS("fill", /url\(/);
    const sweepPosition = () => logo.locator("linearGradient").evaluate(
      gradient => gradient.gradientTransform.animVal.getItem(0).matrix.e
    );
    const firstPosition = await sweepPosition();
    await expect.poll(sweepPosition).not.toBe(firstPosition);
    releaseProject();
    await expect(loader).toBeHidden();
    await expect(page.locator(".garment-canvas-pair")).toBeVisible();
  } finally {
    releaseProject();
  }
});

test("recent project expiry dates stay aligned during reload and appear in All Projects", async ({ page }) => {
  await session(page);
  await page.addInitScript(() => {
    localStorage.setItem("desaynclaw:orbit:last-seen:improvements-admin", String(Date.now()));
    localStorage.setItem("ai_disclaimer_seen", "true");
  });
  const projects = Array.from({ length: 6 }, (_, index) => ({
    id: `refresh-${index}`, name: `Project ${index}`, trace_type: "design_extract",
    created_at: new Date().toISOString(), original_image_url: "https://improvements.test/source.png",
    ...(index === 0 && { expires_at: new Date(Date.now() + 86400000).toISOString() }),
  }));
  let pause = false;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route("**/api/design-extract?**", async route => {
    if (new URL(route.request().url()).searchParams.has("scope")) return route.fulfill({ json: { enabled: true } });
    if (pause) await pending;
    return route.fulfill({ json: { projects } });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Project 0/ })).toBeVisible();
  pause = true;
  let releaseScripts;
  const scripts = new Promise(resolve => { releaseScripts = resolve; });
  await page.route("**/_next/**/*.js*", async route => {
    if (route.request().resourceType() === "script") await scripts;
    return route.continue();
  });
  try {
    await page.reload({ waitUntil: "commit" });
    await expect(page.locator("html")).toHaveAttribute("data-member-home-pending", "true");
    await expect(page.locator(".has-guest-home")).toBeAttached();
    await expect(page.locator(".has-guest-home")).toBeHidden();
  } finally {
    releaseScripts();
  }
  const loadingCards = page.locator("[data-project-scroll] > .recent-grid .skeleton-card");
  const measureThumbnails = () => page.locator("[data-project-scroll] > .recent-grid .recent-thumb").evaluateAll(thumbs => {
    const panel = thumbs[0].closest(".recent-projects").getBoundingClientRect();
    return thumbs.map(thumb => {
      const { x, y, width, height } = thumb.getBoundingClientRect();
      return { x: x - panel.x, y: y - panel.y, width, height };
    });
  });
  let loadingBounds;
  try {
    await expect(loadingCards).toHaveCount(6);
    await expect(page.getByRole("searchbox", { name: "Search recent projects" })).toBeDisabled();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    loadingBounds = await measureThumbnails();
  } finally {
    release();
  }
  const projectCard = page.getByRole("button", { name: /Project 0/ });
  await expect(projectCard).toBeVisible();
  await page.locator("[data-project-scroll]").evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  expect(await measureThumbnails()).toEqual(loadingBounds);
  expect(loadingBounds[0].width).toBeGreaterThanOrEqual(220);
  await expect(page.getByRole("searchbox", { name: "Search recent projects" })).toHaveCSS("height", "40px");
  await expect(page.locator(".recent-privacy-note")).toContainText("Private projects · Auto-delete after 3 days");
  await expect(page.locator(".recent-privacy-note").getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
  await expect(page.locator("[data-project-scroll] > .recent-grid")).toHaveCSS("gap", "16px");
  await expect(projectCard.locator(".recent-info")).toHaveCSS("border-top-style", "none");
  const newProject = page.locator(".hero-action-bar").getByRole("button", { name: "New Project", exact: true });
  await expect(newProject).toHaveCSS("background-image", "none");
  await expect(newProject).toHaveCSS("background-color", "rgb(255, 215, 0)");
  await expect(newProject).toHaveCSS("border-top-left-radius", "8px");
  await newProject.click();
  const workspacePicker = page.getByRole("dialog", { name: "Choose a workspace" });
  expect(await workspacePicker.locator("[data-workspace-card]").evaluateAll(cards =>
    cards.map(card => card.dataset.workspaceCard))).toEqual(["garment", "design_extract", "upscale", "logo", "pattern", "bg_remover"]);
  const pickerRows = await workspacePicker.locator("[data-workspace-card]").evaluateAll(cards =>
    cards.map(card => card.offsetTop));
  expect(pickerRows[1]).toBe(pickerRows[0]);
  expect(pickerRows[2]).toBeGreaterThan(pickerRows[0]);
  for (const name of ["Garment Extract", "Design Extract"]) {
    const card = workspacePicker.getByRole("button", { name, exact: true });
    expect((await card.boundingBox()).height).toBeGreaterThanOrEqual(172);
  }
  await expect(workspacePicker).toHaveCSS("max-width", "960px");
  await expect(workspacePicker).toHaveCSS("zoom", "1.1");
  expect((await workspacePicker.boundingBox()).width).toBeCloseTo(1056, 0);
  const desktopViewport = page.viewportSize();
  for (const viewport of [{ width: 640, height: 520 }, { width: 390, height: 600 }]) {
    await page.setViewportSize(viewport);
    await expect(workspacePicker).toBeInViewport({ ratio: 1 });
    expect(await workspacePicker.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(workspacePicker.getByRole("button", { name: "Design Extract", exact: true })).toBeAttached();
  }
  await page.setViewportSize(desktopViewport);
  await page.keyboard.press("Escape");
  await expect(workspacePicker).toBeHidden();
  await expect(projectCard.locator(".recent-project-created")).toHaveAttribute("datetime", projects[0].created_at);
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload image", exact: true }).click();
  await picker;
  const designPicker = page.waitForEvent("filechooser");
  await page.locator(".hero-action-bar").getByRole("button", { name: "Design Extract", exact: true }).click();
  expect(await (await designPicker).element().getAttribute("aria-label")).toBe("Upload Design Extract artwork");
  await expect(projectCard.locator(".recent-project-expiry")).toHaveAttribute("datetime", projects[0].expires_at);
  await expect(projectCard.locator(".recent-project-expiry")).toHaveCSS("font-weight", "500");
  await expect(projectCard.locator(".recent-tool-label")).toHaveCSS("color", "rgb(146, 149, 145)");
  await expect(projectCard.locator(".recent-tool-label")).toHaveCSS("white-space", "nowrap");
  await expect(page.getByRole("button", { name: /Project 1/ }).locator(".recent-project-expiry")).toHaveAttribute("datetime",
    new Date(Date.parse(projects[1].created_at) + 3 * 86400000).toISOString());
  await page.getByRole("button", { name: /Workspace menu for/ }).click();
  await page.getByRole("button", { name: "View all projects" }).click();
  await expect(page.getByRole("dialog", { name: "All Projects" }).getByRole("button", { name: /Project 0/ }).locator(".recent-project-expiry"))
    .toHaveAttribute("datetime", projects[0].expires_at);
});

test("Design Refined resumes the batch and makes every option available without confirmation", async ({ page }) => {
  const png = await session(page);
  let project = document([]), job = null, submissions = 0;
  project.manifest.workspaceMode = "refine";
  const layers = [1, 2, 3].map(i => ({ ...layer, id: "option-" + i, name: "Option " + i, layout: { x: 300 * i, y: 0, scale: 2 }, composition: { x: 0, y: 0, scale: 10 } }));
  const billing = { mode: "paid", balance: 4, priceVersion: "design-extract-v1", prices: { refine: 2 } };
  await page.route("**/api/design-extract/improvements**", route => {
    const request = route.request();
    if (request.url().includes("/asset")) return route.fulfill({ body: png, contentType: "image/png" });
    if (request.url().endsWith("/sync")) {
      project = { ...project, revision: 1, manifest: { ...project.manifest, layers, latestRefinementBatchId: job.id } };
      job = { ...job, status: "accepted", result: { layers }, billing_state: "settled" };
    }
    else if (request.method() === "POST") {
      const body = request.postDataJSON();
      expect(body).toMatchObject({ kind: "refine", layerId: null, revision: 0, acknowledgedClaws: 2 });
      submissions++;
      job = { id: "refinement", kind: "refine", status: "queued" };
    }
    return route.fulfill({ json: { project, job, billing } });
  });
  await page.goto("/design-extract/improvements");
  const intro = page.getByRole("dialog", { name: "Design Refined" });
  await expect.poll(() => intro.locator("video").evaluate(video => video.loop && video.currentTime > 0)).toBe(true);
  await intro.getByRole("button", { name: "Got it" }).click();
  await page.getByRole("toolbar").getByRole("button", { name: "Refine design · 2 Claws", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: "Waiting for AI" })).toBeVisible();
  await expect(page.getByLabel("Design refinement progress").getByText(/elapsed/)).toBeVisible();
  await page.reload();
  await expect(intro).toBeHidden();
  const canvas = page.getByRole("region", { name: "Design canvas" });
  await expect(canvas.getByRole("button", { name: /^Select Option [123]$/ })).toHaveCount(3);
  await canvas.getByRole("button", { name: "Select Option 2", exact: true }).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Source result comparison" })).toBeVisible();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByRole("button", { name: "Convert to SVG", exact: false })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Upscale image", exact: false })).toBeEnabled();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PNG", exact: true }).click();
  expect(await readFile(await (await download).path())).toEqual(png);
  await page.reload();
  await expect(canvas.getByRole("button", { name: /^Select Option [123]$/ })).toHaveCount(3);
  expect(submissions).toBe(1);
});

test("the optional manual cutout extracts one whole design and its filled background", async ({ page }) => {
  const png = await session(page);
  const pieces = [{ ...layer, name: "Gold crown" }, { ...layer, id: "background", name: "Background · Filled", guidedBackground: true, filledGuidedBackground: true,
    layout: { x: 440, y: 0, scale: 2 } }];
  const ready = { id: "guided-review", kind: "segment", status: "ready", guided: true, result: { layers: pieces } };
  let project = document([]), request, job = null;
  await page.route("**/api/design-extract/improvements**", route => {
    const req = route.request();
    if (req.url().includes("/asset")) return route.fulfill({ body: png, contentType: "image/png" });
    if (req.url().endsWith("/sync")) {
      job = ready;
      return route.fulfill({ json: { project, job, guidedCutouts: true } });
    }
    if (req.method() === "POST") {
      const body = req.postDataJSON();
      if (body.action === "accept") {
        project = { ...document([pieces[1], pieces[0]]), revision: 1 };
        job = { ...ready, status: "accepted" };
      } else { request = body; job = { ...ready, status: "saving", fillingBackground: true, result: { layers: [pieces[0]] } }; }
    }
    return route.fulfill({ json: { project, job, guidedCutouts: true } });
  });
  await page.goto("/design-extract/improvements");
  await expect(page.getByRole("button", { name: "Extract elements", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Extraction method", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Manual cutout", exact: true }).click();
  expect(request).toBeUndefined();
  await page.getByRole("textbox", { name: "Design to keep", exact: true }).fill("Gold crown");
  const image = page.getByAltText("Original flat design", { exact: true });
  await expect(image).toBeVisible();
  await expect(page.getByRole("button", { name: "Extract as one PNG", exact: true })).toBeDisabled();
  await expect.poll(() => image.evaluate(async element => {
    const sample = () => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { position: [x, y, width, height].map(Math.round).join(","), hit: document.elementFromPoint(x + width * .18, y + height * .25) === element };
    };
    const first = sample();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const second = sample();
    return first.position === second.position && second.hit;
  })).toBe(true);
  const bounds = await image.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .18, bounds.y + bounds.height * .25);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .7, bounds.y + bounds.height * .55, { steps: 6 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Extract as one PNG", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: "Filling background…", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quick download ZIP", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Preview Gold crown", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview Background · Filled", exact: true })).toBeVisible();
  expect(request).toMatchObject({ kind: "segment", extractionMode: "guided", targetName: "Gold crown", layerId: null, selectionBox: { left: expect.any(Number), top: expect.any(Number), right: expect.any(Number), bottom: expect.any(Number) } });
  await expect(page.getByRole("button", { name: "Quick download ZIP", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Quick export PSD", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Accept layers", exact: true }).click();
  await expect(page.getByRole("button", { name: "Extract elements", exact: true })).toBeEnabled();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Quick download ZIP", exact: true }).click();
  const archive = await JSZip.loadAsync(await readFile(await (await download).path()));
  expect(await archive.file("2-Gold_crown.png").async("nodebuffer")).toEqual(png);
  expect(await archive.file("1-Background___Filled.png").async("nodebuffer")).toEqual(png);
});

test("restores the completed background-last result from Layers without a paid retry", async ({ page }) => {
  const png = await session(page);
  const pieces = Array.from({ length: 6 }, (_, index) => ({
    ...layer, id: `part-${index}`, name: index ? `Graphic ${index}` : "Background",
    layout: { x: 300 + index * 120, y: 0, scale: 2 },
  }));
  const requests = [];
  await page.route("**/api/design-extract/improvements**", route => {
    const req = route.request();
    if (req.url().includes("/asset")) return route.fulfill({ body: png, contentType: "image/png" });
    if (req.method() === "POST") requests.push(req.postDataJSON());
    const job = { id: "done", kind: "extract", automaticSeparation: true, guided: true, billing_state: "refunded" };
    if (requests.length) return route.fulfill({ json: {
      project: { ...document(pieces), revision: 1 }, job: { ...job, status: "accepted" },
    } });
    return route.fulfill({ json: {
      project: document([]), guidedCutouts: true, billing: { mode: "paid", balance: 0, prices: { extract: 2 } },
      job: { ...job, status: "failed", recordedDecompositionJobId: "done" },
    } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  await page.getByRole("button", { name: "Restore generated artwork" }).click();
  await expect(page.getByRole("button", { name: "Select Background", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select Graphic 5", exact: true })).toBeVisible();
  expect(requests).toEqual([{ action: "recover", jobId: "done" }]);
});

test("one click extracts white-background graphics with Nano Banana and exports a PNG ZIP", async ({ page }) => {
  const png = await session(page);
  const pieces = [{ ...layer, name: "Whole wordmark" }, { ...layer, id: "emblem", name: "Emblem", layout: { x: 440, y: 0, scale: 2 } }, {
    ...layer, id: "ribbon", name: "Ribbon", layout: { x: 580, y: 0, scale: 2 },
  }, {
    ...layer, id: "background", name: "Background", layout: { x: 720, y: 0, scale: 2 },
  }];
  let project = document([]), job = null;
  const ready = { id: "separation", kind: "extract", status: "ready", automaticSeparation: true, guided: true, result: { layers: pieces, replaceExtraction: true } };
  const billing = { mode: "paid", balance: 4, prices: { extract: 2, split: 2, segment: 1 } };
  const requests = [];
  const reviewDownloads = [];
  await page.route("**/api/design-extract/improvements**", route => {
    const req = route.request();
    if (req.url().includes("/asset")) {
      const params = new URL(req.url()).searchParams;
      if (params.has("review")) reviewDownloads.push(params.get("layer"));
      return route.fulfill({ body: png, contentType: "image/png" });
    }
    if (req.url().endsWith("/sync")) job = ready;
    else if (req.method() === "POST") {
      const body = req.postDataJSON();
      requests.push(body);
      if (body.action === "accept") {
        project = { ...document(pieces), revision: 1 };
        job = { ...ready, status: "accepted" };
      } else job = { ...ready, status: "saving", result: null };
    }
    return route.fulfill({ json: { project, job, billing, guidedCutouts: true } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  await expect(page.getByText(/reusable graphics on white/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Output background", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Extract elements · 2 Claws", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: "Saving your layers", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Design to keep", exact: true })).toHaveCount(0);
  expect(requests).toMatchObject([{ kind: "extract", extractionMode: "automatic-white", acknowledgedClaws: 2 }]);
  expect(requests[0]).not.toHaveProperty("selectionBox");
  await expect(page.getByRole("button", { name: "Preview Whole wordmark", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview Emblem", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview Ribbon", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview Background", exact: true })).toBeVisible();
  const properties = page.getByRole("complementary", { name: "Layer properties", exact: true });
  await properties.getByRole("button", { name: "Close layer properties", exact: true }).click();
  await page.getByRole("button", { name: "Inspect generated Emblem", exact: true }).click();
  await expect(properties.getByText("Emblem", { exact: true })).toBeVisible();
  await expect(properties.getByText(/40 × 60 px/)).toBeVisible();
  await expect(properties.getByRole("button", { name: "Upscale image", exact: true })).toHaveCount(0);
  const preview = page.waitForEvent("download");
  await properties.getByRole("button", { name: "Download PNG", exact: true }).click();
  expect((await preview).suggestedFilename()).toBe("Emblem.png");
  expect(reviewDownloads).toEqual(["emblem"]);
  await properties.getByRole("button", { name: "Accept layers & edit", exact: true }).click();
  await expect(properties.getByRole("textbox", { name: "Layer name", exact: true })).toHaveValue("Emblem");
  await expect(properties.getByRole("button", { name: "Upscale image", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: /Extract elements/ })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Quick download ZIP", exact: true }).click();
  const archive = await JSZip.loadAsync(await readFile(await (await download).path()));
  expect(Object.keys(archive.files)).toEqual(["manifest.json", "1-Whole_wordmark.png", "2-Emblem.png", "3-Ribbon.png", "4-Background.png"]);
});

test("saved Nano Banana graphics export as separate Photoshop layers", async ({ page }) => {
  const png = await session(page);
  const project = document([
    { ...layer, id: "background", name: "Background", composition: { x: 0, y: 0, scale: 10 } },
    layer,
    { ...layer, id: "emblem", name: "Emblem", composition: { x: 54, y: 32, scale: 1 } },
  ]);
  const billing = { mode: "paid", balance: 4, prices: { extract: 2, split: 2, segment: 1 } };
  await page.route("**/api/design-extract/improvements**", route => route.request().url().includes("/asset")
    ? route.fulfill({ body: png, contentType: "image/png" })
    : route.fulfill({ json: { project, job: null, billing, nanoExtraction: true } }));
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const toggle = page.getByRole("button", { name: "Layers", exact: true });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(page.getByRole("complementary", { name: "Layers", exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Quick export PSD", exact: true }).click();
  const psd = readPsd(await readFile(await (await download).path()), { skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true });
  expect(psd.children).toMatchObject([
    { name: "Original reference", hidden: true },
    { name: "Background", left: 0, top: 0 },
    { name: "Artwork", left: 10, top: 20 },
    { name: "Emblem", left: 54, top: 32 },
  ]);
});

test("guided white-background results expose Export PSD without the Nano Banana flag", async ({ page }) => {
  await session(page);
  const project = document([layer]);
  await page.route("**/api/design-extract/improvements", route => route.fulfill({
    json: { project, job: null, guidedCutouts: true, nanoExtraction: false },
  }));
  await page.goto("/design-extract/improvements");
  await expect(page.getByRole("button", { name: "Quick export PSD", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Export layered PSD", exact: true })).toBeEnabled();
});

test("reopening a Nano Banana result saves the layers automatically and enables editing", async ({ page }) => {
  await session(page);
  let project = document([]);
  let job = { id: "nano-ready", status: "ready", kind: "extract", automaticSeparation: true, autoAccept: true,
    result: { layers: [layer], warnings: ["A separate background could not be identified."] } };
  let syncs = 0;
  const writes = [];
  await page.route("**/api/design-extract/improvements**", route => {
    const req = route.request();
    if (req.url().endsWith("/sync")) {
      syncs++;
      project = { ...document([layer]), revision: 1 };
      job = { ...job, status: "accepted", autoAccept: false };
    } else if (req.method() === "POST") writes.push(req.postDataJSON());
    return route.fulfill({ json: { project, job, guidedCutouts: true } });
  });
  await page.goto("/design-extract/improvements");
  await expect(page.getByText("Saving layers…", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  await expect(page.getByRole("button", { name: /Accept layers/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Select Artwork", exact: true }).click();
  const properties = page.getByRole("complementary", { name: "Layer properties", exact: true });
  await expect(properties.getByRole("button", { name: "Upscale image", exact: true })).toBeEnabled();
  await page.getByText("Extraction notes", { exact: true }).click();
  await expect(page.getByText("A separate background could not be identified.", { exact: true })).toBeVisible();
  expect(syncs).toBe(1);
  expect(writes).toEqual([]);
});

test("a fragmented pending review can be discarded before automatic extraction", async ({ page }) => {
  await session(page);
  const project = document([]);
  let job = { id: "fragment-job", kind: "extract", status: "ready", qualityReview: true, result: { layers: [{ ...layer, name: "Fragment" }] } };
  const writes = [];
  await page.route("**/api/design-extract/improvements", route => {
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON());
      job = { ...job, status: "rejected" };
    }
    return route.fulfill({ json: { project, job, qualityReview: true, guidedCutouts: true } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  await page.getByRole("button", { name: "Discard result", exact: true }).click();
  await expect(page.getByRole("button", { name: "Extract elements", exact: true })).toBeEnabled();
  expect(writes).toMatchObject([{ action: "reject", jobId: "fragment-job", revision: 0 }]);
});

test("an existing local review can regroup flat colors and restore its suggestions without another extraction", async ({ page }) => {
  await session(page);
  const project = document([]);
  const raw = { id: "review-job", kind: "extract", status: "ready", qualityReview: true, result: { layers: [{ ...layer, name: "Curve fragment" }] } };
  const grouped = { ...raw, result: { groupedByColor: true, layers: [{ ...layer, id: "pink", name: "Pink artwork" }] } };
  let regroup;
  await page.route("**/api/design-extract/improvements", route => {
    if (route.request().method() === "PATCH") {
      regroup = route.request().postDataJSON();
      return route.fulfill({ json: { draftId: "colors-draft", job: grouped } });
    }
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { project, job: raw, qualityReview: true } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Group by color", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preview Pink artwork", exact: true })).toBeVisible();
  expect(regroup).toMatchObject({ action: "quality-review", jobId: raw.id, edit: "regroup-colors", revision: 0 });
  await expect(page.getByRole("button", { name: "Quick export PSD", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Restore original cutouts", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preview Curve fragment", exact: true })).toBeVisible();
});

test("local extraction reviews a draft before exporting its accepted pixels and native placement", async ({ page }) => {
  const source = await session(page);
  const pixels = Buffer.alloc(40 * 60 * 4);
  pixels.set([29, 87, 133, 255], 4);
  pixels.set([170, 78, 55, 128], (2 * 40 + 2) * 4);
  pixels.set([29, 87, 133, 255], (30 * 40 + 22) * 4);
  const cutout = await sharp(pixels, { raw: { width: 40, height: 60, channels: 4 } }).png().toBuffer();
  const grouped = { ...layer, id: "group", name: "Wordmark", url: "https://improvements.test/group.png" };
  const fragments = [{ ...layer, name: "First fragment", needsReview: true, layout: { ...layer.layout, scale: .1 } }, { ...layer, id: "other", name: "Second fragment", layout: { x: 460, y: 0, scale: 2 } }];
  let project = document([]), armed = false, acceptedDraft, start, edit;
  const ready = { id: "review-job", kind: "extract", status: "ready", qualityReview: true, result: { layers: fragments, missing: ["Emblem"] } };
  await page.route("**/api/design-extract/improvements**", route => {
    const request = route.request();
    if (request.url().includes("/asset")) return route.fulfill({ body: request.url().includes("layer=source") ? source : cutout, contentType: "image/png" });
    if (request.method() === "PATCH") {
      edit = request.postDataJSON();
      return route.fulfill({ json: { draftId: "draft-1", job: { ...ready, result: { layers: [grouped] } } } });
    }
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      if (body.action === "accept") {
        acceptedDraft = body.draftId;
        project = { ...document([grouped]), revision: 1 };
        return route.fulfill({ json: { project, job: { ...ready, status: "accepted" }, qualityReview: true } });
      }
      start = body; armed = true;
    }
    return route.fulfill({ json: { project, job: armed ? ready : null, qualityReview: true } });
  });
  await page.goto("/design-extract/improvements");
  const method = page.getByLabel("Extraction method", { exact: true });
  await expect(method).toHaveValue("review");
  await page.getByRole("button", { name: "Extract elements", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review extracted layers", exact: true })).toBeVisible();
  expect(start.extractionMode).toBe("review");
  await expect(page.getByText("Needs review", { exact: true })).toBeVisible();
  await expect(page.getByText(/Emblem stayed in Remaining artwork/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Quick export PSD", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(page.getByRole("button", { name: "Inspect generated First fragment" })).toHaveCSS("background-color", "rgb(244, 244, 241)");
  await page.getByRole("button", { name: "100% detail", exact: true }).click();
  await expect.poll(() => page.getByRole("button", { name: "Inspect generated First fragment" }).evaluate(el => el.getBoundingClientRect().width)).toBeCloseTo(40, 1);
  await page.getByRole("button", { name: "Group fragments", exact: true }).click();
  await page.getByRole("button", { name: "Group First fragment", exact: true }).click();
  await page.getByRole("button", { name: "Group Second fragment", exact: true }).click();
  await page.getByRole("button", { name: "Group selected", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preview Wordmark", exact: true })).toBeVisible();
  expect(edit).toMatchObject({ action: "quality-review", edit: "group", layerIds: ["element", "other"], revision: 0 });
  await page.screenshot({ path: "test-results/design-pilot-review.png" });
  await page.getByRole("button", { name: "Accept layers", exact: true }).click();
  await expect(page.getByRole("button", { name: "Export layered PSD", exact: true })).toBeEnabled();
  expect(acceptedDraft).toBe("draft-1");
  await expect(page.getByRole("button", { name: "Select Wordmark", exact: true })).toHaveAttribute("aria-pressed", "true");
  async function download(name) {
    const result = page.waitForEvent("download");
    await page.getByRole("button", { name, exact: true }).click();
    return readFile(await (await result).path());
  }
  expect(await download("Download PNG")).toEqual(cutout);
  const archive = await JSZip.loadAsync(await download("Download all · ZIP"));
  expect(await archive.file("1-Wordmark.png").async("nodebuffer")).toEqual(cutout);
  expect(JSON.parse(await archive.file("manifest.json").async("string")).layers[0].composition).toEqual(grouped.composition);
  const psd = readPsd(await download("Export layered PSD"), { useRawData: true, skipCompositeImageData: true, skipThumbnail: true });
  expect(psd.children.map(item => item.name)).toEqual(["Original reference", "Wordmark"]);
  const exported = psd.children[1];
  expect(exported).toMatchObject({ left: 10, top: 20, right: 50, bottom: 80 });
  initializeCanvas(() => { throw new Error("This test reads PSD layers as bytes"); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
  const rgba = getLayerImageData(exported).data;
  expect([...rgba.subarray(4, 8)]).toEqual([29, 87, 133, 255]);
  expect(rgba[(2 * 40 + 2) * 4 + 3]).toBe(128);
  expect(rgba[3]).toBe(0);
});
test('one-time layer upscale previews dimensions and disables repeat requests',async({page})=>{
  await session(page);let project=document([structuredClone(layer)]),requests=0,finish;
  const gate=new Promise(resolve=>{finish=resolve;});
  await page.route('**/api/design-extract/improvements',route=>route.fulfill({json:{project,job:null}}));
  await page.route('**/api/design-extract/improvements/upscale',async route=>{
    requests++;expect(route.request().postDataJSON()).toEqual({layerId:'element',revision:0});await gate;
    project={...project,revision:1,manifest:{...project.manifest,layers:[{...layer,width:160,height:240,url:'https://improvements.test/enhanced.png',composition:{...layer.composition,scale:.25},layout:{...layer.layout,scale:.5},upscale:{state:'done'}}]}};
    await route.fulfill({json:{project}});
  });
  await page.goto('/design-extract/improvements');
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  await page.getByRole('button',{name:'Select Artwork',exact:true}).click();
  const inspector = page.getByRole("complementary", { name: "Layer properties", exact: true });
  await expect(inspector).toBeVisible();
  await page.getByRole("region", { name: "Design canvas" }).click({ position: { x: 12, y: 70 } });
  await expect(inspector).toHaveCount(0);
  await page.getByRole('button',{name:'Select Artwork',exact:true}).click();
  await expect(page.getByRole('button',{name:'Select Artwork',exact:true})).toHaveCSS('border-radius','0px');
  await expect(page.getByText('AI layers or original cutouts?',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Review AI-generated details before production.',{exact:true})).toHaveCount(0);
  const tools = inspector.getByRole("region", { name: "Layer actions" });
  for (const name of ["Upscale image", "Remove background", "Convert to SVG"]) {
    const button = tools.getByRole("button", { name, exact: true });
    await expect(button.getByTitle("Advanced feature · Included")).toBeVisible();
    await expect(button.getByText("New", { exact: true })).toBeVisible();
    await expect(button).toHaveCSS("text-align", "left");
    await expect(button).toHaveCSS("color", "rgb(244, 244, 241)");
  }
  for (const name of ['Properties', 'Download PNG']) {
    const button = inspector.getByRole('button', { name, exact: true });
    await expect(button).toHaveCSS('background-color', 'rgb(244, 244, 241)');
    await expect(button).toHaveCSS('color', 'rgb(11, 11, 11)');
  }
  await expect(inspector.getByRole("button", { name: "Download PNG", exact: true })).toHaveCSS("border-top-width", "2px");
  for (const name of ["Forward", "Backward", "Adjust colors"]) {
    const button = inspector.getByRole("button", { name, exact: true });
    await expect(button).not.toHaveCSS("background-color", "rgb(17, 19, 21)");
  }
  await expect(page.locator('#layer-upscale-details')).toHaveText('Up to 160 × 240 px');
  await page.getByRole('button',{name:'Upscale image',exact:true}).click();
  await expect(page.getByRole('button',{name:'Upscaling image…',exact:true}).getByTitle("Advanced feature · Included")).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Image upscale progress',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Upscaling image…',exact:true})).toBeDisabled();
  finish();await expect(page.getByRole('region',{name:'Image upscale progress',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Already upscaled',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Already upscaled',exact:true}).getByTitle("Advanced feature · Included")).toHaveCount(0);
  await page.reload();await page.getByRole('button',{name:'Select Artwork',exact:true}).click();
  await expect(page.getByRole('button',{name:'Already upscaled',exact:true})).toBeDisabled();expect(requests).toBe(1);
});

test("confirms the one-Claw unlock once and then uses the included SVG action", async ({ page }) => {
  await session(page);
  let project = document([layer]);
  let balance = 4, paid = 0, svgRequests = 0;
  await page.route("**/api/design-extract/improvements", route => route.fulfill({ json: { project, job: null,
    billing: { mode: "paid", balance, priceVersion: "design-extract-v1", prices: { extract: 2, split: 2, segment: 1 } },
  } }));
  await page.route("**/api/design-extract/improvements/upscale", route => {
    const { acknowledgedClaws } = route.request().postDataJSON();
    if (acknowledgedClaws !== 1) return route.fulfill({ status: 409, json: { code: "DESIGN_FINISH_UNLOCK_REQUIRED", error: "Unlock required." } });
    paid++; balance--;
    project = { ...project, revision: 1, manifest: { ...project.manifest, layers: [{ ...layer, width: 80, height: 120, upscale: { state: "done" } }] } };
    return route.fulfill({ json: { project } });
  });
  await page.route("**/api/design-extract/improvements/svg", route => {
    svgRequests++;
    expect(route.request().postDataJSON()).not.toHaveProperty("acknowledgedClaws");
    expect(balance).toBe(3);
    const vector = { ...layer, id: "included-svg", name: "Artwork SVG", kind: "svg", layout: { x: 470, y: 0, scale: 2 } };
    project = { ...project, revision: 2, manifest: { ...project.manifest, layers: [...project.manifest.layers, vector] } };
    return route.fulfill({ json: { project, layerId: vector.id } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  await page.getByRole("button", { name: "Select Artwork", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Unlock Upscale + SVG" });
  await page.getByRole("button", { name: "Upscale image", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate(element => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return Math.max(Math.abs(left + width / 2 - window.innerWidth / 2),
      Math.abs(top + height / 2 - window.innerHeight / 2));
  })).toBeLessThan(2);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(paid).toBe(0);
  await page.getByRole("button", { name: "Upscale image", exact: true }).click();
  await dialog.getByRole("button", { name: "Unlock · 1 Claw", exact: true }).click();
  await expect(page.getByRole("button", { name: "Already upscaled", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Convert to SVG", exact: true }).click();
  await expect(page.getByRole("button", { name: "Select Artwork SVG", exact: true })).toBeVisible();
  expect(paid).toBe(1);
  expect(svgRequests).toBe(1);
});

test('large layers explain the upscale limit before a request is made',async({page})=>{
  await session(page);let requests=0;
  const project=document([{...layer,width:3372,height:5086}]);
  await page.route('**/api/design-extract/improvements',route=>route.fulfill({json:{project,job:null}}));
  await page.route('**/api/design-extract/improvements/upscale',route=>{requests++;return route.fulfill({status:500,json:{error:'Unexpected request'}});});
  await page.goto('/design-extract/improvements');await page.getByRole('button',{name:'Select Artwork',exact:true}).click();
  await expect(page.getByRole('button',{name:'Already high resolution',exact:true})).toBeDisabled();
  await expect(page.locator('#layer-upscale-details')).toContainText('3372 × 5086 px');
  await expect(page.locator('#layer-upscale-details')).toContainText('exceeds supported size limits');
  await expect(page.getByRole('alert').filter({hasText:'supported size limits'})).toHaveCount(0);expect(requests).toBe(0);
});
test('operation errors fade at the lower left without moving the workspace',async({page})=>{
 await session(page);const project=document([structuredClone(layer)]);
 await page.route('**/api/design-extract/improvements',route=>route.fulfill({json:{project,job:null}}));
 await page.route('**/api/design-extract/improvements/svg',route=>route.fulfill({status:422,json:{error:'This SVG uses unsupported gradient fills. Download the original SVG.'}}));
 await page.goto('/design-extract/improvements');await page.getByRole('button',{name:'Select Artwork',exact:true}).click();
 const canvas=page.getByRole('region',{name:'Design canvas',exact:true});const before=await canvas.boundingBox();
 await page.getByRole('button',{name:'Convert to SVG',exact:true}).click();
 const notice=page.getByRole('alert').filter({hasText:'Notice'});await expect(notice).toContainText('unsupported gradient');await expect(notice).toHaveCSS('position','fixed');
 const box=await notice.boundingBox();expect(box.x).toBe(20);expect(box.y).toBeGreaterThan(500);expect(await canvas.boundingBox()).toEqual(before);
 await expect(notice).toHaveCSS('opacity','1');await expect(notice).toHaveCSS('transition-property','opacity, transform');await expect(notice).toHaveCount(0,{timeout:11000});
});

test('selected layer conversion inserts SVG and exports editable PSD shapes',async({page})=>{
  await session(page);
  let project=document([structuredClone(layer)]);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60" viewBox="0 0 40 60"><path fill="#f00" d="M0 0h40v30H0z"/><path fill="#00f" d="M0 30h40v30H0z"/></svg>';
  await page.route('https://improvements.test/vector.svg',route=>route.fulfill({contentType:'image/svg+xml',body:svg}));
  const png=await sharp({create:{width:40,height:60,channels:4,background:'#f00'}}).png().toBuffer();
  await page.route('**/api/design-extract/improvements/asset?*',route=>route.fulfill({contentType:route.request().url().includes('format=svg')?'image/svg+xml':'image/png',body:route.request().url().includes('format=svg')?svg:png}));
  await page.route('**/api/design-extract/improvements',route=>route.fulfill({json:{project,job:null}}));
  let finish,requests=0;
  const gate=new Promise(resolve=>{finish=resolve;});
  await page.route('**/api/design-extract/improvements/svg',async route=>{
    requests++;expect(route.request().postDataJSON()).toEqual({layerId:'element',attach:true,revision:0});await gate;
    project={...project,revision:1,manifest:{...project.manifest,version:2,layers:[{...layer,visible:false,visibility:{overview:true,composition:false}},{...layer,id:'svg-element',name:'Artwork · SVG',kind:'svg',url:'https://improvements.test/vector.svg',previewUrl:'https://improvements.test/vector.png',sourceLayerId:'element',visibility:{overview:true,composition:true},vector:{pathCount:2,knotCount:8},layout:{x:450,y:0,scale:2}}]}};
    await route.fulfill({json:{project,layerId:'svg-element'}});
  });
  await page.goto('/design-extract/improvements');
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  await page.getByRole('button',{name:'Select Artwork',exact:true}).click();
  const inspector=page.getByRole('complementary',{name:'Layer properties'});
  await inspector.getByRole('button',{name:'Convert to SVG',exact:true}).click();
  await expect(inspector.getByRole('button',{name:'Converting to SVG…',exact:true})).toBeDisabled();
  const progress=page.getByRole('region',{name:'SVG conversion progress',exact:true});await expect(progress).toBeVisible();
  const label=progress.getByRole('status');await expect(label).toHaveText('Generating SVG…');await expect(label).toHaveCSS('position','static');
  const shimmer=await label.evaluate(el=>getComputedStyle(el).backgroundPosition);await expect.poll(()=>label.evaluate(el=>getComputedStyle(el).backgroundPosition)).not.toBe(shimmer);
  const sweep = progress.locator('[class*="artworkSweep"]');
  await expect(sweep).toHaveCSS("animation-name", /traceWipe/);
  await expect(sweep).toHaveCSS("animation-duration", "4.4s");
  expect(await sweep.evaluate(el => getComputedStyle(el, "::after").backgroundImage)).toContain("linear-gradient");
  const initial = await sweep.evaluate(el => getComputedStyle(el).transform);
  await expect.poll(() => sweep.evaluate(el => getComputedStyle(el).transform)).not.toBe(initial);
  finish();await expect(page.getByRole('button',{name:'Select Artwork · SVG',exact:true})).toBeVisible();await expect(progress).toHaveCount(0);
  await expect(inspector.getByRole('button',{name:'Download SVG',exact:true})).toBeEnabled();await expect(inspector.getByRole('button',{name:'Download SVG',exact:true}).locator('[data-premium-crown]')).toHaveCount(0);await expect(inspector.getByRole('button',{name:'Refine mask',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Select Artwork',exact:true})).toBeVisible();
  await page.reload();await expect(page.getByRole('button',{name:'Select Artwork · SVG',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Composition',exact:true}).click();await expect(page.getByRole('button',{name:'Select Artwork',exact:true})).toBeHidden();
  await expect(page.getByRole('button',{name:'Export layered PSD',exact:true}).locator('[data-premium-crown]')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Quick export PSD',exact:true}).locator('[data-premium-crown]')).toHaveCount(0);
  const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'Quick export PSD',exact:true}).click();
  const file=await downloading;const {readFile}=await import('node:fs/promises');const {readPsd}=await import('ag-psd');const saved=readPsd(await readFile(await file.path()),{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true});
  const group=saved.children.find(child=>child.name==='Artwork · SVG');expect(group.children).toHaveLength(2);expect(group.children.every(child=>child.vectorMask&&child.vectorFill)).toBe(true);expect(saved.children.find(child=>child.name==='Artwork').hidden).toBe(true);expect(requests).toBe(1);
  await file.saveAs('test-results/design-extract-editable-shapes.psd');
  await page.getByRole('button',{name:'Overview',exact:true}).click();await page.getByRole('button',{name:'Select Artwork · SVG',exact:true}).click();await page.screenshot({path:'test-results/design-extract-svg-canvas.png'});
});

test("a gradient SVG stays vector in ZIP and exports visible pixels in PSD", async ({ page }) => {
  const png = await session(page);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"><defs><linearGradient id="ink"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><path fill="url(#ink)" d="M0 0h40v60H0z"/></svg>';
  const gradient = { ...layer, kind: "svg", name: "Gradient", vector: { psdMode: "raster" }, previewUrl: "https://improvements.test/gradient.png" };
  await page.route("**/api/design-extract/improvements", route => route.fulfill({ json: { project: document([gradient]), job: null } }));
  await page.route("**/api/design-extract/improvements/asset?*", route => {
    const original = new URL(route.request().url()).searchParams.get("format") === "svg";
    return route.fulfill({ contentType: original ? "image/svg+xml" : "image/png", body: original ? svg : png });
  });
  await page.goto("/design-extract/improvements");
  const download = async name => {
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name, exact: true }).click();
    return readFile(await (await pending).path());
  };
  initializeCanvas(() => { throw new Error("This test reads PSD layers as bytes"); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
  const exported = readPsd(await download("Quick export PSD"), { useRawData: true, skipCompositeImageData: true, skipThumbnail: true });
  const pixels = exported.children.find(item => item.name === "Gradient");
  expect(pixels).toMatchObject({ left: 10, top: 20, right: 50, bottom: 80 });
  expect(getLayerImageData(pixels).data[3]).toBe(204);
  const zip = await JSZip.loadAsync(await download("Download all · ZIP"));
  expect(await zip.file("1-Gradient.svg").async("string")).toBe(svg);
});

test('new uploads frame the source and guide together above the toolbar',async({page})=>{
  await session(page);
  let project=document([]);
  let image;
  await page.route('https://improvements.test/**',route=>route.fulfill({contentType:'image/png',body:image}));
  await page.route('**/api/design-extract/improvements**',route=>route.fulfill({json:{project,job:null}}));
  for(const [width,height,sourceWidth,sourceHeight] of [[1920,960,800,1200],[1440,900,1200,600],[1024,720,600,1200]]) {
    project={...project,manifest:{...project.manifest,width:sourceWidth,height:sourceHeight}};
    image=await sharp({create:{width:sourceWidth,height:sourceHeight,channels:4,background:'#1A1C1E'}}).png().toBuffer();
    await page.setViewportSize({width,height});
    await page.goto('/design-extract/improvements');
    const canvas=page.getByRole('region',{name:'Design canvas',exact:true});
    const guide=page.getByRole('region',{name:'Getting started with Design Extract',exact:true});
    const source=page.getByAltText('Original flat design', {exact:true}).locator('..');
    const dock=page.getByRole('toolbar',{name:'Design editing tools'});
    const assertFramed=async()=>{
      await expect(guide).toBeVisible();
      await expect.poll(async()=>{
        const [c,g,s,d]=await Promise.all([canvas.boundingBox(),guide.boundingBox(),source.boundingBox(),dock.boundingBox()]);
        return g.x>=c.x+24 && g.x+g.width<=c.x+c.width-24 && s.x>=c.x+24 && Math.abs(s.y-g.y)<2 && Math.abs(s.height-g.height)<2 && Math.max(s.y+s.height,g.y+g.height)<d.y && Math.abs((s.x+g.x+g.width)/2-(c.x+c.width/2))<2;
      }).toBe(true);
    };
    await assertFramed();
    await page.setViewportSize({width:width-80,height:height-40});
    await assertFramed();
    await page.setViewportSize({width,height});
    await assertFramed();
    await page.getByRole('button',{name:'Zoom in',exact:true}).click();
    await page.getByRole('button',{name:'Fit',exact:true}).click();
    await assertFramed();
    if(width===1920)await page.screenshot({path:'test-results/design-extract-upload-framing.png'});
  }
});

test("manual cutout stays a secondary tool with explicit selection and review", async ({ page }) => {
  await session(page);
  let project = document([]), job = null, submitted = null;
  const billing = { mode: "paid", priceVersion: "design-extract-v1", prices: { extract: 2, split: 2, segment: 1 }, balance: 5 };
  const cutout = { ...structuredClone(layer), name: "Original artwork cutout", extractionMethod: "source-pixels" };
  await page.route("**/api/design-extract/improvements**", route => {
    const request = route.request();
    if (request.url().endsWith("/sync")) {
      job = { ...job, status: "ready", result: { layers: [cutout], warnings: [] } };
      return route.fulfill({ json: { project, job, billing: { ...billing, balance: 4 } } });
    }
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      if (body.action === "accept") {
        project = { ...project, revision: 1, manifest: { ...project.manifest, layers: [cutout] } };
        job = { ...job, status: "accepted" };
        return route.fulfill({ json: { project, job, billing: { ...billing, balance: 4 } } });
      }
      submitted = body;
      job = { id: "sam-cutout", kind: "segment", status: "queued", creditsRemaining: 4 };
      return route.fulfill({ json: { job } });
    }
    return route.fulfill({ json: { project, job, billing } });
  });
  await page.goto("/design-extract/improvements");
  const extract = page.getByRole("button", { name: "Manual cutout", exact: true });
  await expect(page.getByRole("button", { name: "Extract elements · 2 Claws", exact: true })).toHaveCSS("background-color", "rgb(255, 215, 0)");

  await extract.click();
  expect(submitted).toBeNull();
  const submit = page.getByRole("button", { name: "Extract selection · 1 Claw", exact: true });
  await expect(submit).toBeDisabled();
  await page.getByRole("button", { name: "Draw box", exact: true }).click();
  const source = page.getByAltText("Original flat design", { exact: true });
  const bounds = await source.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .2, bounds.y + bounds.height * .2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .7, bounds.y + bounds.height * .7, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByText(/Box added/)).toBeVisible();
  await expect(submit).toBeEnabled();
  expect(submitted).toBeNull();
  await page.getByRole("button", { name: "Exclude", exact: true }).click();
  await source.click();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect.poll(() => submitted?.kind).toBe("segment");
  expect(submitted).toMatchObject({ layerId: null, acknowledgedClaws: 1, priceVersion: "design-extract-v1" });
  expect(submitted.points).toHaveLength(1);
  expect(submitted.points[0].label).toBe(0);
  expect(submitted.selectionBox.left).toBeGreaterThan(0);
  expect(submitted.selectionBox.right).toBeGreaterThan(submitted.selectionBox.left);
  await page.getByRole("button", { name: "Accept layers", exact: true }).click();
  await expect(page.getByRole("button", { name: "Quick export PSD", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Extract elements · 2 Claws", exact: true })).toHaveCount(0);
  await expect(extract).toBeEnabled();
  await page.screenshot({ path: "test-results/design-extract-economical-cutout.png" });
});

test("Color Wand requires a fresh preview before saving artwork as a layer", async ({ page }) => {
  const png = await session(page);
  let project = document([]);
  const actions = [];
  await page.route("**/api/design-extract/improvements", route => {
    if (route.request().method() !== "PATCH") return route.fulfill({ json: { project, job: null } });
    const body = route.request().postDataJSON();
    actions.push(body.action);
    expect(body.selectionBox).toBeTruthy();
    expect(body.points).toHaveLength(1);
    if (body.action === "color-preview") return route.fulfill({ contentType: "image/png", body: png });
    project = { ...project, revision: 1, manifest: { ...project.manifest, layers: [{ ...layer, name: "Color cutout" }] } };
    return route.fulfill({ json: { project, layerId: layer.id } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Manual cutout", exact: true }).click();
  await page.getByRole("button", { name: "Color Wand", exact: true }).click();
  const source = page.getByAltText("Original flat design", { exact: true });
  const bounds = await source.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .2, bounds.y + bounds.height * .2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .75, bounds.y + bounds.height * .75, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Include", exact: true }).click();
  await source.click();
  const preview = page.getByRole("button", { name: "Preview cutout", exact: true });
  await preview.click();
  const image = page.getByAltText("Color Wand cutout preview");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("slider", { name: /Color tolerance/ }).press("ArrowRight");
  await expect(image).toHaveCount(0);
  await preview.click();
  await page.getByRole("button", { name: "Add layer", exact: true }).click();
  await expect(page.getByRole("region", { name: "Layer list" }).getByText("Color cutout", { exact: true })).toBeVisible();
  expect(actions).toEqual(["color-preview", "color-preview", "color-cutout"]);
});

test('composition layers cannot cover underlying artwork with preview backgrounds', async ({page})=>{
 await session(page);
 const items=[{...structuredClone(layer),id:'bottom',name:'Bottom'}, {...structuredClone(layer),id:'top',name:'Top'}];
 await page.route('**/api/design-extract/improvements', route=>route.fulfill({json:{project:document(items),job:null}}));
 await page.goto('/design-extract/improvements');
 await page.getByRole('button',{name:'Composition',exact:true}).click();
 const elements=page.locator('[data-design-element][role="button"]');
 await expect(elements).toHaveCount(2);
 for(const el of await elements.all()){
  await expect(el).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(el).toHaveCSS('background-image','none');
  await expect(el).toHaveCSS('outline-style','none');
 }
 await page.getByRole('button',{name:'Overview',exact:true}).click();
 await expect(elements.first()).not.toHaveCSS('background-image','none');
});

test('an unresponsive export worker times out and releases the editor',async({page})=>{
 const bytes=await session(page);
 await page.route('**/api/design-extract/improvements',route=>route.fulfill({json:{project:document([layer]),job:null}}));
 await page.route('**/api/design-extract/improvements/asset?*',route=>route.fulfill({contentType:'image/png',body:bytes}));
 await page.goto('/design-extract/improvements');await page.clock.install();
 await page.evaluate(()=>{window.exportWorkerState={started:0,terminated:0};window.Worker=class{constructor(){window.exportWorkerState.started++;}postMessage(){}terminate(){window.exportWorkerState.terminated++;}};});
 await page.getByRole('button',{name:'Quick export PSD',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>window.exportWorkerState.started)).toBe(1);
 await page.clock.fastForward(120000);
 await expect(page.getByText('Export timed out. Download individual layers or ZIP instead.',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>window.exportWorkerState.terminated)).toBe(1);
 await expect(page.getByRole('button',{name:'Quick export PSD',exact:true})).toBeEnabled();
});

test('leaving during export cancels downloads before a worker can start',async({page})=>{
 const bytes=await session(page);
 await page.addInitScript(()=>{const RealWorker=window.Worker;window.exportWorkerStarts=0;window.Worker=class extends RealWorker{constructor(...args){super(...args);window.exportWorkerStarts++;}};});
 await page.route('**/api/design-extract/improvements',route=>route.fulfill({json:{project:document([layer]),job:null}}));
 let release;const gate=new Promise(resolve=>release=resolve);let started;const assetStarted=new Promise(resolve=>started=resolve);
 await page.route('**/api/design-extract/improvements/asset?*',async route=>{started();await gate;await route.fulfill({contentType:'image/png',body:bytes}).catch(()=>{});});
 await page.goto('/design-extract/improvements');
 const initialWorkers=await page.evaluate(()=>window.exportWorkerStarts);
 await page.getByRole('button',{name:'Quick export PSD',exact:true}).click();await assetStarted;
 const stopped=page.waitForEvent('requestfailed',req=>req.url().includes('/improvements/asset?'));
 await page.getByRole('button',{name:'Go to Home',exact:true}).click();await stopped;release();
 await expect(page).toHaveURL('/');
 expect(await page.evaluate(()=>window.exportWorkerStarts)).toBe(initialWorkers);
});

test('canvas details stay fixed during zoom and pan', async ({ page }) => {
 await session(page);
 await page.route('**/api/design-extract/improvements', route => route.fulfill({json:{project:document([layer]),job:null}}));
 await page.goto('/design-extract/improvements');
 const details=page.locator('[data-canvas-details]');
 await expect(details).toContainText('Source artwork');
 await page.locator('[data-design-element][role="button"]').first().focus();
 await page.keyboard.press('Enter');
 await expect(details).toContainText(layer.name);
 const before=await details.boundingBox();
 for(let i=0;i<6;i++) await page.getByRole('button',{name:'Zoom out',exact:true}).click();
 for(let i=0;i<8;i++) await page.getByRole('button',{name:'Zoom in',exact:true}).click();
 const canvas=page.getByRole('region',{name:'Design canvas'});
 const bounds=await canvas.boundingBox();
 await page.keyboard.down('Space'); await page.mouse.move(bounds.x+100,bounds.y+150); await page.mouse.down(); await page.mouse.move(bounds.x+160,bounds.y+200); await page.mouse.up(); await page.keyboard.up('Space');
 expect(await details.boundingBox()).toEqual(before);
 await expect(page.locator('[data-design-board] figcaption, [data-design-board] [class*="elementLabel"]')).toHaveCount(0);
 await page.screenshot({path:'output/design-extract-fixed-details.png'});
});

test('free processing shows the owned Claw balance and standard costs without beta labels',async({page})=>{
  await session(page);
  const billing={mode:'beta',priceVersion:'design-extract-v1',prices:{extract:2,split:2,segment:1},balance:4};
  await page.route('**/api/design-extract/improvements**',route=>route.fulfill({json:{project:document([]),job:null,billing}}));
  await page.goto('/design-extract/improvements');
  await expect(page.locator('.studio-credit-pill')).toContainText('4');
  await expect(page.getByRole('button',{name:'Extract elements',exact:true})).toContainText('2 Claws');
  await expect(page.locator('.studio-topbar')).not.toContainText('AI operation costs');
  await expect(page.getByLabel('View Claw costs',{exact:true})).toHaveCount(0);
  await expect(page.getByText(/beta/i)).toHaveCount(0);
});

test("paid mode shows prices before AI actions and updates the confirmed balance", async ({ page }) => {
  await session(page);
  let project = document([]), job = null, submitted = null;
  const billing = { mode: "paid", priceVersion: "design-extract-v1", prices: { extract: 2, split: 2, segment: 1 }, balance: 5 };
  await page.route("**/api/design-extract/improvements**", route => {
    if (route.request().url().endsWith("/sync")) {
      project = { ...project, revision: 1, manifest: { ...project.manifest, layers: [structuredClone(layer)] } };
      job = { ...job, status: "accepted" };
      return route.fulfill({ json: { project, job, billing: { ...billing, balance: 3 } } });
    }
    if (route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      job = { id: "paid-job", status: "queued", kind: "extract", charge_amount: 2, billing_state: "held", creditsRemaining: 3 };
      return route.fulfill({ json: { job } });
    }
    return route.fulfill({ json: { project, job, billing } });
  });
  await page.goto("/design-extract/improvements");
  await expect(page.getByRole("button", { name: "Extract elements · 2 Claws", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Extract elements · 2 Claws", exact: true })).toContainText('2 Claws');
  await expect(page.getByRole("button", { name: "Extract elements · 2 Claws", exact: true })).toHaveCSS("background-color", "rgb(255, 215, 0)");
  await page.getByRole('toolbar',{name:'Design editing tools'}).screenshot({path:'test-results/design-extract-generation-badge.png'});
  await page.getByRole("button", { name: "Manual cutout", exact: true }).click();
  await expect(page.getByRole("button", { name: "Extract selection · 1 Claw", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel selection", exact: true }).click();
  await page.getByRole("button", { name: "Extract elements · 2 Claws", exact: true }).click();
  await expect.poll(() => submitted?.acknowledgedClaws).toBe(2);
  expect(submitted.kind).toBe("extract");
  expect(submitted.layerId).toBeNull();
  expect(submitted.points).toBeUndefined();
  await expect(page.getByRole("region", { name: "Selection preview", exact: true })).toHaveCount(0);
  expect(submitted.priceVersion).toBe("design-extract-v1");
  await expect(page.locator(".studio-credit-pill")).toContainText("3");
  await expect(page.getByRole("button", { name: "Quick export PSD", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Select Artwork", exact: true }).click();
  await page.getByRole("button", { name: "Refine layer", exact: true }).click();
  await expect(page.getByRole("button", { name: "Split further · AI · 2 Claws", exact: true })).toBeVisible();
});

async function tryMovingLockedCanvas(page) {
  const board = page.locator("[data-design-board]");
  const viewport = page.getByRole("region", { name: "Design canvas" });
  await expect(viewport).toHaveAttribute("data-tracing", "true");
  const camera = () => board.evaluate(el => el.style.transform);
  const original = await camera();
  for (const name of ["Zoom out", "Zoom in", "Fit", "Composition", "100% detail"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeDisabled();
  }
  const rect = await viewport.boundingBox();
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 400);
  await page.mouse.click(x, y);
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(x + 100, y - 50, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  await page.keyboard.press("Shift+f");
  await page.keyboard.press("Escape");
  await expect(viewport).toHaveAttribute("data-tracing", "true");
  await expect(viewport).toHaveAttribute("data-panning", "false");
  expect(await camera()).toBe(original);
}

test("trace follows the visible artwork through submission, resizing and zoom attempts", async ({ page }) => {
  await session(page);
  const project = document([]);
  Object.assign(project.manifest, { width: 960, height: 640 });
  project.source_url = "https://preview.r2.cloudflarestorage.com/source.png";
  // Deliberately off-centre so a generic box or tracing the full canvas fails.
  const body = await sharp(Buffer.from('<svg width="960" height="640" xmlns="http://www.w3.org/2000/svg"><circle cx="310" cy="260" r="200"/></svg>')).png().toBuffer();
  await page.route(project.source_url, route => route.fulfill({
    headers: { "Access-Control-Allow-Origin": "*" }, contentType: "image/png", body,
  }));
  let dispatch;
  const waiting = new Promise(resolve => { dispatch = resolve; });
  await page.route("**/api/design-extract/improvements", async route => {
    if (route.request().method() === "POST") {
      await waiting;
      return route.fulfill({ json: { job: { id: "trace", kind: "extract", status: "processing", retryAfterMs: 30000 } } });
    }
    return route.fulfill({ json: { project, job: null } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const guide = page.getByLabel("Getting started with Design Extract");
  await expect(guide).toBeVisible();
  await page.getByRole("button", { name: "Extract elements", exact: true }).click();
  const trace = page.locator('[data-trace="source"]');
  try {
    await expect(guide).toHaveCount(0);
    await expect(trace.locator("[data-line][d]")).toHaveCount(2);
  } finally { dispatch(); }
  await expect(page.getByRole("progressbar", { name: "Separating design elements" })).toBeVisible();
  const board = page.locator("[data-design-board]");
  const beforeResize = await board.evaluate(el => el.style.transform);
  await page.setViewportSize({ width: 1366, height: 768 });
  // Allow the viewport ResizeObserver to fit the new screen before measuring user input.
  await expect.poll(() => board.evaluate(el => el.style.transform)).not.toBe(beforeResize);
  await tryMovingLockedCanvas(page);
  const bounds = await trace.evaluate(async svg => {
    let error = 0, spill = 0, tipError = 0, finished = false, repeated = false, vanished = false;
    const until = performance.now() + 3700;
    while (performance.now() < until) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const frame = svg.previousElementSibling.getBoundingClientRect();
      const path = svg.querySelector("[data-line]");
      const pen = svg.querySelector("[data-pen]");
      if (Number(getComputedStyle(pen).opacity) < .99) vanished = true;
      if (!path.hasAttribute("d")) continue;
      const line = path.getBoundingClientRect();
      error = Math.max(error,
        Math.abs((line.left - frame.left) / frame.width - 110 / 960),
        Math.abs((line.top - frame.top) / frame.height - 60 / 640),
        Math.abs(line.width / frame.width - 400 / 960),
        Math.abs(line.height / frame.height - 400 / 640));
      for (const item of svg.querySelectorAll("[data-line][d], [data-pen][transform]")) {
        const rect = item.getBoundingClientRect();
        spill = Math.max(spill, frame.left - rect.left, frame.top - rect.top, rect.right - frame.right, rect.bottom - frame.bottom);
      }
      const dash = parseFloat(path.getAttribute("stroke-dasharray"));
      if (finished && dash < .5) repeated = true;
      if (dash === .5) finished = true;
      const offsets = new Set();
      for (const stroke of svg.querySelectorAll("[data-line][d]")) {
        const cursor = stroke.closest("[data-track]").querySelector("[data-pen]");
        if (Number(getComputedStyle(cursor).opacity) < .99) vanished = true;
        const offset = -Number(stroke.getAttribute("stroke-dashoffset"));
        offsets.add(offset);
        const tip = new DOMPoint(0, 0).matrixTransform(cursor.getScreenCTM());
        const fraction = offset + parseFloat(stroke.getAttribute("stroke-dasharray"));
        const end = stroke.getPointAtLength(stroke.getTotalLength() * fraction).matrixTransform(stroke.getScreenCTM());
        tipError = Math.max(tipError, Math.hypot(tip.x - end.x, tip.y - end.y));
      }
      if (!offsets.has(0) || !offsets.has(.5)) vanished = true;
    }
    return { error, spill, tipError, finished, repeated, vanished };
  });
  expect(bounds.error).toBeLessThan(.02);
  expect(bounds.spill).toBeLessThan(1);
  expect(bounds.tipError).toBeLessThan(1);
  expect(bounds.finished).toBe(true);
  expect(bounds.repeated).toBe(true);
  expect(bounds.vanished).toBe(false);
});

test("generating loops through every detected mark without losing the cursor", async ({ page }) => {
  test.setTimeout(45000);
  await session(page);
  const project = document([]);
  Object.assign(project.manifest, { width: 700, height: 200 });
  project.source_url = "https://preview.r2.cloudflarestorage.com/marks.png";
  const marks = Array.from({ length: 14 }, (_, i) =>
    `<rect x="${20 + (i % 7) * 100}" y="${20 + Math.floor(i / 7) * 100}" width="60" height="60"/>`).join("");
  const body = await sharp(Buffer.from(`<svg width="700" height="200" xmlns="http://www.w3.org/2000/svg">${marks}</svg>`)).png().toBuffer();
  await page.route(project.source_url, route => route.fulfill({
    headers: { "Access-Control-Allow-Origin": "*" }, contentType: "image/png", body,
  }));
  await page.route("**/api/design-extract/improvements**", route => route.fulfill({ json: {
    project, job: { id: "continuous", status: "processing", kind: "extract", retryAfterMs: 60000 },
  } }));
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const trace = page.locator('[data-trace="source"]');
  await expect(trace.locator("[data-line][d]")).toHaveCount(3);
  const shade = await trace.evaluate(svg => getComputedStyle(svg.parentElement, "::before").opacity);
  expect(Number(shade)).toBeCloseTo(.24);
  const progress = await trace.evaluate(async svg => {
    const tracks = Array.from(svg.querySelectorAll("[data-track]"), track => ({
      line: track.querySelector("[data-line]"), pen: track.querySelector("[data-pen]"),
      trail: track.querySelector("[data-completed]"), completed: [], prev: -1, lifted: false,
    }));
    let vanished = false, missingStroke = false, maxDrift = 0, maxStep = 0;
    const deadline = performance.now() + 15000;
    while (tracks.some(t => t.completed.length < 6) && performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      for (const track of tracks) {
        if (Number(getComputedStyle(track.pen).opacity) < .95) vanished = true;
        const dash = parseFloat(track.line.getAttribute("stroke-dasharray"));
        const length = track.line.getTotalLength();
        const matrix = track.line.getScreenCTM();
        const tip = new DOMPoint(0, 0).matrixTransform(track.pen.getScreenCTM());
        if (track.tip) maxStep = Math.max(maxStep, Math.hypot(tip.x - track.tip.x, tip.y - track.tip.y));
        track.tip = tip;
        if (track.pen.hasAttribute("data-lifted")) {
          track.lifted = true;
          if (dash !== 0 || !track.trail.getAttribute("d") || Number(getComputedStyle(track.trail).opacity) < .99) missingStroke = true;
        } else {
          if (!(dash * length * matrix.a >= 4) || Number(getComputedStyle(track.line).opacity) < .99) missingStroke = true;
          const end = track.line.getPointAtLength(length * dash).matrixTransform(matrix);
          maxDrift = Math.max(maxDrift, Math.hypot(end.x - tip.x, end.y - tip.y));
        }
        if (dash === 1 && track.prev !== 1) track.completed.push(track.line.getAttribute("d"));
        track.prev = dash;
      }
    }
    const paths = tracks.flatMap(t => [...new Set(t.completed)]);
    return { seen: new Set(paths).size, assigned: paths.length, maxStep, lifted: tracks.every(t => t.lifted),
      looped: tracks.every(t => t.completed.slice(1).includes(t.completed[0])), vanished, missingStroke, maxDrift };
  });
  expect(progress).toMatchObject({ seen: 14, assigned: 14, looped: true, lifted: true, vanished: false, missingStroke: false });
  expect(progress.maxStep).toBeLessThan(45);
  expect(progress.maxDrift).toBeLessThan(1);
});

test("live extraction draws each returned piece once, including late images", async ({ page }) => {
  const fixture = await session(page);
  const pieces = Array.from({ length: 5 }, (_, i) => ({
    ...layer, id: `piece-${i}`, name: `Piece ${i}`, url: `https://improvements.test/${i}.png`,
    layout: { ...layer.layout, x: 300 + 130 * i },
  }));
  // Separate marks, a light graphic on a white matte, and display-only
  // images exercise the real cutout, automatic and no-CORS paths.
  pieces[0].url = "https://preview.r2.cloudflarestorage.com/type.png";
  const marks = await sharp(Buffer.from('<svg width="40" height="60" xmlns="http://www.w3.org/2000/svg"><path d="M6 39h4v6H6z M18 39h4v6h-4z M30 39h4v6h-4z"/></svg>')).png().toBuffer();
  await page.route(pieces[0].url, route => route.fulfill({
    headers: { "Access-Control-Allow-Origin": "*" }, contentType: "image/png", body: marks,
  }));
  pieces[1].url = "https://preview.r2.cloudflarestorage.com/white.png";
  const white = await sharp(Buffer.from('<svg width="40" height="60" xmlns="http://www.w3.org/2000/svg"><rect width="40" height="60" fill="white"/><circle cx="23" cy="22" r="14" fill="#ffef99"/><circle cx="23" cy="22" r="6"/></svg>')).png().toBuffer();
  await page.route(pieces[1].url, route => route.fulfill({
    headers: { "Access-Control-Allow-Origin": "*" }, contentType: "image/png", body: white,
  }));
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route("https://improvements.test/4.png", async route => {
    await delayed;
    await route.fulfill({ contentType: "image/png", body: fixture });
  });
  let finished = false;
  await page.route("**/api/design-extract/improvements**", route => {
    if (route.request().url().endsWith("/sync")) finished = true;
    return route.fulfill({ json: {
      project: { ...document(finished ? pieces : []), revision: Number(finished) },
      job: { id: "live", kind: "extract", status: finished ? "accepted" : "processing" },
    } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const source = page.locator('[data-trace="source"]');
  await expect(source).toBeVisible();
  const traces = page.locator('[data-design-element] [data-trace="layer"]');
  const glow = page.locator("[data-trace-glow]");
  // Sample from generation onward so Playwright polling cannot miss the short pulse.
  const pulse = await glow.evaluate(async node => {
    const board = node.closest("[data-design-board]");
    let peak = 0, last = 1;
    const deadline = performance.now() + 8000;
    while (node.isConnected && !board.querySelector("[data-reveal]") && performance.now() < deadline) {
      if (node.hasAttribute("data-finishing")) {
        last = Number(getComputedStyle(node).opacity);
        peak = Math.max(peak, last);
      }
      await new Promise(requestAnimationFrame);
    }
    return { peak, last };
  });
  expect(pulse.peak).toBeGreaterThan(.9);
  expect(pulse.last).toBeLessThan(.05);
  await expect(traces).toHaveCount(pieces.length);
  await expect(glow).toHaveCount(0);
  await expect(traces.first()).toHaveCSS("pointer-events", "none");
  const playback = await traces.evaluateAll(async svgs => {
    const viewport = svgs[0].closest('[aria-label="Design canvas"]');
    const order = [], finished = new Set(), centers = [], strokes = [], errors = [], scans = new Set();
    const lit = new Set();
    const board = svgs[0].closest("[data-design-board]");
    const originalZoom = new DOMMatrix(board.style.transform).a;
    let peakZoom = 0;
    const deadline = performance.now() + 12000;
    while (svgs[0].isConnected && performance.now() < deadline && lit.size < 4) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const zoom = new DOMMatrix(getComputedStyle(board).transform).a;
      peakZoom = Math.max(peakZoom, zoom);
      let active = 0;
      for (const [i, svg] of svgs.entries()) {
        const tile = svg.parentElement;
        const image = svg.previousElementSibling;
        const phase = tile.dataset.reveal;
        const path = svg.querySelector("[data-line]");
        if (phase && phase !== "done") active++;
        if (phase === "trace" && Number(svg.querySelector("[data-scan]").style.opacity) > 0) scans.add(i);
        if (phase === "trace" && path.hasAttribute("d")) {
          const frame = image.getBoundingClientRect();
          const pen = svg.querySelector("[data-pen]").getBoundingClientRect();
          if (pen.left < frame.left - 1 || pen.right > frame.right + 1 || pen.top < frame.top - 1 || pen.bottom > frame.bottom + 1) errors.push("pen spill");
          if (parseFloat(path.getAttribute("stroke-dasharray")) === 1) finished.add(path.getAttribute("d"));
        }
        const opacity = Number(getComputedStyle(image).opacity);
        const glow = tile.querySelector("[data-layer-glow]");
        const light = Number(getComputedStyle(glow).opacity);
        if (light > 0 && (phase !== "paint" || !opacity)) errors.push("mistimed glow");
        if (light > .7 && !lit.has(i)) {
          lit.add(i);
          // Only inspect readable fixtures. The other images are display-only.
          if (i < 2) {
            const ctx = glow.getContext("2d");
            const alpha = (x, y) => ctx.getImageData(x * glow.width / 40, y * glow.height / 60, 1, 1).data[3];
            if (alpha(2, 2) || alpha(12, 42)) errors.push("glow outside artwork");
            if (i === 0 && !alpha(7, 41)) errors.push("missing transparent cutout glow");
            if (i === 1 && alpha(23, 9) <= alpha(23, 22)) errors.push("missing inner falloff");
          }
        }
        if (opacity > 0 && phase !== "done" && phase !== "paint") errors.push("early reveal");
        if (phase === "paint" && !order.includes(i)) {
          order.push(i);
          const completed = svg.querySelector("[data-completed]");
          const outline = completed.getAttribute("d") || "";
          if ([...finished].join("") !== outline) errors.push("unfinished stroke");
          finished.clear();
          strokes.push((outline.match(/M/g) || []).length);
          if (outline) {
            const rect = completed.getBoundingClientRect();
            const view = viewport.getBoundingClientRect(); // The Layers dock opens during the first zoom.
            centers.push(Math.abs(rect.left + rect.width / 2 - view.left - view.width / 2));
            if (i === 1 && completed.getBBox().width < 26) errors.push("missed light ink");
          }
        }
      }
      if (active > 1) errors.push("simultaneous layers");
    }
    return { order, lit: [...lit], strokes, scans: [...scans], centers, peakZoom, originalZoom, errors: [...new Set(errors)] };
  });
  release();
  expect(playback.errors).toEqual([]);
  expect(playback.order).toEqual([0, 1, 2, 3]);
  expect(playback.lit).toEqual([0, 1, 2, 3]);
  expect(playback.strokes).toEqual([3, 1, 0, 0]);
  expect(playback.scans).toEqual([2, 3]);
  expect(Math.max(...playback.centers)).toBeLessThan(6);
  expect(playback.peakZoom).toBeGreaterThan(playback.originalZoom);
  const images = page.locator("[data-design-element] > img");
  await expect(traces).toHaveCount(0, { timeout: 8000 });
  await expect(images.last()).toHaveCSS("opacity", "1");
  await expect(page.locator("[data-design-board]")).not.toHaveAttribute("style", /--trace-camera/);
  await page.reload();
  await expect(images).toHaveCount(pieces.length);
  await expect(traces).toHaveCount(0);
  await expect(images.last()).toHaveCSS("opacity", "1");
});

test("automatic save keeps previews hidden and locks navigation until the last reveal", async ({ page }) => {
  await session(page);
  const pieces = [layer, { ...layer, id: "second", name: "Graphic 2", layout: { ...layer.layout, x: 520 } }];
  let saved = false;
  await page.route("**/api/design-extract/improvements**", route => {
    if (route.request().url().endsWith("/sync")) saved = true;
    return route.fulfill({ json: {
      nanoExtraction: true,
      project: { ...document(saved ? pieces : []), revision: Number(saved) },
      job: { id: "auto", kind: "extract", status: saved ? "accepted" : "ready",
        autoAccept: !saved, automaticSeparation: true, result: { layers: pieces } },
    } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const board = page.locator("[data-design-board]");
  const images = board.locator("[data-design-element] > img");
  await expect(images).toHaveCount(2);
  await expect(images.first()).toBeHidden();
  await expect(board).toHaveAttribute("style", /--trace-camera/, { timeout: 8000 });
  const tiles = board.locator("[data-design-element]");
  await expect(tiles.first()).toHaveAttribute("data-reveal", "trace");
  await tryMovingLockedCanvas(page);
  await expect(tiles.last()).toHaveAttribute("data-reveal", "trace");
  await tryMovingLockedCanvas(page);
  await expect(board).not.toHaveAttribute("style", /--trace-camera/, { timeout: 8000 });
  await expect(board.locator("[data-trace], [data-reveal]")).toHaveCount(0);
  await expect(images.last()).toBeVisible();
  await expect(images.last()).toHaveCSS("opacity", "1");
  const original = await board.evaluate(el => el.style.transform);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(() => board.evaluate(el => el.style.transform)).not.toBe(original);
  await page.getByRole("button", { name: "Select Graphic 2", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Layer properties", exact: true })).toBeVisible();
});

test("slow opening stays in editor; animated default, reduced motion, and automatic reconnect", async ({ page }) => {
  test.setTimeout(65000);
  await page.clock.install();
  await session(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const project = document([]);
  project.source_url = "https://preview.r2.cloudflarestorage.com/queued.png";
  const body = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"><path d="M6 48L20 8L34 48Z"/></svg>')).png().toBuffer();
  await page.route(project.source_url, route => route.fulfill({
    contentType: "image/png", headers: { "Access-Control-Allow-Origin": "*" }, body,
  }));
  let syncs = 0, submissions = 0;
  await page.route("**/api/design-extract/improvements**", async route => {
    if (route.request().url().endsWith("/sync")) {
      syncs++;
      if (syncs <= 3) return route.fulfill({ status: 503, body: "Temporary outage" });
      return route.fulfill({ json: { project, job: { id: "recorded", status: "ready", kind: "split", result: { layers: [layer] } } } });
    }
    if (route.request().method() === "POST") submissions++;
    if (!syncs) await new Promise(resolve => setTimeout(resolve, 1200));
    return route.fulfill({ json: { project, job: { id: "recorded", status: "queued", request_id: "existing" } } });
  });
  await page.goto("/design-extract/improvements", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("region", { name: "Design canvas", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Opening/ })).toHaveCount(0);
  await expect(page.getByText(/Sign in with an authorized/)).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Loading layers" })).toBeVisible();
  const progress = page.getByLabel("Design extraction progress", { exact: true });
  await expect(progress).toBeVisible();
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  const pens = page.locator('[data-trace="source"] [data-pen][transform]');
  await expect(pens).toHaveCount(2);
  const glow = page.locator('[class*="traceGlow"]');
  await expect(glow).toBeVisible();
  const lighting = await glow.evaluate(node => {
    const beat = getComputedStyle(node);
    const colours = getComputedStyle(node, "::before");
    const rim = getComputedStyle(node, "::after");
    const wipe = getComputedStyle(node.parentElement.querySelector('[class*="artworkSweep"]'));
    return {
      beat: beat.animationName, duration: beat.animationDuration,
      synced: rim.animationName === wipe.animationName && rim.animationDuration === wipe.animationDuration &&
        rim.animationTimingFunction === wipe.animationTimingFunction && rim.animationDirection === wipe.animationDirection,
      stationary: colours.animationName === "none" && colours.transform === "none",
      wipe: wipe.animationName, direction: wipe.animationDirection, pass: wipe.animationDuration,
      inside: node.clientWidth === node.parentElement.clientWidth && node.clientHeight === node.parentElement.clientHeight,
    };
  });
  expect(lighting).toEqual({ beat: expect.stringContaining("traceHeartbeat"), duration: "4.8s", synced: true,
    stationary: true, wipe: expect.stringContaining("traceWipe"),
    direction: "normal", pass: "4.4s", inside: true });
  const waves = glow.locator("[data-edge]");
  await expect(waves).toHaveCount(4);
  await waves.first().evaluate(async edge => {
    const image = new Image();
    image.src = getComputedStyle(edge, "::before").backgroundImage.match(/url\("(.+)"\)/)[1];
    await image.decode();
  });
  const positions = () => waves.first().evaluate(edge => ["::before", "::after"].map(pseudo =>
    new DOMMatrix(getComputedStyle(edge, pseudo).transform).e));
  const initial = await positions();
  await expect.poll(async () => {
    const [front, back] = (await positions()).map((x, i) => x - initial[i]);
    return front > back && back > 1;
  }).toBe(true);
  await expect(page.locator('[data-trace="source"] > rect')).toHaveCount(0);
  const sweep = await progress.locator('[class*="artworkSweep"]').evaluate(node => {
    const pass = node.getAnimations().find(animation => animation.animationName?.includes("traceWipe"));
    const duration = pass.effect.getTiming().duration;
    const start = pass.currentTime;
    const samples = [0, .25, .5, .75, .95, 1].map(fraction => {
      pass.currentTime = fraction * duration;
      const style = getComputedStyle(node);
      const matrix = new DOMMatrix(style.transform);
      return { y: matrix.f / node.offsetHeight + .5, tilt: matrix.b, opacity: Number(style.opacity) };
    });
    pass.currentTime = start;
    return samples;
  });
  expect(sweep.every(sample => sample.tilt === 0)).toBe(true);
  expect(sweep[0].y).toBeLessThan(0);
  expect(sweep[4].y).toBeGreaterThan(1);
  expect(sweep.slice(1, 5).every((sample, i) => sample.y > sweep[i].y)).toBe(true);
  expect(sweep[2].opacity).toBe(1);
  expect([sweep[0].opacity, sweep[4].opacity, sweep[5].opacity]).toEqual([0, 0, 0]);
  expect(sweep[5].y).toBeCloseTo(sweep[0].y);
  await expect(pens.first().locator("path")).toHaveCSS("fill", "rgb(255, 215, 0)");
  const transforms = () => progress.locator('[class*="artworkSweep"]').evaluate(element => getComputedStyle(element).transform);
  const first = await transforms();
  const bar = await progress.getByRole("progressbar").locator("span").evaluate(element => getComputedStyle(element).transform);
  const position = await pens.first().getAttribute("transform");
  const text = progress.getByRole("status");
  await expect(text).toHaveText("Waiting for AI");
  const textPosition = await text.evaluate(element => getComputedStyle(element).backgroundPosition);
  await page.waitForTimeout(250);
  expect(await transforms()).not.toBe(first);
  expect(await progress.getByRole("progressbar").locator("span").evaluate(element => getComputedStyle(element).transform)).not.toBe(bar);
  await expect.poll(() => pens.first().getAttribute("transform")).not.toBe(position);
  expect(await text.evaluate(element => getComputedStyle(element).backgroundPosition)).not.toBe(textPosition);
  await page.getByLabel("Keyboard shortcuts", { exact: true }).click();
  await page.getByLabel("Reduced Motion", { exact: true }).check();
  await expect(pens).toHaveCount(0);
  await expect(glow).toHaveCount(0);
  await expect(progress.locator('[class*="artworkSweep"]')).toHaveCSS("animation-name", "none");
  await expect(text).toHaveCSS("animation-name", "none");
  await page.getByLabel("Reduced Motion", { exact: true }).uncheck();
  await expect(pens).toHaveCount(2);
  await expect(progress.locator('[class*="artworkSweep"]')).not.toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await page.clock.fastForward(4000);
  await expect(text).toHaveText("Reconnecting…");
  await expect(glow).toHaveCount(0);
  await expect(progress).toHaveAttribute("data-paused", "true");
  await expect(pens).toHaveCount(0);
  await expect(text).toHaveCSS("animation-name", "none");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  for (const [index, delay] of [8000, 16000, 30000].entries()) {
    await page.clock.fastForward(delay);
    await expect.poll(() => syncs).toBe(index + 2);
    await page.waitForTimeout(250);
  }
  await expect(progress).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Accept layers", exact: true })).toBeVisible();
  expect(submissions).toBe(0); expect(errors).toEqual([]);
});

test("base and enhanced previews preserve placement and acceptance keeps the chosen version", async ({ page }) => {
  await session(page);
  let project = document([]), accepted = null;
  const base = { url: "https://improvements.test/base.png", width: 40, height: 60 };
  const enlarged = { ...base, url: "https://improvements.test/enhanced.png", width: 80, height: 120 };
  const candidate = { ...layer, ...enlarged, baseVariant: base, enhancedVariant: enlarged, acceptedVersion: "enhanced", composition: { x: 10, y: 20, scale: .5 } };
  let job = { id: "completed", kind: "split", status: "ready", result: { layers: [candidate] } };
  await page.route("**/api/design-extract/improvements", route => {
    if (route.request().method() === "POST") {
      accepted = route.request().postDataJSON();
      project = { ...project, revision: 1, manifest: { ...project.manifest, layers: [selectVariant(candidate, accepted.versions.element)] } };
      job = { ...job, status: "accepted" };
    }
    return route.fulfill({ json: { project, job } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Close Design Extract guide" }).click();
  await expect(page.getByRole("button", { name: "Accept layers", exact: true })).toBeVisible();
  await page.getByLabel("Version for Artwork", { exact: true }).selectOption("base");
  const element = page.getByRole("button", { name: "Inspect generated Artwork", exact: true });
  await expect(element.locator("img")).toHaveAttribute("src", base.url);
  await page.getByRole("button", { name: "Accept layers", exact: true }).click();
  expect(accepted.versions).toEqual({ element: "base" });
  expect(project.manifest.layers[0]).toMatchObject({ url: base.url, width: 40, height: 60, composition: { x: 10, y: 20, scale: 1 } });
  await page.reload();
  await expect(page.getByRole("button", { name: "Select Artwork", exact: true }).locator("img")).toHaveAttribute("src", base.url);
});

for (const status of [503, 401, 404]) test(`opening ${status} keeps the editor and allows an inline retry`, async ({ page }) => {
  await session(page);
  let fail = true;
  await page.route("**/api/design-extract/improvements", route => fail ? route.fulfill({ status, json: { error: status === 401 ? "Sign in required" : status === 404 ? "Project not found or expired" : "Connection unavailable" } }) : route.fulfill({ json: { project: document([]), job: null } }));
  await page.goto("/design-extract/improvements");
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Design canvas", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Extract elements", exact: true })).toBeDisabled();
  await expect(page.getByRole("heading", { name: /Opening/ })).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("button", { name: "Extract elements", exact: true })).toBeEnabled();
});

test("clean edges previews native pixels and submits optional cleanup without provider calls", async ({ page }) => {
  await session(page);
  const pixels = Buffer.alloc(40 * 60 * 4);
  pixels.set([255, 255, 255, 255], 0);
  for (let y = 20; y < 40; y++) for (let x = 10; x < 30; x++) pixels.set([35, 85, 140, 255], (y * 40 + x) * 4);
  const fixture = await sharp(pixels, { raw: { width: 40, height: 60, channels: 4 } }).png().toBuffer();
  let maskBody = null;
  await page.route("**/api/upload-url", route => route.fulfill({ json: { uploadUrl: "https://improvements.test/upload", publicUrl: "https://improvements.test/mask.png" } }));
  await page.route("https://improvements.test/upload", route => route.fulfill({ status: 200 }));
  await page.route("**/api/design-extract/improvements**", route => {
    if (route.request().url().includes("/asset")) return route.fulfill({ body: fixture, contentType: "image/png" });
    if (route.request().method() === "PATCH") maskBody = route.request().postDataJSON();
    return route.fulfill({ json: { project: document([structuredClone(layer)]), job: null } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Select Artwork", exact: true }).click();
  await page.getByRole("button", { name: "Refine layer", exact: true }).click();
  await page.getByRole("button", { name: "Refine mask", exact: true }).click();
  const canvas = page.getByLabel("Mask brush canvas", { exact: true });
  await expect(page.getByRole("button", { name: "Apply mask", exact: true })).toBeEnabled();
  const alpha = () => canvas.evaluate(el => el.getContext("2d").getImageData(0, 0, 1, 1).data[3]);
  expect(await alpha()).toBe(255);
  await page.getByText("Clean edges", { exact: true }).click();
  await page.getByLabel("Remove specks", { exact: true }).selectOption("4");
  await expect.poll(alpha).toBe(0);
  await page.getByRole("button", { name: "Before", exact: true }).click();
  await expect.poll(alpha).toBe(255);
  await page.getByRole("button", { name: "After", exact: true }).click();
  await expect.poll(alpha).toBe(0);
  await page.getByRole("slider", { name: "Defringe", exact: true }).fill("1");
  await page.getByLabel("Remove specks", { exact: true }).selectOption("0");
  await page.getByRole("button", { name: "Before", exact: true }).click();
  await expect.poll(alpha).toBe(255);
  await page.getByLabel("Remove specks", { exact: true }).selectOption("4");
  await expect.poll(alpha).toBe(0);
  await expect(page.getByRole("button", { name: "Apply mask", exact: true })).toBeEnabled();
  await expect(page.getByText("Updating preview…", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: "test-results/design-extract-clean-edges.png" });
  await page.getByRole("button", { name: "Apply mask", exact: true }).click();
  await expect.poll(() => maskBody?.edgeCleanup).toEqual({ defringe: 1, specks: 4 });
  await page.getByRole("button", { name: "Refine layer", exact: true }).click();
  await page.getByRole("button", { name: "Refine mask", exact: true }).click();
  await expect(page.getByRole("button", { name: "Discard changes", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(canvas).toHaveCount(0);
});

test("selection preview, native brush undo/redo, compare, and revision-checked mask submission", async ({ page }) => {
  const fixture = await session(page);
  let project = document([structuredClone(layer)]), operation = null, maskBody = null, upload = null;
  await page.route("**/api/upload-url", route => route.fulfill({ json: { uploadUrl: "https://improvements.test/upload", publicUrl: "https://improvements.test/mask.png" } }));
  await page.route("https://improvements.test/upload", route => { upload = route.request().postDataBuffer(); return route.fulfill({ status: 200 }); });
  await page.route("**/api/design-extract/improvements**", route => {
    const request = route.request();
    if (request.url().includes("/asset")) return route.fulfill({ body: fixture, contentType: "image/png" });
    if (request.method() === "PATCH") {
      maskBody = request.postDataJSON(); project = { ...project, revision: 1 };
      return route.fulfill({ json: { project } });
    }
    if (request.method() === "POST") { operation = request.postDataJSON(); return route.fulfill({ status: 422, json: { error: "Selection test complete" } }); }
    return route.fulfill({ json: { project, job: null } });
  });
  await page.goto("/design-extract/improvements");
  await page.getByRole("button", { name: "Select Artwork", exact: true }).click();
  await page.getByRole("button", { name: "Refine layer", exact: true }).click();
  await page.getByRole("button", { name: "Extract selected element", exact: true }).click();
  const element = page.getByRole("button", { name: "Select Artwork", exact: true });
  await element.click({ position: { x: 15, y: 20 } });
  expect(operation).toBeNull();
  await page.getByRole("button", { name: "Exclude", exact: true }).click();
  await element.click({ position: { x: 25, y: 30 } });
  await expect(page.locator('[class*="selectionPoint"]')).toHaveCount(2);
  await page.getByRole("button", { name: "Extract selection", exact: true }).click();
  await expect.poll(() => operation?.points?.length).toBe(2);
  expect(operation.points.map(point => point.label)).toEqual([1, 0]);
  await page.getByRole("button", { name: "Cancel selection", exact: true }).click();
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  await page.getByRole("button", { name: "Refine layer", exact: true }).click();
  await page.getByRole("button", { name: "Refine mask", exact: true }).click();
  const canvas = page.getByLabel("Mask brush canvas", { exact: true });
  await expect(page.getByRole("button", { name: "Apply mask", exact: true })).toBeEnabled();
  const alpha = () => canvas.evaluate(element => element.getContext("2d").getImageData(20, 30, 1, 1).data[3]);
  expect(await alpha()).toBeGreaterThan(0);
  await canvas.click(); expect(await alpha()).toBe(0);
  await page.getByRole("button", { name: "Undo mask", exact: true }).click(); expect(await alpha()).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Redo mask", exact: true }).click(); expect(await alpha()).toBe(0);
  await page.getByRole("button", { name: "Restore", exact: true }).click(); await canvas.click(); expect(await alpha()).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Apply mask", exact: true }).click();
  await expect(canvas).toHaveCount(0);
  expect(maskBody).toMatchObject({ action: "mask", layerId: "element", revision: 0, softness: 0 });
  expect(await sharp(upload).metadata()).toMatchObject({ width: 40, height: 60, format: "png" });
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByLabel("Source result comparison", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "100% detail", exact: true }).click();
  await expect.poll(() => page.locator("[data-design-board]").evaluate(element => new DOMMatrix(getComputedStyle(element).transform).a)).toBeCloseTo(1, 3);
  await page.screenshot({ path: "output/design-extract-comparison.png" });
});
