import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";
import { INVITE_COOKIE } from "../../lib/config";

// An invite link, from the member who makes it to the new person it lets in (#18). See playwright.account.config.ts.
// Every test uses people and invites of its own, because they share one database. Every person is made up.

// Sign-ins and looks at an invite are limited by network address (RATE_LIMITS in lib/config.ts). Each file of these
// tests asks from a made-up address of its own, so one file cannot use up another's.
const ADDRESS = { "x-real-ip": "203.0.113.118" };
test.use({ extraHTTPHeaders: ADDRESS });

const sql = postgres(process.env.TEST_DATABASE_URL!);
test.afterAll(() => sql.end());

const PASSWORD = "made-up-password";
const USED = "This invite was already used. Ask for a new one.";

/** A browser of its own, with nobody signed in. */
const device = async (browser: Browser) => (await browser.newContext({ extraHTTPHeaders: ADDRESS })).newPage();

async function signIn(page: Page, username: string) {
  await page.getByLabel("Email").fill(`${username}@example.com`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Creates an account on the join page. The same words are on the way to the form and on its button. */
async function createAccount(page: Page, username: string) {
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Email").fill(`${username}@example.com`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
}

async function chooseName(page: Page, username: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Name", { exact: true }).fill("Someone");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL("/");
}

const idOf = async (username: string) => (await sql<{ id: string }[]>`select id from profiles where username = ${username}`)[0].id;

/** Signs a new member in, in this browser. Gives their id. */
async function member(page: Page, username: string): Promise<string> {
  await page.goto("/join");
  await signIn(page, username);
  await chooseName(page, username);
  return idOf(username);
}

/** Makes an invite the way the site does, from the member's own signed-in page. Gives its code. */
async function makeInvite(page: Page, memberId: string): Promise<string> {
  const { status, code } = await page.evaluate(async (id) => {
    const response = await fetch("/api/v1/invites", { method: "POST", headers: { "X-Signed-In-As": id } });
    return { status: response.status, code: ((await response.json()) as { invite?: { code: string } }).invite?.code };
  }, memberId);
  expect(status).toBe(201);
  return code!;
}

/** Whose the code is by now. Null while nobody has used it. */
async function usedBy(code: string): Promise<string | null> {
  const [row] = await sql<{ used_by: string | null; used_at: Date | null }[]>`select used_by, used_at from invites where code = ${code}`;
  expect(row.used_at === null, "used_by and used_at are set together").toBe(row.used_by === null);
  return row.used_by;
}

const keptCode = async (page: Page) => (await page.context().cookies()).find((cookie) => cookie.name === INVITE_COOKIE);
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("a member's link lets one new person in, opening it uses nothing up, and the next person reads that it was used", async ({ page, browser }) => {
  const host = await member(page, "inv_host");
  const code = await makeInvite(page, host);
  const link = `/invite/${code}`;

  // An app that draws a preview opens the link first, with no browser and no cookies.
  const guest = await device(browser);
  const preview = await guest.request.get(link);
  expect(preview.status()).toBe(200);
  const html = await preview.text();
  expect(html).toContain('<meta property="og:title" content="You’re invited to Halation"/>');
  expect(html).toContain('<meta name="robots" content="noindex, nofollow"/>');
  expect(html).toContain('<meta name="referrer" content="same-origin"/>');

  for (let visit = 0; visit < 2; visit++) {
    await guest.goto(link);
    await expect(heading(guest, "You’re invited")).toBeVisible();
  }
  // Who sent it is not said.
  await expect(guest.getByText("inv_host")).toHaveCount(0);
  expect(await usedBy(code)).toBeNull();
  expect(await keptCode(guest)).toBeUndefined();

  // The button keeps the code, where no script can read it. It is still not used.
  await guest.getByRole("button", { name: "Create account" }).click();
  await expect(guest).toHaveURL("/join");
  expect(await keptCode(guest)).toMatchObject({ value: code, httpOnly: true, sameSite: "Lax", path: "/" });
  expect(await usedBy(code)).toBeNull();

  // The account uses it, before the person has chosen a username, and the browser forgets it.
  await createAccount(guest, "inv_guest");
  await expect(guest).toHaveURL("/welcome");
  expect(await usedBy(code)).not.toBeNull();
  expect(await keptCode(guest)).toBeUndefined();
  await chooseName(guest, "inv_guest");
  expect(await usedBy(code)).toBe(await idOf("inv_guest"));

  // The link worked once.
  const late = await device(browser);
  await late.goto(link);
  await expect(heading(late, USED)).toBeVisible();
  await expect(late.getByRole("main").getByRole("button")).toHaveCount(0);
  await late.getByRole("link", { name: "What Halation is" }).click();
  await expect(late).toHaveURL("/");
});

test("a code that was used between the button and the account stops nobody from signing in", async ({ page, browser }) => {
  const host = await member(page, "inv_race_host");
  const code = await makeInvite(page, host);
  const [first, second] = [await device(browser), await device(browser)];
  for (const guest of [first, second]) {
    await guest.goto(`/invite/${code}`);
    await guest.getByRole("button", { name: "Create account" }).click();
    await expect(guest).toHaveURL("/join");
  }
  await createAccount(first, "inv_race_first");
  await chooseName(first, "inv_race_first");
  await createAccount(second, "inv_race_second");
  await chooseName(second, "inv_race_second");
  expect(await keptCode(second)).toBeUndefined();
  expect(await usedBy(code)).toBe(await idOf("inv_race_first"));
});

test("a member who opens an open link is told it still works, and does not spend it, signed in or out", async ({ page }) => {
  const host = await member(page, "inv_member");
  const code = await makeInvite(page, host);

  await page.goto(`/invite/${code}`);
  await expect(heading(page, "You’re already in")).toBeVisible();
  await expect(page.getByText("This invite still works. Send the link to someone.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);

  // Signed out, the page cannot know them. The button takes them to sign in, and their code is left alone.
  await page.context().clearCookies();
  await page.goto(`/invite/${code}`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/join");
  await signIn(page, "inv_member");
  await expect(page).toHaveURL("/");
  expect(await keptCode(page)).toBeUndefined();
  expect(await usedBy(code)).toBeNull();
});

test("a person who is signed in and has no username yet uses the link with its button, and goes on to choose one", async ({ page, browser }) => {
  const host = await member(page, "inv_late_host");
  const code = await makeInvite(page, host);

  const guest = await device(browser);
  await guest.goto("/join");
  await signIn(guest, "inv_late");
  await expect(guest).toHaveURL("/welcome");
  await guest.goto(`/invite/${code}`);
  await guest.getByRole("button", { name: "Continue" }).click();
  await expect(guest).toHaveURL("/welcome");
  expect(await keptCode(guest)).toBeUndefined();
  await chooseName(guest, "inv_late");
  expect(await usedBy(code)).toBe(await idOf("inv_late"));
});

test("an address with no code in it says so, and nobody is sent back to an invite page after sign-in", async ({ page }) => {
  await page.goto("/invite/not-a-code");
  await expect(heading(page, "That invite doesn’t work. Check the link, or ask for a new one.")).toBeVisible();

  await page.goto("/invite/ABCDEFGH2345/more");
  await expect(page).toHaveURL(/\/join/);
  await signIn(page, "inv_nowhere");
  await expect(page).toHaveURL("/welcome");
});

test("a member presses Invite someone on People, copies the link, and each press makes a new one", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const host = await member(page, "inv_presser");
  await page.goto("/people");
  const main = page.getByRole("main");
  const link = main.getByText("/invite/");

  await main.getByRole("button", { name: "Invite someone" }).click();
  await expect(link).toBeVisible();
  const first = (await link.textContent())!;
  await main.getByRole("button", { name: "Copy link" }).click();
  await expect(main.getByText("Link copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first);

  await main.getByRole("button", { name: "Invite someone" }).click();
  await expect(link).not.toHaveText(first);
  await expect(link).toBeVisible();
  const second = (await link.textContent())!;

  const codes = [first, second].map((shown) => new URL(shown).pathname.replace("/invite/", ""));
  const made = await sql`select code from invites where created_by = ${host} and used_at is null and expires_at is null`;
  expect(made.map((row) => row.code).sort()).toEqual(codes.sort());
});

test("an admin makes a batch that expires, and nobody else finds the screen", async ({ page, browser }) => {
  // An admin of this copy: see ADMINS in playwright.account.config.ts.
  await page.goto("/join");
  await signIn(page, "invites_admin");
  await chooseName(page, "invites_admin");
  await page.goto("/admin/invites");
  await page.getByLabel("How many").fill("3");
  await page.getByRole("button", { name: "Make links" }).click();
  await expect(page.getByRole("main").getByText("/invite/").first()).toBeVisible();
  const rows = await sql`
    select code from invites
    where created_by = ${await idOf("invites_admin")} and expires_at > now() + interval '29 days' and expires_at <= now() + interval '30 days'`;
  expect(rows).toHaveLength(3);
  for (const { code } of rows) await expect(page.getByText(`/invite/${code}`)).toBeVisible();

  const other = await device(browser);
  await member(other, "inv_curious");
  expect((await other.goto("/admin/invites"))?.status()).toBe(404);
});
