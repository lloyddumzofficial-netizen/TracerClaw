import { expect, test } from "@playwright/test";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());
const source = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><path fill="#404a52" d="M0 0h600v800H0z"/><path fill="#ddd" d="M0 500L600 200v160L0 660z"/></svg>';

test("garment progress waits for actual stage results and shows elapsed time", async ({ page }) => {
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
  await page.goto("/workspace/progress-test");
  await expect(page.getByRole("button", { name: "Refine design", exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue to crop', exact: true }).click();
  await page.getByRole("button", { name: "Close crop modal" }).click();
  await page.getByRole("dialog", { name: "Export as PSD" }).getByRole("button", { name: "Got it" }).click();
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
  expect((await request).postDataJSON()).toMatchObject({ step: 1, resolution: "4K" });
  const steps = page.getByRole("list", { name: "Trace progress" });
  const active = steps.locator('[aria-current="step"]');
  const bar = page.getByRole("progressbar");
  await expect(active).toHaveText("Flat Extract");
  await expect(bar).not.toHaveAttribute("aria-valuenow");
  await page.clock.fastForward(15000);
  await expect(page.getByText("0:15 elapsed")).toBeVisible();
  await page.clock.fastForward(300000);
  await expect(active).toHaveText("Flat Extract");
  releases[0]();
  await expect(active).toHaveText("HD Upscale");
  await expect(steps.locator('[data-done="true"]')).toHaveCount(1);
  releases[1]();
  await expect(active).toHaveText("Vector SVG");
  await expect(steps.locator('[data-done="true"]')).toHaveCount(2);
  const vectorTab = page.getByRole("button", { name: "3. VECTOR SVG", exact: true });
  await expect(steps).toContainText("Native size");
  const hdTab = page.getByRole("button", { name: "2. NATIVE SIZE", exact: true });
  await expect(vectorTab).toHaveAttribute("aria-pressed", "true");
  await expect(bar).not.toHaveAttribute("aria-valuenow");
  await page.clock.fastForward(300000);
  await expect(active).toHaveText("Vector SVG");
  releases[2]();
  await expect(bar).toHaveCount(0);
  await expect(hdTab).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("img", { name: "Output", exact: true })).toHaveAttribute("src", /step-1\.svg$/);
  await expect(page.getByRole("button", { name: "Close comparison", exact: true })).toHaveCount(0);
  await vectorTab.click();
  await expect(vectorTab).toHaveAttribute("aria-pressed", "true");
  await hdTab.click();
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
