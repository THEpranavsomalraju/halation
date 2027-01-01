"use server";

import type { Route } from "next";
import { redirect } from "next/navigation";
import { afterSignInPath } from "@/lib/auth/after-sign-in";
import { whoIsAsking } from "@/lib/auth/session";
import { keepInvite } from "@/lib/invites/kept";
import { inviteCodeSchema } from "@/lib/invites/wire";
import { overLimit } from "@/lib/limits";

/**
 * The button on an invite link: keeps the code in the browser and goes on to sign-in, which uses it up. A person
 * who is signed in but has no username yet has been through sign-in already, so theirs is used here.
 * A code that is not one is not kept, and stops nobody.
 */
export async function acceptInvite(formData: FormData): Promise<void> {
  const code = inviteCodeSchema.safeParse(formData.get("code"));
  if (code.success) await keepInvite(code.data);

  const { id } = await whoIsAsking();
  if (id === null) redirect("/join");
  // Each press by a signed-in person tries a code, so it counts as one. Over the limit the code stays kept, unused.
  if ((await overLimit("invite-try", id)) !== null) redirect("/");
  redirect((await afterSignInPath(id, null)) as Route);
}
