import { answerWith, check, refuse, sentBody } from "@/lib/api/answers";
import { requireUser } from "@/lib/auth/session";
import { redeemInvite } from "@/lib/invites/saved";
import { INVITE_PROBLEMS, redeemInviteSchema, type RedeemInviteAnswer } from "@/lib/invites/wire";
import { refuseOverLimit } from "@/lib/limits";

/**
 * Uses an invite code for the person signed in, never for anyone named in what was sent. 200 when they are in,
 * 404 when there is no such code, and 409 when it was used or has expired.
 */
export async function POST(request: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  // When the counts cannot be kept this lets the request through. A code is too long to guess even without a limit,
  // and refusing would tell a new person with a good code that they had tried too often.
  const over = await refuseOverLimit("invite-try", user.id);
  if (over) return over;

  const sent = check(redeemInviteSchema, await sentBody(request));
  if (sent instanceof Response) return sent;

  const answer = await answerWith("This copy has no invites.", async () => {
    const result = await redeemInvite(user.id, sent.code);
    if (result === "joined" || result === "already-in") return Response.json({ result } satisfies RedeemInviteAnswer);
    return refuse(result === "unknown" ? 404 : 409, INVITE_PROBLEMS[result]);
  });
  // The answer is about one person, so nothing between the server and them may keep it.
  answer.headers.set("Cache-Control", "private, no-store");
  return answer;
}
