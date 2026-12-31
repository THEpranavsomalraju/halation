import { answerWith, refuse, refuseChangedAccount } from "@/lib/api/answers";
import { requireUser } from "@/lib/auth/session";
import { makeInvite } from "@/lib/invites/saved";
import type { NewInviteAnswer } from "@/lib/invites/wire";
import { refuseOverLimit } from "@/lib/limits";
import { hasUsername } from "@/lib/profile/saved";

/**
 * Makes one invite from the signed-in person: 201 with its code. Every request makes a new one, and there is no
 * most a person can make. It takes no body, and one that is sent is not read: who made the invite is the person
 * signed in, and the code is ours.
 *
 * Only a person with a username can make one. Someone who signed in and is still being asked for an invite would
 * otherwise make their own and use it.
 */
export async function POST(request: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const over = await refuseOverLimit("invites-write", user.id);
  if (over) return over;
  // The invite is kept as made by this account, so a page that still shows another person's things makes none.
  const changedAccount = refuseChangedAccount(request, user.id);
  if (changedAccount) return changedAccount;

  const answer = await answerWith("This copy has nowhere to keep invites yet.", async () => {
    if (!(await hasUsername(user.id))) return refuse(409, "Choose a username first.");
    return Response.json({ invite: { code: await makeInvite(user.id) } } satisfies NewInviteAnswer, { status: 201 });
  });
  // The code lets a person in, so nothing between the server and the one who made it may keep it.
  answer.headers.set("Cache-Control", "private, no-store");
  return answer;
}
