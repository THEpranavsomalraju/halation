import "server-only";
import { cookies, headers } from "next/headers";
import { INVITE_COOKIE, INVITE_COOKIE_MAX_AGE_SECONDS } from "@/lib/config";
import { logDatabaseFailure } from "@/lib/db";
import { redeemInvite } from "./saved";
import { inviteCodeSchema } from "./wire";

// The invite a browser carries from its link to the end of sign-in, in a cookie (#18). Both functions change a
// cookie, so they work only in a server action or a route handler.

/** Keeps a code that inviteCodeSchema has read. Lax, so it is still there on the way back from Google or an email. */
export async function keepInvite(code: string): Promise<void> {
  // Next fills this header in when the host did not, and reads it for nextUrl.protocol, which proxy.ts goes by.
  const secure = (await headers()).get("x-forwarded-proto")?.includes("https") ?? false;
  (await cookies()).set(INVITE_COOKIE, code, {
    maxAge: INVITE_COOKIE_MAX_AGE_SECONDS,
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
  });
}

/**
 * Uses the kept invite, if there is one, for a person who has just signed in. Any answer about the code ends it
 * here, a refusal too. When the database fails the cookie stays, so their next sign-in tries again.
 * It never throws: today nobody needs an invite to sign in.
 */
export async function redeemKeptInvite(userId: string): Promise<void> {
  try {
    const cookieStore = await cookies();
    const kept = cookieStore.get(INVITE_COOKIE);
    if (!kept) return;
    const code = inviteCodeSchema.safeParse(kept.value);
    if (code.success) await redeemInvite(userId, code.data);
    cookieStore.delete(INVITE_COOKIE);
  } catch (error) {
    logDatabaseFailure(error);
  }
}
