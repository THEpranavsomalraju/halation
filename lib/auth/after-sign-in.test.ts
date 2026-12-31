import { beforeEach, expect, it, vi } from "vitest";
import { afterSignInPath } from "./after-sign-in";

const database = vi.hoisted(() => ({ databaseConfigured: vi.fn(), logDatabaseFailure: vi.fn() }));
const profiles = vi.hoisted(() => ({ openProfile: vi.fn() }));
vi.mock("@/lib/db", () => database);
vi.mock("@/lib/profile/saved", () => profiles);
const invites = vi.hoisted(() => ({ redeemKeptInvite: vi.fn() }));
vi.mock("@/lib/invites/kept", () => invites);

beforeEach(() => {
  database.databaseConfigured.mockReturnValue(true);
  profiles.openProfile.mockReset().mockResolvedValue(null);
  invites.redeemKeptInvite.mockReset().mockResolvedValue(undefined);
});

it("ends on the welcome step until the person has a username, and opens their own profile", async () => {
  expect(await afterSignInPath("tess-id", "/films?sort=newest")).toBe("/welcome?next=%2Ffilms%3Fsort%3Dnewest");
  expect(profiles.openProfile).toHaveBeenCalledExactlyOnceWith("tess-id");
});

it.each([
  ["/import", "/import"],
  [null, "/"],
  ["/welcome", "/"],
  ["https://evil.example", "/"],
])("sends a person with a username who was going to %s to %s", async (next, path) => {
  profiles.openProfile.mockResolvedValue({ username: "tess" });
  expect(await afterSignInPath("tess-id", next)).toBe(path);
});

it("is the welcome step for everyone where there is no database, because only the browser knows", async () => {
  database.databaseConfigured.mockReturnValue(false);
  expect(await afterSignInPath("tess-id", "/import")).toBe("/welcome?next=%2Fimport");
  expect(profiles.openProfile).not.toHaveBeenCalled();
});

it("lets a person in when the database does not answer", async () => {
  profiles.openProfile.mockRejectedValue(new Error("connection lost"));
  expect(await afterSignInPath("tess-id", "/import")).toBe("/import");
  expect(database.logDatabaseFailure).toHaveBeenCalledOnce();
});

// The invite the browser kept (#18).
it("uses the kept invite once the profile is read, so it cannot change where the person goes", async () => {
  expect(await afterSignInPath("tess-id", "/films")).toBe("/welcome?next=%2Ffilms");
  expect(invites.redeemKeptInvite).toHaveBeenCalledExactlyOnceWith("tess-id");
  expect(profiles.openProfile.mock.invocationCallOrder[0]).toBeLessThan(invites.redeemKeptInvite.mock.invocationCallOrder[0]);
});

it("tries it for a person with a username too, whose browser then forgets it", async () => {
  profiles.openProfile.mockResolvedValue({ username: "tess" });
  expect(await afterSignInPath("tess-id", "/films")).toBe("/films");
  expect(invites.redeemKeptInvite).toHaveBeenCalledExactlyOnceWith("tess-id");
});

it("leaves it for next time when the database is not there or does not answer", async () => {
  profiles.openProfile.mockRejectedValue(new Error("connection lost"));
  await afterSignInPath("tess-id", null);
  database.databaseConfigured.mockReturnValue(false);
  await afterSignInPath("tess-id", null);
  expect(invites.redeemKeptInvite).not.toHaveBeenCalled();
});
