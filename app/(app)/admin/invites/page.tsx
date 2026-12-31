import type { Metadata } from "next";
import { Suspense } from "react";
import { InviteBatchForm } from "@/components/invite-batch";
import { requireAdmin } from "@/lib/admin/session";
import { INVITE_BATCH_DAYS } from "@/lib/config";

export const metadata: Metadata = { title: "Invites" };

// The admins' screen for making a batch of invite links for the beta (#18).
// To anyone who is not an admin this address has nothing at it: proxy.ts turns them away first, and
// requireAdmin() below is the check that counts.
export default function InvitesPage() {
  return (
    <Suspense fallback={null}>
      <Invites />
    </Suspense>
  );
}

async function Invites() {
  await requireAdmin();

  return (
    <main className="mx-auto w-full max-w-[760px] flex-1 px-4 pt-9 pb-16">
      <h1 className="text-4xl leading-tight font-bold tracking-tight">Invites</h1>
      <p className="mt-4 max-w-[52ch] text-soft">Each link works once, and expires after {INVITE_BATCH_DAYS} days.</p>
      <InviteBatchForm />
    </main>
  );
}
