import { expect, test } from "@playwright/test";

test("team gallery fits desktop and mobile and keeps cards steady on hover", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/team");

  const cards = page.locator(".team-card");
  await expect(cards).toHaveCount(5);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The people behind DesaynClaw.");
  await expect(cards.filter({ hasText: "Mary S." })).toHaveCount(1);

  const desktopRows = await cards.evaluateAll(elements => elements.map(element => element.offsetTop));
  expect(new Set(desktopRows).size).toBe(1);

  const firstCard = cards.first();
  const restingBox = await firstCard.boundingBox();
  await firstCard.hover();
  await expect(firstCard).toHaveCSS("background-color", "rgb(26, 28, 30)");
  await expect(firstCard.locator(".team-portrait img")).toHaveCSS("filter", "grayscale(1) brightness(0.84)");
  expect(await firstCard.boundingBox()).toEqual(restingBox);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileRows = await cards.evaluateAll(elements => elements.map(element => element.offsetTop));
  expect(mobileRows[0]).toBe(mobileRows[1]);
  expect(mobileRows[2]).toBeGreaterThan(mobileRows[1]);
  const lastCard = await cards.last().boundingBox();
  expect(lastCard.x + lastCard.width / 2).toBeCloseTo(195, 0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
