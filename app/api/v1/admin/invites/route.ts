import { recordAdminAction } from "@/lib/admin/actions";
import { answerWithAdmin } from "@/lib/admin/answers";
import { requireAdmin } from "@/lib/admin/session";
import { check, sentBody } from "@/lib/api/answers";
import { makeInviteBatch } from "@/lib/invites/saved";
import { newInviteBatchSchema, type InviteBatchAnswer } from "@/lib/invites/wire";
import { refuseOverLimit } from "@/lib/limits";

/**
 * Makes a batch of invites for the beta: 201 with their codes and the moment they all expire, INVITE_BATCH_DAYS
 * from now. Admins only: anyone else gets a 404. The codes are given out this once and no route reads them back.
 */
export async function POST(request: Request) {
  const admin = await requireAdmin();
  const over = await refuseOverLimit("admin", admin.id);
  if (over) return over;

  const sent = check(newInviteBatchSchema, await sentBody(request));
  if (sent instanceof Response) return sent;

  return answerWithAdmin(async () => {
    const { codes, expiresAt } = await makeInviteBatch(admin.id, sent.count);
    recordAdminAction(admin.id, { action: "make-invites", count: codes.length });
    return Response.json({ invites: codes.map((code) => ({ code })), expiresAt } satisfies InviteBatchAnswer, { status: 201 });
  });
}
