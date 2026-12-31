import "server-only";
import type { InviteProblem, RedeemResult } from "./wire";

// Invites in the database (#18). Every function takes the id that requireUser() or Supabase gave, never one the
// browser sent, and a code that inviteCodeSchema has read. They throw when the database cannot be reached.
// A code lets a person in, so it is never written to the server's log.

/** Uses a code for this person, once and for good. */
export async function redeemInvite(userId: string, code: string): Promise<RedeemResult> {
  throw new Error(`Not built: ${userId} ${code.length}`);
}

/** Whether a code would work now. Reading it uses nothing up. */
export async function inviteStanding(code: string): Promise<"open" | InviteProblem> {
  throw new Error(`Not built: ${code.length}`);
}

/** Makes one invite from this person. It never expires. Gives its code. */
export async function makeInvite(userId: string): Promise<string> {
  throw new Error(`Not built: ${userId}`);
}

/** Makes a batch of invites that expire together, INVITE_BATCH_DAYS from now. */
export async function makeInviteBatch(adminId: string, count: number): Promise<{ codes: string[]; expiresAt: string }> {
  throw new Error(`Not built: ${adminId} ${count}`);
}
