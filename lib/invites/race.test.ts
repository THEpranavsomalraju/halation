import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDatabase } from "@/lib/db";
import { redeemInvite } from "./saved";

// Many requests for one invite at the same moment. This needs a full Postgres with many connections: the small one
// the other tests use has one, so there each request waits for the one before it and any code would pass.
// "npm run db:test" starts one and sets TEST_DATABASE_URL. Without it, as in "npm run check", these are skipped.
const address = process.env.TEST_DATABASE_URL;

// One copy of the server opens a few connections. The live site runs many copies, so here one opens as many as they would.
const CONNECTIONS = vi.hoisted(() => 12);
vi.mock("@/lib/config", async (original) => ({
  ...(await original<typeof import("@/lib/config")>()),
  DATABASE_MAX_CONNECTIONS: CONNECTIONS,
}));

const ROUNDS = 25;

describe.skipIf(!address)("an invite, when many requests arrive at the same moment", () => {
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", address!);
    // Opens every connection first, so that no request of the first round is late because it had to connect.
    const { $client } = getDatabase();
    const pids = await Promise.all(Array.from({ length: CONNECTIONS }, () => $client`select pg_backend_pid() as pid, pg_sleep(0.2)`));
    expect(new Set(pids.map(([{ pid }]) => pid)).size).toBe(CONNECTIONS);
  });

  afterAll(async () => {
    await getDatabase().$client.end();
    vi.unstubAllEnvs();
  });

  /** New accounts, as Supabase makes them when people sign up. */
  async function people(count: number): Promise<string[]> {
    const made = await getDatabase().$client`insert into auth.users (id) select gen_random_uuid() from generate_series(1, ${count}) returning id`;
    return made.map(({ id }) => id);
  }

  async function addInvites(codes: string[]): Promise<void> {
    await getDatabase().$client`insert into invites (code) select unnest(${codes}::text[])`;
  }

  const codeOf = (round: number, n = 0) => `RACE-${round}-${n}`;

  it("lets exactly one of many people in, and tells the rest it was used", { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const code = codeOf(round);
      await addInvites([code]);
      const racers = await people(CONNECTIONS);

      const outcomes = await Promise.all(racers.map((id) => redeemInvite(id, code)));
      const winners = racers.filter((_, n) => outcomes[n] === "joined");
      expect(winners, `round ${round}`).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome === "used"), `round ${round}`).toHaveLength(CONNECTIONS - 1);
      // The one who was told they are in is the one the database kept.
      expect(await getDatabase().$client`select used_by from invites where code = ${code}`).toEqual([{ used_by: winners[0] }]);
    }
  });

  it("spends one code of a person who sends many", { timeout: 60_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const [person] = await people(1);
      // With no row yet, the requests already wait for each other to make it. A person who has opened a page has one.
      await getDatabase().$client`insert into profiles (id) values (${person})`;
      const codes = Array.from({ length: CONNECTIONS }, (_, n) => codeOf(round, n + 1));
      await addInvites(codes);

      const outcomes = await Promise.all(codes.map((code) => redeemInvite(person, code)));
      expect(outcomes.filter((outcome) => outcome === "joined"), `round ${round}`).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome === "already-in"), `round ${round}`).toHaveLength(CONNECTIONS - 1);
      expect(await getDatabase().$client`select code from invites where used_by = ${person}`).toHaveLength(1);
    }
  });
});
