import { expect, test } from "@playwright/test";

// Playwright snapshots retain detached DOM trees, distorting the memory check.
test.use({ trace: "off" });

// Reproducible vector workload. 25 × 50 flowers, eight individually painted
// paths each. The most common color has 1,161 uses, as in the reported design.
function floralSvg() {
  const colors = Array.from({ length: 79 }, (_, i) =>
    i === 0 ? "#114461" : "hsl(" + [195, 188, 12, 34, 47, 230][i % 6] + ",78%," + (20 + Math.floor(i / 6) * 4) + "%)");
  const paths = [];
  let others = 0;
  for (let i = 0; i < 1250; i++) {
    const x = i % 25, y = Math.floor(i / 25);
    paths.push('<g transform="translate(' + (20 + x * 40) + ' ' + (20 + y * 40) + ')">');
    for (let p = 0; p < 8; p++) {
      const color = p === 0 && i < 1161 ? colors[0] : colors[1 + others++ % 78];
      paths.push('<path fill="' + color + '" transform="rotate(' + p * 45 + ')" d="M0 0Q-11 -12 0 -20Q11 -12 0 0Z"/>');
    }
    paths.push('</g>');
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 2000">' + paths.join("") + '</svg>';
}

test("Palette Studio preview timing on 10,000 paths", async ({ page }) => {
  test.skip(!process.env.PALETTE_BENCH, "Opt in on the same machine before and after a production build.");
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => {
    localStorage.setItem("cookie_consent", "declined");

  });
  const body = floralSvg();
  await page.route("**/rest/v1/projects*", route => route.fulfill({ json: {
    id: "palette-bench", name: "Palette", trace_type: "mockup",
    original_image_url: "https://assets.test/crop.svg", upscaled_image_url: "https://assets.test/hd.svg",
    svg_url: "https://assets.test/art.svg",
  } }));
  await page.route("**/api/**", route => route.fulfill({ json: {} }));
  await page.route("**/api/proxy?*", route => route.fulfill({ contentType: "image/svg+xml", body }));
  await page.goto("/workspace/palette-bench");
  await page.getByRole("dialog", { name: "Extend sides" }).getByRole("button", { name: "Got it" }).click();
  const open = page.getByRole("button", { name: "Palette", exact: true });
  const studio = page.getByRole("dialog", { name: "Palette Studio" });
  // Returning a path handle would pin the entire retired SVG in DevTools.
  const ready = () => page.waitForFunction(() => Boolean(document.querySelector("[data-checker]")?.shadowRoot?.querySelector("path")));
  const client = await page.context().newCDPSession(page);
  const heap = async () => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await client.send("HeapProfiler.collectGarbage");
    return { KiB: Math.round((await client.send("Runtime.getHeapUsage")).usedSize / 1024),
      nodes: (await client.send("Memory.getDOMCounters")).nodes };
  };
  await open.waitFor();
  const start = Date.now();
  await open.click();
  await ready();
  const openingMs = Date.now() - start;
  expect(await studio.getByRole("group", { name: "Artwork colors" }).getByRole("button").count()).toBe(79);
  const heapKiB = [await heap()];
  const stats = await studio.evaluate(async dialog => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const first = dialog.querySelector("[data-checker]").shadowRoot.querySelector("path");
    const colors = ["#C1121F", "#0B4F9C"];
    const durations = [];
    for (let i = 0; i < 105; i++) {
      const color = colors[i % 2];
      const button = dialog.querySelector('[aria-label="Use ' + color + '"]');
      await frame();
      const start = performance.now();
      button.click();
      // First subsequent frame after the observed SVG update, a proxy for paint.
      do { await frame(); } while (first.getAttribute("fill") !== color.toLowerCase() && performance.now() - start < 1000);
      if (first.getAttribute("fill") !== color.toLowerCase()) throw Error("Preview did not update");
      if (i >= 5) durations.push(performance.now() - start);
    }
    durations.sort((a, b) => a - b);
    return { p50: durations[49], p95: durations[94], within100ms: durations.filter(n => n <= 100).length };
  });
  await studio.getByRole("button", { name: "Reset", exact: true }).click();
  await studio.getByRole("button", { name: "Variations", exact: true }).click();
  await studio.getByRole("button", { name: "Entire artwork" }).click();
  const maxWholeArtworkMs = await studio.evaluate(async dialog => {
    const first = dialog.querySelector("[data-checker]").shadowRoot.querySelector("path");
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const buttons = [...dialog.querySelectorAll("button")];
    const durations = [];
    for (let i = 0; i < 10; i++) {
      const [name, color] = i % 2 ? ["Emerald", "#08735c"] : ["Sunset", "#eb6330"];
      const button = buttons.find(el => el.textContent.trim() === name);
      await frame();
      const start = performance.now();
      button.click();
      do { await frame(); } while (first.getAttribute("fill") !== color && performance.now() - start < 1200);
      if (first.getAttribute("fill") !== color) throw Error("Preset did not update");
      durations.push(performance.now() - start);
    }
    return Math.max(...durations);
  });
  await studio.getByRole("button", { name: "Cancel", exact: true }).click();
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => {
      window.retiredSvg = new WeakRef(document.querySelector("[data-checker]").shadowRoot.querySelector("svg"));
    });
    await studio.getByRole("button", { name: "Close Palette Studio" }).click();
    await open.click();
    await ready();
    heapKiB.push(await heap());
    expect(await page.evaluate(() => !window.retiredSvg.deref())).toBe(true);
  }
  console.log({ openingMs, heapKiB, maxWholeArtworkMs, ...stats });
  expect(stats.p95).toBeLessThanOrEqual(100);
});
