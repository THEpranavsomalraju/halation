import "server-only";
import { randomInt } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { INVITE_BATCH_DAYS, INVITE_CODE_CHARS_COUNT } from "@/lib/config";
import { getDatabase, type DatabaseOrTransaction } from "@/lib/db";
import { invites, profiles } from "@/lib/db/schema";
import { ensureProfileRow, holdPerson } from "@/lib/profile/saved";
import { INVITE_CODE_CHARS, type InviteProblem, type RedeemResult } from "./wire";

// Invites in the database (#18). Every function takes the id that requireUser() or Supabase gave, never one the
// browser sent, and a code that inviteCodeSchema has read. They throw when the database cannot be reached.
//
// A code lets a person in, so it is never written to the server's log. The error of a failed query holds the code,
// so whoever catches one logs it with logDatabaseFailure() (lib/db), which leaves the code out.

/** Uses a code for this person, once and for good. */
export async function redeemInvite(userId: string, code: string): Promise<RedeemResult> {
  return getDatabase().transaction(async (transaction) => {
    await ensureProfileRow(userId, transaction);
    // Held, so two requests from one person never spend two codes: the second waits, and then finds the first.
    await holdPerson(transaction, userId);
    if (await isIn(transaction, userId)) return "already-in";

    // One statement checks the code and uses it. When two people send one code at the same moment, the database makes
    // the second wait for the first and then check again, so only one of them can get it.
    const [won] = await transaction
      .update(invites)
      .set({ usedBy: userId, usedAt: sql`now()` })
      .where(and(eq(invites.code, code), isNull(invites.usedAt), or(isNull(invites.expiresAt), gt(invites.expiresAt, sql`now()`))))
      .returning({ code: invites.code });
    if (won) return "joined";

    const standing = await standingOf(transaction, code);
    // Open now means the code was made just after the update looked. There was none when this person tried it.
    return standing === "open" ? "unknown" : standing;
  });
}

/** Whether a code would work now. Reading it uses nothing up. */
export async function inviteStanding(code: string): Promise<"open" | InviteProblem> {
  return standingOf(getDatabase(), code);
}

/** Makes one invite from this person. It never expires. Gives its code. */
export async function makeInvite(userId: string): Promise<string> {
  const code = newCode();
  await getDatabase().transaction(async (transaction) => {
    // An invite points at its maker's profile, so the row must be there.
    await ensureProfileRow(userId, transaction);
    await transaction.insert(invites).values({ code, createdBy: userId });
  });
  return code;
}

/** Makes a batch of invites that expire together, INVITE_BATCH_DAYS from now. */
export async function makeInviteBatch(adminId: string, count: number): Promise<{ codes: string[]; expiresAt: string }> {
  const codes = Array.from({ length: count }, newCode);
  // The database's clock, because it is also the one that decides when a code has expired.
  const expiresAt = sql`now() + make_interval(days => ${INVITE_BATCH_DAYS}::int)`;
  return getDatabase().transaction(async (transaction) => {
    await ensureProfileRow(adminId, transaction);
    const [made] = await transaction
      .insert(invites)
      .values(codes.map((code) => ({ code, createdBy: adminId, expiresAt })))
      // As the screens read a moment: "2026-12-22T19:30:00.000Z".
      .returning({ expiresAt: sql<string>`to_char(${invites.expiresAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')` });
    return { codes, expiresAt: made.expiresAt };
  });
}

/**
 * A new code. randomInt is made for secrets, and Math.random is not. Two codes that come out the same are so
 * unlikely that nothing here tries again: the table refuses the second, and the person presses the button again.
 */
function newCode(): string {
  return Array.from({ length: INVITE_CODE_CHARS_COUNT }, () => INVITE_CODE_CHARS[randomInt(INVITE_CODE_CHARS.length)]).join("");
}

/** True when the person has a username, or used an invite before. */
async function isIn(database: DatabaseOrTransaction, userId: string): Promise<boolean> {
  const [person] = await database.select({ username: profiles.username }).from(profiles).where(eq(profiles.id, userId));
  if (person && person.username !== null) return true;
  const used = await database.select({ code: invites.code }).from(invites).where(eq(invites.usedBy, userId)).limit(1);
  return used.length > 0;
}

/** How a code stands, by the database's clock. One that was used and has also expired is "used". */
async function standingOf(database: DatabaseOrTransaction, code: string): Promise<"open" | InviteProblem> {
  const [invite] = await database
    .select({
      // used_at says whether a code is used, not used_by: used_by goes empty when that person deletes their account.
      standing: sql<"open" | "used" | "expired">`
        case when ${invites.usedAt} is not null then 'used' when ${invites.expiresAt} <= now() then 'expired' else 'open' end`,
    })
    .from(invites)
    .where(eq(invites.code, code));
  return invite?.standing ?? "unknown";
}
