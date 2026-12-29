import { expect, test, type Page } from "@playwright/test";

// Turning a tablet while favourites are being arranged or added (#42). An iPad is narrower than the profile's two
// columns one way up and wide enough for them the other, so the favourites move between the side column and the
// page. On a copy of the site with no keys: the favourites are made up and kept in this browser.

test.use({ reducedMotion: "reduce" });

const upright = { width: 820, height: 1180 };
const onItsSide = { width: 1180, height: 820 };

const FAVOURITES = ["Ash Wednesday", "Borrowed Light", "Cold Harbour"].map((title, n) => ({ filmId: `tmdb-${978_000 + n}`, tmdbId: 978_000 + n, title, year: 1970 + n, accent: "#7a3b2e", inCatalogue: true }));

const favourites = (page: Page) => page.locator("#favourites");
const handle = (page: Page, at: number) => favourites(page).locator('[title="Drag to reorder"]').nth(at);
const expectOrder = (page: Page, titles: string[]) =>
  expect.poll(() => favourites(page).locator('[data-control="remove"]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")))).toEqual(titles.map((title) => `Remove ${title} from your favourites`));
/** How many times the favourites have been saved since the page loaded. */
const saves = (page: Page) => page.evaluate(() => (window as unknown as { saves: number }).saves);

async function openProfile(page: Page) {
  await page.addInitScript((films) => {
    localStorage.setItem("favourites:v1", JSON.stringify(films));
    const counted = window as unknown as { saves: number };
    counted.saves = 0;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("favourites:")) counted.saves++;
      setItem.call(this, key, value);
    };
  }, FAVOURITES);
  await page.goto("/profile");
  // Signed out, the browser is sent to the join page and there is no profile to check.
  test.skip(new URL(page.url()).pathname !== "/profile", "The profile needs a signed-in page.");
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
}

/** Turns the tablet, and waits until the favourites are drawn where they belong that way up. */
async function turn(page: Page, to: typeof upright) {
  await page.setViewportSize(to);
  await expect(page.locator(".profile-side #favourites")).toHaveCount(to === onItsSide ? 1 : 0);
  await expect(favourites(page)).toHaveCount(1);
}

/** Picks a poster up and carries it to where another one is, without letting go. */
async function carry(page: Page, from: number, to: number) {
  await handle(page, from).scrollIntoViewIfNeeded();
  const start = (await handle(page, from).boundingBox())!;
  const end = (await handle(page, to).boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 10 });
}

for (const [name, first, second] of [
  ["from upright to its side", upright, onItsSide],
  ["from its side to upright", onItsSide, upright],
] as const) {
  test.describe(`a tablet turned ${name}, and back`, () => {
    test.use({ viewport: first });

    test("keeps arranging on, and the keyboard on the same button", async ({ page }) => {
      await openProfile(page);
      await favourites(page).getByRole("button", { name: "Arrange" }).click();
      const later = favourites(page).getByRole("button", { name: "Move Ash Wednesday later" });
      await later.focus();

      await turn(page, second);
      await expect(favourites(page).getByRole("button", { name: "Done" })).toBeVisible();
      await expect(later).toBeFocused();
      await page.keyboard.press("Enter");
      await expectOrder(page, ["Borrowed Light", "Ash Wednesday", "Cold Harbour"]);
      await expect(later).toBeFocused();

      await turn(page, first);
      await expect(later).toBeFocused();
      await expectOrder(page, ["Borrowed Light", "Ash Wednesday", "Cold Harbour"]);
      expect(await saves(page)).toBe(1);
    });

    test("keeps the add window open, with what was typed", async ({ page }) => {
      await openProfile(page);
      await favourites(page).getByRole("button", { name: "Add a film" }).click();
      const picker = page.getByRole("dialog", { name: "Add to favourites" });
      const search = picker.getByRole("searchbox");
      await search.fill("pears");
      const film = picker.getByRole("button", { name: /^Nine Pears/ });
      await film.click();
      await search.focus();

      for (const way of [second, first, second]) {
        await turn(page, way);
        await expect(picker).toBeVisible();
        await expect(search).toHaveValue("pears");
        await expect(search).toBeFocused();
        await expect(film).toHaveAttribute("aria-pressed", "true");
      }

      // The button that opened the window is gone. Focus goes to the one drawn in its place.
      await picker.getByRole("button", { name: "Done" }).click();
      await expect(picker).toBeHidden();
      await expect(favourites(page).getByRole("button", { name: "Add a film" })).toBeFocused();
      await expect(favourites(page).getByText("Nine Pears added to your favourites.")).toBeAttached();
      expect(await saves(page)).toBe(1);
    });

    test("lands a poster that is in the air, saves once, and the next drag works", async ({ page }) => {
      await openProfile(page);
      await favourites(page).getByRole("button", { name: "Arrange" }).click();
      await carry(page, 0, 1);
      expect(await saves(page)).toBe(0);

      await turn(page, second);
      await expectOrder(page, ["Borrowed Light", "Ash Wednesday", "Cold Harbour"]);
      await page.mouse.up();
      expect(await saves(page)).toBe(1);

      await carry(page, 0, 1);
      await page.mouse.up();
      await expectOrder(page, ["Ash Wednesday", "Borrowed Light", "Cold Harbour"]);
      await turn(page, first);
      await carry(page, 0, 1);
      await page.mouse.up();
      await expectOrder(page, ["Borrowed Light", "Ash Wednesday", "Cold Harbour"]);
      expect(await saves(page)).toBe(3);
    });
  });
}
