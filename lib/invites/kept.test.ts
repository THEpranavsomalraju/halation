import { beforeEach, describe, expect, it, vi } from "vitest";
import { INVITE_COOKIE, INVITE_COOKIE_MAX_AGE_SECONDS } from "@/lib/config";
import { keepInvite, redeemKeptInvite } from "./kept";

const invites = vi.hoisted(() => ({ redeemInvite: vi.fn() }));
vi.mock("./saved", () => invites);
const request = vi.hoisted(() => ({
  headers: new Headers(),
  cookies: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
}));
vi.mock("next/headers", () => ({ headers: async () => request.headers, cookies: async () => request.cookies }));

const CODE = "ABCDEFGH2345";
const logged = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  request.headers = new Headers();
  request.cookies.get.mockReset().mockReturnValue({ name: INVITE_COOKIE, value: CODE });
  request.cookies.set.mockReset();
  request.cookies.delete.mockReset();
  invites.redeemInvite.mockReset().mockResolvedValue("joined");
  logged.mockClear();
});

describe("keepInvite", () => {
  it("keeps the code where no script reads it, and where it survives the way back from Google", async () => {
    await keepInvite(CODE);
    expect(request.cookies.set).toHaveBeenCalledExactlyOnceWith(INVITE_COOKIE, CODE, {
      maxAge: INVITE_COOKIE_MAX_AGE_SECONDS,
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
    });
  });

  it.each([
    ["https", true],
    ["http", false],
  ])("on %s, sends it only over https: %s", async (protocol, secure) => {
    request.headers = new Headers({ "x-forwarded-proto": protocol });
    await keepInvite(CODE);
    expect(request.cookies.set.mock.calls[0][2]).toMatchObject({ secure });
  });
});

describe("redeemKeptInvite", () => {
  it.each(["joined", "already-in", "used", "expired", "unknown"])("uses the code for the person, and forgets it when the answer is %s", async (answer) => {
    invites.redeemInvite.mockResolvedValue(answer);
    await redeemKeptInvite("tess-id");
    expect(invites.redeemInvite).toHaveBeenCalledExactlyOnceWith("tess-id", CODE);
    expect(request.cookies.delete).toHaveBeenCalledExactlyOnceWith(INVITE_COOKIE);
  });

  it("does nothing when the browser kept none", async () => {
    request.cookies.get.mockReturnValue(undefined);
    await redeemKeptInvite("tess-id");
    expect(invites.redeemInvite).not.toHaveBeenCalled();
    expect(request.cookies.delete).not.toHaveBeenCalled();
  });

  it.each(["", "not a code", "'; drop table invites", "A".repeat(500)])("forgets a cookie that holds no code (%j), and asks the database nothing", async (value) => {
    request.cookies.get.mockReturnValue({ name: INVITE_COOKIE, value });
    await redeemKeptInvite("tess-id");
    expect(invites.redeemInvite).not.toHaveBeenCalled();
    expect(request.cookies.delete).toHaveBeenCalledExactlyOnceWith(INVITE_COOKIE);
  });

  it("keeps the code when the database fails, lets the person in, and writes no code to the log", async () => {
    // As Drizzle throws it: its own message has the query's values in it.
    invites.redeemInvite.mockRejectedValue(new Error(`Failed query: update invites\nparams: ${CODE}`, { cause: Object.assign(new Error("terminating connection"), { code: "57P01" }) }));
    await expect(redeemKeptInvite("tess-id")).resolves.toBeUndefined();
    expect(request.cookies.delete).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledOnce();
    expect(logged.mock.calls.flat().join(" ")).not.toContain(CODE);
  });
});
