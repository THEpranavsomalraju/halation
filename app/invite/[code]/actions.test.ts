import { beforeEach, expect, it, vi } from "vitest";
import { acceptInvite } from "./actions";

const kept = vi.hoisted(() => ({ keepInvite: vi.fn() }));
vi.mock("@/lib/invites/kept", () => kept);
const asking = vi.hoisted(() => ({ whoIsAsking: vi.fn() }));
vi.mock("@/lib/auth/session", () => asking);
const signIn = vi.hoisted(() => ({ afterSignInPath: vi.fn() }));
vi.mock("@/lib/auth/after-sign-in", () => signIn);
const limits = vi.hoisted(() => ({ overLimit: vi.fn() }));
vi.mock("@/lib/limits", () => limits);
// Next.js stops an action by throwing. This keeps the address in the message.
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`sent to ${path}`);
  },
}));

function press(code: string | null = "ABCDEFGH2345") {
  const form = new FormData();
  if (code !== null) form.set("code", code);
  return acceptInvite(form);
}

beforeEach(() => {
  kept.keepInvite.mockReset();
  asking.whoIsAsking.mockReset().mockResolvedValue({ signedIn: false, id: null });
  signIn.afterSignInPath.mockReset().mockResolvedValue("/welcome");
  limits.overLimit.mockReset().mockResolvedValue(null);
});

it("keeps the code and goes to the join page", async () => {
  await expect(press("abcd-efgh-2345")).rejects.toThrow(/^sent to \/join$/);
  expect(kept.keepInvite).toHaveBeenCalledExactlyOnceWith("ABCDEFGH2345");
  expect(signIn.afterSignInPath).not.toHaveBeenCalled();
});

it.each([null, "", "not a code", "ABCDEFGH234", "/evil"])("keeps nothing that is not a code (%j), and still goes to the join page", async (code) => {
  await expect(press(code)).rejects.toThrow(/^sent to \/join$/);
  expect(kept.keepInvite).not.toHaveBeenCalled();
});

it("ends sign-in again for a person who is signed in, once the code is kept, so theirs is used too", async () => {
  asking.whoIsAsking.mockResolvedValue({ signedIn: true, id: "tess-id" });
  await expect(press()).rejects.toThrow(/^sent to \/welcome$/);
  expect(signIn.afterSignInPath).toHaveBeenCalledExactlyOnceWith("tess-id", null);
  expect(kept.keepInvite.mock.invocationCallOrder[0]).toBeLessThan(signIn.afterSignInPath.mock.invocationCallOrder[0]);
  expect(limits.overLimit).toHaveBeenCalledExactlyOnceWith("invite-try", "tess-id");
});

it("tries no code for a signed-in person who is over the limit", async () => {
  asking.whoIsAsking.mockResolvedValue({ signedIn: true, id: "tess-id" });
  limits.overLimit.mockResolvedValue(60);
  await expect(press()).rejects.toThrow(/^sent to \/$/);
  expect(signIn.afterSignInPath).not.toHaveBeenCalled();
});
