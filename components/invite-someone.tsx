"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/button";
import { quietLink } from "@/components/profile-parts";
import { ask, refusal } from "@/lib/api/ask";
import { invitePath, newInviteAnswerSchema } from "@/lib/invites/wire";

const NO_LINK = "The link didn’t arrive. Try again.";
const NO_LINK_NO_ANSWER = "The link didn’t arrive. Check your connection and try again.";

/** The new link, and what became of copying or sharing it. */
type Shown = { link: string; copied: boolean; problem: string | null };

/**
 * "Invite someone" on the People page (#18): a press makes a new link, which lets one person in. A member can
 * make as many as they like, so nothing here counts them.
 *
 * Making the link and copying it are two presses. Safari only lets a page copy or share during a press itself,
 * and by the time the server has answered the press is over.
 *
 * `account` is the signed-in person's id, as the server gave it. It goes back with each press (see SIGNED_IN_AS_HEADER).
 */
export function InviteSomeone({ account }: { account: string }) {
  const [making, setMaking] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  // Why the last press made no link.
  const [refused, setRefused] = useState<string | null>(null);
  // Only the browser knows whether it can share, so the server and the first paint leave "Share" out.
  const shares = useSyncExternalStore(noChanges, canShare, () => false);

  async function make() {
    if (making) return;
    setMaking(true);
    setRefused(null);
    // The link before this one goes at once, so it is never taken for the new one and sent to a second person.
    setShown(null);
    const answer = await ask("POST", "/api/v1/invites", { person: account });
    setMaking(false);
    if (!answer.answered) return setRefused(NO_LINK_NO_ANSWER);
    const made = newInviteAnswerSchema.safeParse(answer.body);
    if (!answer.ok || !made.success) return setRefused(refusal(answer.body) ?? NO_LINK);
    setShown({ link: new URL(invitePath(made.data.invite.code), window.location.origin).href, copied: false, problem: null });
  }

  /** Says what became of a link, unless another one has taken its place since. */
  function say(link: string, outcome: Omit<Shown, "link">) {
    setShown((now) => (now?.link === link ? { link, ...outcome } : now));
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      say(link, { copied: true, problem: null });
    } catch {
      say(link, { copied: false, problem: "The link didn’t copy. Select it and copy it yourself." });
    }
  }

  async function share(link: string) {
    try {
      await navigator.share({ url: link });
      say(link, { copied: false, problem: null });
    } catch (error) {
      // Closing the share sheet without choosing anything is not a failure.
      const cancelled = error instanceof DOMException && error.name === "AbortError";
      say(link, { copied: false, problem: cancelled ? null : "The link didn’t share. Copy it instead." });
    }
  }

  const problem = refused ?? shown?.problem;

  return (
    // Far enough under the link above it that the two places to press, each 44 pixels tall, do not meet.
    <div className="mt-5 lg:shrink-0">
      {/* Not disabled while a link is made: a disabled button loses the keyboard's place. A press then does nothing. */}
      <button type="button" onClick={make} aria-disabled={making} className={`${quietLink} aria-disabled:cursor-default aria-disabled:opacity-40`}>
        Invite someone
      </button>
      {shown && (
        <div className="mt-4 max-w-[52ch]">
          {/* Whole and never cut short, and one press and hold selects all of it. */}
          <p className="wrap-anywhere select-all">{shown.link}</p>
          <p className="mt-1.5 text-sm text-soft">This link works once. Press “Invite someone” again for the next person.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="quiet" onClick={() => copy(shown.link)}>
              Copy link
            </Button>
            {shares && (
              <Button variant="quiet" onClick={() => share(shown.link)}>
                Share
              </Button>
            )}
          </div>
        </div>
      )}
      {/* The link is on the screen, so only a screen reader is told that it came. */}
      <p role="status" className="mt-2 text-sm text-soft empty:hidden">
        {making && "Making a link"}
        {shown && !shown.copied && !shown.problem && <span className="sr-only">Your link is ready</span>}
        {shown?.copied && "Link copied"}
      </p>
      {problem && (
        <p role="alert" className="mt-2 max-w-[52ch] text-sm text-soft">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Whether a browser can share never changes while the page is open, so there is nothing to listen for. */
function noChanges() {
  return () => {};
}

function canShare(): boolean {
  return typeof navigator.share === "function";
}
