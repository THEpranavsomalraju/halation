import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { Button } from "@/components/button";
import { tooManyLine } from "@/lib/api/answers";
import { sessionClaims } from "@/lib/auth/session";
import { APP_NAME } from "@/lib/config";
import { databaseConfigured, logDatabaseFailure } from "@/lib/db";
import { inviteStanding } from "@/lib/invites/saved";
import { INVITE_PROBLEMS, inviteCodeSchema } from "@/lib/invites/wire";
import { overLimit } from "@/lib/limits";
import { hasUsername } from "@/lib/profile/saved";
import { acceptInvite } from "./actions";

const title = `You’re invited to ${APP_NAME}`;
const description = "Log, rate and review films. No popularity contest, no ads.";

// What an app shows in place of the link. It is the same for every code, and says nothing about this one.
export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, siteName: APP_NAME, type: "website" },
  robots: { index: false, follow: false },
  // The address holds the code, so no other site is told it. Not "no-referrer": pressed before the scripts have
  // loaded, the button would then send its form with no origin, and Next refuses that.
  referrer: "same-origin",
};

const quietLink = "tap-room underline decoration-line underline-offset-4 hover:text-ink hover:decoration-ink";

/** What a member reads about an invite they open: often one they made. Unlike INVITE_PROBLEMS, they can make the next one. */
const FOR_A_MEMBER = {
  open: "This invite still works. Send the link to someone.",
  used: "This invite was already used. Make a new one on People.",
  expired: "This invite has expired. Make a new one on People.",
  unknown: "This invite doesn’t work. Make a new one on People.",
} as const;

type Params = PageProps<"/invite/[code]">["params"];

// Where an invite link leads (#18). It has the look of the join page.
//
// OPENING IT USES NOTHING UP. Apps such as iMessage open a link by themselves to draw a preview of it, so only the
// button does anything, and the code is used once the person has signed in (lib/auth/after-sign-in.ts).
export default function InvitePage({ params }: PageProps<"/invite/[code]">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-4 py-11">
      <p className="text-xl font-bold tracking-tight">{APP_NAME}</p>
      {/* The code, and who is asking, are only known per request. */}
      <Suspense fallback={<div className="min-h-40" />}>
        <Invite params={params} />
      </Suspense>
    </main>
  );
}

async function Invite({ params }: { params: Params }) {
  // Only a real visit is counted, never a page Next draws ahead of one.
  await connection();
  const claims = await sessionClaims();
  const wayOn = claims ? "Home" : `What ${APP_NAME} is`;

  const code = inviteCodeSchema.safeParse((await params).code);
  if (!code.success) return <Said line={INVITE_PROBLEMS.unknown} wayOn={wayOn} />;
  if (!databaseConfigured()) return <Said line="Invites aren’t set up on this copy." wayOn={wayOn} />;

  const wait = await overLimit("invite-try", null);
  if (wait !== null) return <Said line={tooManyLine(wait)} wayOn={wayOn} />;

  const found = await lookUp(code.data, claims?.sub);
  if (found === null) return <Said line="The site didn’t answer. Open the link again in a minute." wayOn={wayOn} />;

  const { standing, member } = found;
  if (member) {
    return (
      <Said line="You’re already in" wayOn={wayOn}>
        {FOR_A_MEMBER[standing]}
      </Said>
    );
  }
  if (standing !== "open") return <Said line={INVITE_PROBLEMS[standing]} wayOn={wayOn} />;

  return (
    <>
      <div>
        <Heading>You’re invited</Heading>
        <p className="mt-4 text-pretty text-soft">{APP_NAME} is a place to log, rate and review films. No popularity contest, no ads.</p>
      </div>
      <form action={acceptInvite} className="grid">
        <input type="hidden" name="code" value={code.data} />
        <Button type="submit" variant="accent">
          {claims ? "Continue" : "Create account"}
        </Button>
      </form>
    </>
  );
}

/** Whether the code would work, and whether the person asking has a username. Null when the database did not answer. */
async function lookUp(code: string, userId: string | undefined) {
  try {
    const [standing, member] = await Promise.all([inviteStanding(code), userId !== undefined && hasUsername(userId)]);
    return { standing, member };
  } catch (error) {
    logDatabaseFailure(error);
    return null;
  }
}

function Heading({ children }: { children: ReactNode }) {
  return <h1 className="text-3xl leading-tight font-bold tracking-tight text-balance">{children}</h1>;
}

/** The page when there is nothing to press: what is so, and a quiet way on to "/". */
function Said({ line, wayOn, children }: { line: string; wayOn: string; children?: ReactNode }) {
  return (
    <>
      <div>
        <Heading>{line}</Heading>
        {children && <p className="mt-4 text-pretty text-soft">{children}</p>}
      </div>
      <p className="text-sm text-soft">
        <Link href="/" className={quietLink}>
          {wayOn}
        </Link>
      </p>
    </>
  );
}
