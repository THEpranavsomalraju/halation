import { beforeEach, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";
import { text } from "node:stream/consumers";
import type { ReadableStream } from "node:stream/web";
import InvitePage, { metadata } from "./page";

// The page an invite link opens (#18): what each person reads, and that opening it changes nothing.
// tests/account/invites.spec.ts walks the whole path in a browser.

const invites = vi.hoisted(() => ({ inviteStanding: vi.fn(), redeemInvite: vi.fn() }));
vi.mock("@/lib/invites/saved", () => invites);
const profiles = vi.hoisted(() => ({ hasUsername: vi.fn() }));
vi.mock("@/lib/profile/saved", () => profiles);
const session = vi.hoisted(() => ({ sessionClaims: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const database = vi.hoisted(() => ({ databaseConfigured: vi.fn(), logDatabaseFailure: vi.fn() }));
vi.mock("@/lib/db", () => database);
const limits = vi.hoisted(() => ({ overLimit: vi.fn() }));
vi.mock("@/lib/limits", () => limits);
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("./actions", () => ({ acceptInvite: "/pressed" }));
// There is no Next.js here, so its link is a plain <a>.
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const CODE = "ABCDEFGH2345";

async function open(code = CODE) {
  const { prelude } = await prerender(<InvitePage params={Promise.resolve({ code })} searchParams={Promise.resolve({})} />);
  const html = await text(prelude as ReadableStream);
  const heading = /<h1[^>]*>(.*?)<\/h1>/.exec(html)?.[1];
  const button = /<button[^>]*>(.*?)<\/button>/.exec(html)?.[1];
  const link = /<a href="([^"]+)">(.*?)<\/a>/.exec(html);
  return { html, heading, button, wayOn: link && [link[1], link[2].replaceAll("<!-- -->", "")] };
}

beforeEach(() => {
  database.databaseConfigured.mockReset().mockReturnValue(true);
  database.logDatabaseFailure.mockReset();
  limits.overLimit.mockReset().mockResolvedValue(null);
  invites.inviteStanding.mockReset().mockResolvedValue("open");
  invites.redeemInvite.mockReset();
  profiles.hasUsername.mockReset().mockResolvedValue(false);
  session.sessionClaims.mockReset().mockResolvedValue(null);
});

it("invites a visitor who is not signed in, with one button that carries the code", async () => {
  const page = await open("abcd-efgh-2345");
  expect(page.heading).toBe("You’re invited");
  expect(page.button).toBe("Create account");
  expect(page.html).toContain(`name="code" value="${CODE}"`);
  expect(page.wayOn).toBeNull();
  // Looked at, counted, and not used.
  expect(limits.overLimit).toHaveBeenCalledExactlyOnceWith("invite-try", null);
  expect(invites.inviteStanding).toHaveBeenCalledExactlyOnceWith(CODE);
  expect(invites.redeemInvite).not.toHaveBeenCalled();
});

it("goes on for a person who is signed in and has no username yet", async () => {
  session.sessionClaims.mockResolvedValue({ sub: "tess-id" });
  expect(await open()).toMatchObject({ heading: "You’re invited", button: "Continue" });
  expect(profiles.hasUsername).toHaveBeenCalledExactlyOnceWith("tess-id");
});

it("tells a member that they are in, and that the link still works only when it does", async () => {
  session.sessionClaims.mockResolvedValue({ sub: "mara-id" });
  profiles.hasUsername.mockResolvedValue(true);
  const page = await open();
  expect(page).toMatchObject({ heading: "You’re already in", button: undefined, wayOn: ["/", "Home"] });
  expect(page.html).toContain("This invite still works. Send the link to someone.");

  invites.inviteStanding.mockResolvedValue("used");
  const used = await open();
  expect(used).toMatchObject({ heading: "You’re already in", button: undefined });
  expect(used.html).toContain("This invite was already used.");
  expect(used.html).not.toContain("still works");
});

it.each([
  ["used", "This invite was already used. Ask for a new one."],
  ["expired", "This invite has expired. Ask for a new one."],
  ["unknown", "That invite doesn’t work. Check the link, or ask for a new one."],
])("says so when the invite is %s, with a way on and no button", async (standing, line) => {
  invites.inviteStanding.mockResolvedValue(standing);
  expect(await open()).toMatchObject({ heading: line, button: undefined, wayOn: ["/", "What Halation is"] });
});

it("says an address with no code in it doesn’t work, and asks the database nothing", async () => {
  expect(await open("not-a-code")).toMatchObject({ heading: "That invite doesn’t work. Check the link, or ask for a new one.", button: undefined });
  expect(limits.overLimit).not.toHaveBeenCalled();
  expect(invites.inviteStanding).not.toHaveBeenCalled();
});

it("says when to try again over the limit, and looks nothing up", async () => {
  limits.overLimit.mockResolvedValue(420);
  expect(await open()).toMatchObject({ heading: "That’s too many in a short time. Try again in 7 minutes.", button: undefined });
  expect(invites.inviteStanding).not.toHaveBeenCalled();
});

it("says so when there is no database, and when it does not answer", async () => {
  invites.inviteStanding.mockRejectedValue(new Error("connection lost"));
  expect(await open()).toMatchObject({ heading: "The site didn’t answer. Open the link again in a minute.", button: undefined });
  expect(database.logDatabaseFailure).toHaveBeenCalledOnce();

  database.databaseConfigured.mockReturnValue(false);
  expect(await open()).toMatchObject({ heading: "Invites aren’t set up on this copy.", button: undefined });
});

it("tells link previews what the site is, search engines nothing, and other sites not where it was opened", () => {
  expect(metadata).toMatchObject({
    title: "You’re invited to Halation",
    openGraph: { title: "You’re invited to Halation" },
    robots: { index: false, follow: false },
    referrer: "same-origin",
  });
  expect(metadata.description).toBeTruthy();
});
