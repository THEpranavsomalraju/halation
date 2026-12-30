import { expect, test, type Locator, type Page } from "@playwright/test";

// A tablet is as wide as a small laptop and is pressed with a finger, so its controls stay 44 pixels tall. They
// were once made smaller by the width of the screen alone. This runs on a copy of the site with no keys: the log
// is the demo's made-up one, and the list is kept in this browser.

/** The smallest a control may be on a touch screen, in pixels. */
const TOUCH_SIZE = 44;

test.use({ viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });

test.beforeEach(async ({ page }) => {
  await page.goto("/profile/log");
  test.skip(new URL(page.url()).pathname !== "/profile/log", "The log needs a signed-in page.");
  // Without this the page would be measured as a laptop draws it.
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
});

/** Fails when one of the controls is under 44 pixels tall. With `wide` it must be as wide too, for an icon or a short year. */
async function expectRoomToTap(controls: Locator, { wide = false } = {}) {
  await expect(controls.first()).toBeVisible();
  for (const control of await controls.all()) {
    const name = (await control.getAttribute("aria-label")) ?? (await control.innerText());
    const box = await control.boundingBox();
    expect(box?.height, `the height of "${name}"`).toBeGreaterThanOrEqual(TOUCH_SIZE);
    if (wide) expect(box?.width, `the width of "${name}"`).toBeGreaterThanOrEqual(TOUCH_SIZE);
  }
}

/** A finger cannot scroll the page sideways: nothing is wider than the screen. */
const expectNothingTooWide = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

test("on a tablet the whole log's orders and years are tall enough to tap", async ({ page }) => {
  await expectRoomToTap(page.getByRole("group", { name: "Order by" }).getByRole("button"));
  await expectRoomToTap(page.getByRole("navigation", { name: "Year watched" }).getByRole("link"), { wide: true });
  await expectNothingTooWide(page);
});

test("on a tablet a list's controls are tall enough to tap", async ({ page }) => {
  const at = "2026-12-01T10:00:00.000Z";
  const entries = [
    { filmId: "halogen", title: "Halogen", inCatalogue: true, year: 2022 },
    { filmId: "pears", title: "Nine Pears", inCatalogue: true, year: 2015 },
  ].map((film) => ({ film, note: "", addedAt: at }));
  const list = { id: "night", name: "Night films", description: "", ranked: true, createdAt: at, updatedAt: at, entries };
  await page.evaluate((lists) => localStorage.setItem("lists:v1", lists), JSON.stringify([list]));
  await page.goto("/lists/night");

  const rows = page.locator("[data-film]");
  await expect(rows).toHaveCount(2);
  await expectRoomToTap(rows.getByRole("button", { name: /^(Add a note on|Remove) / }));
  await expectRoomToTap(rows.getByRole("button", { name: /^Move .+ (up|down)$/ }), { wide: true });
  await expectNothingTooWide(page);
});
