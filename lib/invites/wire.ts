import { z } from "zod";
import { INVITE_BATCH_MAX, INVITE_CODE_CHARS_COUNT } from "@/lib/config";

// What the invite routes take and answer, and the words for a code that does not work (#18). Nothing here is
// server-only: the screens, the routes and the tests all read it.

/** What a code is made of. No 0, O, 1, I or L, which look alike when a person types a code by hand. */
export const INVITE_CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const CODE = new RegExp(`^[${INVITE_CODE_CHARS}]{${INVITE_CODE_CHARS_COUNT}}$`);

/**
 * What became of trying a code. "joined" used it up. "already-in" is a person who has a username or used an invite
 * before: their code is left alone, so a member who opens a link they made does not spend it.
 */
export type RedeemResult = "joined" | "already-in" | InviteProblem;

/** Why a code does not work. */
export type InviteProblem = "used" | "expired" | "unknown";

/** What a person reads about a code that does not work. */
export const INVITE_PROBLEMS: Record<InviteProblem, string> = {
  used: "This invite was already used. Ask for a new one.",
  expired: "This invite has expired. Ask for a new one.",
  unknown: "That invite doesn’t work. Check the link, or ask for a new one.",
};

/** A code as the database keeps it. Small letters, spaces and dashes are fine: a person may have typed it. */
export const inviteCodeSchema = z
  .string(INVITE_PROBLEMS.unknown)
  .max(100, INVITE_PROBLEMS.unknown)
  .transform((typed) => typed.replace(/[\s-]/g, "").toUpperCase())
  .refine((code) => CODE.test(code), INVITE_PROBLEMS.unknown);

/** What POST /api/v1/invites/redeem takes. */
export const redeemInviteSchema = z.strictObject({ code: inviteCodeSchema });

/** What POST /api/v1/invites/redeem answers when the person is in. */
export type RedeemInviteAnswer = { result: "joined" | "already-in" };

/** What POST /api/v1/invites answers: the new invite. The link is invitePath(code) on this site. */
export const newInviteAnswerSchema = z.object({ invite: z.object({ code: z.string() }) });
export type NewInviteAnswer = z.infer<typeof newInviteAnswerSchema>;

const BATCH_SIZE = `Choose a number from 1 to ${INVITE_BATCH_MAX}.`;

/** What POST /api/v1/admin/invites takes: how many to make. */
export const newInviteBatchSchema = z.strictObject({
  count: z.number(BATCH_SIZE).int(BATCH_SIZE).min(1, BATCH_SIZE).max(INVITE_BATCH_MAX, BATCH_SIZE),
});

/** What POST /api/v1/admin/invites answers. `expiresAt` is a moment in UTC, the same for the whole batch. */
export const inviteBatchAnswerSchema = z.object({ invites: z.array(z.object({ code: z.string() })), expiresAt: z.string() });
export type InviteBatchAnswer = z.infer<typeof inviteBatchAnswerSchema>;

/** The address an invite is shared as. */
export function invitePath(code: string): `/invite/${string}` {
  return `/invite/${code}`;
}
