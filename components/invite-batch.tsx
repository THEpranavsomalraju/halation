"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/field";
import { ask, refusal } from "@/lib/api/ask";
import { INVITE_BATCH_MAX } from "@/lib/config";
import { formatFullDate } from "@/lib/format";
import { inviteBatchAnswerSchema, invitePath, newInviteBatchSchema } from "@/lib/invites/wire";

const NO_LINKS = "The links didn’t arrive. Try again.";
const NO_LINKS_NO_ANSWER = "The links didn’t arrive. Check your connection and try again.";

type Batch = { links: string[]; expiresAt: string };

/**
 * Where an admin makes a batch of invites (#18). No route reads the codes back, so every batch made since the page
 * opened stays on it, the newest first: making a second one never takes away links that were not copied yet.
 */
export function InviteBatchForm() {
  const [typed, setTyped] = useState("");
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const fieldId = useId();
  const problemId = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (making) return;
    // The server checks it again. An empty field counts as 0, which is refused with the same line.
    const wanted = newInviteBatchSchema.safeParse({ count: Number(typed) });
    if (!wanted.success) return setProblem(wanted.error.issues[0].message);

    setMaking(true);
    setProblem(null);
    const answer = await ask("POST", "/api/v1/admin/invites", { body: wanted.data });
    setMaking(false);
    if (!answer.answered) return setProblem(NO_LINKS_NO_ANSWER);
    const made = inviteBatchAnswerSchema.safeParse(answer.body);
    if (!answer.ok || !made.success) return setProblem(refusal(answer.body) ?? NO_LINKS);
    const links = made.data.invites.map(({ code }) => new URL(invitePath(code), window.location.origin).href);
    setBatches((before) => [{ links, expiresAt: made.data.expiresAt }, ...before]);
  }

  return (
    <>
      {/* noValidate: a wrong number gets our own line, and not the browser's. */}
      <form onSubmit={submit} noValidate className="mt-7">
        <label htmlFor={fieldId} className="text-sm font-semibold">
          How many, from 1 to {INVITE_BATCH_MAX}
        </label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <TextInput
            id={fieldId}
            type="number"
            inputMode="numeric"
            min={1}
            max={INVITE_BATCH_MAX}
            step={1}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            aria-invalid={problem !== null}
            aria-describedby={problem ? problemId : undefined}
            className="w-28!"
          />
          {/* Not disabled while the links are made: a disabled button loses the keyboard's place. */}
          <Button type="submit" aria-disabled={making} className="aria-disabled:cursor-default aria-disabled:opacity-40">
            Make links
          </Button>
        </div>
      </form>
      {problem && (
        <p id={problemId} role="alert" className="mt-3 text-sm text-soft">
          {problem}
        </p>
      )}
      <p role="status" className="mt-3 text-sm text-soft empty:hidden">
        {making && "Making the links"}
        {!making && !problem && batches.length > 0 && <span className="sr-only">The links are ready</span>}
      </p>
      {batches.map((batch) => (
        <NewLinks key={batch.links[0]} batch={batch} />
      ))}
    </>
  );
}

/** One batch as it was made: the day it expires, "Copy all", and its links, one on each line. */
function NewLinks({ batch }: { batch: Batch }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const headingId = useId();

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(batch.links.join("\n"));
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  return (
    <section aria-labelledby={headingId} className="mt-7 border-t border-line pt-6">
      <h2 id={headingId} className="text-xl leading-[1.3] font-semibold tracking-[-0.01em]">
        Expires {formatFullDate(batch.expiresAt.slice(0, 10))}
      </h2>
      <p className="mt-1.5 max-w-[52ch] text-soft">These links are shown this once. Copy them before you leave this page.</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="quiet" onClick={copyAll}>
          Copy all
        </Button>
        <p role="status" className="text-sm text-soft empty:hidden">
          {copied === "yes" && "Links copied"}
        </p>
      </div>
      {copied === "no" && (
        <p role="alert" className="mt-2 text-sm text-soft">
          The links didn’t copy. Select them and copy them yourself.
        </p>
      )}
      <ul className="mt-4 space-y-2 text-sm">
        {batch.links.map((link) => (
          <li key={link} className="wrap-anywhere">
            {link}
          </li>
        ))}
      </ul>
    </section>
  );
}
