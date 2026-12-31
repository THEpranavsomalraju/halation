import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMITS } from "@/lib/config";
import { addAccount, testDatabase, type TestDatabase } from "@/lib/db/test-database";
import { INVITE_PROBLEMS } from "@/lib/invites/wire";
import { countAgain } from "@/lib/limits";
import { fillLimit } from "@/lib/limits/test-limits";
import { POST } from "./route";

// POST /invites/redeem, against a real Postgres with our real migrations in it. Only the sign-in is made up.
// Everyone is made up. Mara is a member, and Tess and Olga are new.

const test = vi.hoisted(() => ({ configured: true, signedInAs: null as string | null }) as {
  database: TestDatabase | null;
  configured: boolean;
  signedInAs: string | null;
});

vi.mock("@/lib/db", async (original) => ({
  ...(await original<typeof import("@/lib/db")>()),
  databaseConfigured: () => test.configured,
  getDatabase: () => {
    if (!test.database) throw new Error("connect ECONNREFUSED 10.0.0.7:5432");
    return test.database;
  },
}));
vi.mock("@/lib/supabase/env", () => ({ supabaseConfigured: true }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const user = test.signedInAs && { id: test.signedInAs };
    return { auth: { getUser: async () => ({ data: { user }, error: null }) } };
  },
}));

const TESS = "11111111-1111-4111-8111-111111111111";
const MARA = "22222222-2222-4222-8222-222222222222";
const OLGA = "33333333-3333-4333-8333-333333333333";
const CODE = "ABCDEFGH2345";
const OTHER = "ZYXWVUTS9876";

let database: TestDatabase;
const sql = async <Row = Record<string, unknown>>(query: string, values: unknown[] = []) =>
  (await database.$client.query<Row>(query, values)).rows;

const send = (body: unknown) =>
  POST(new Request("http://localhost/api/v1/invites/redeem", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

/** Sends a code as a person, and gives the status with what was answered. */
async function sendAs(person: string, code: string) {
  test.signedInAs = person;
  const response = await send({ code });
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  return [response.status, await response.json()];
}

const usedBy = async (code: string) =>
  (await sql<{ used_by: string | null }>("select used_by from invites where code = $1 and used_at is not null", [code])).map((row) => row.used_by);

beforeAll(async () => {
  database = await testDatabase();
});

beforeEach(async () => {
  Object.assign(test, { database, configured: true, signedInAs: TESS });
  countAgain();
  await sql("delete from rate_limits");
  await sql("delete from invites");
  await sql("delete from auth.users");
  for (const person of [TESS, MARA, OLGA]) await addAccount(database, person);
  await sql("insert into profiles (id, username) values ($1, 'mara')", [MARA]);
  await sql("insert into invites (code, created_by) values ($1, $3), ($2, $3)", [CODE, OTHER, MARA]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /invites/redeem", () => {
  it("lets one person in with a code, and refuses the next", async () => {
    expect(await sendAs(TESS, CODE)).toEqual([200, { result: "joined" }]);
    expect(await sendAs(OLGA, CODE)).toEqual([409, { error: INVITE_PROBLEMS.used }]);
    expect(await usedBy(CODE)).toEqual([TESS]);
  });

  it("answers the same person twice, and does not spend a second code of theirs or a member's", async () => {
    await sendAs(TESS, CODE);
    expect(await sendAs(TESS, CODE)).toEqual([200, { result: "already-in" }]);
    expect(await sendAs(TESS, OTHER)).toEqual([200, { result: "already-in" }]);
    expect(await sendAs(MARA, OTHER)).toEqual([200, { result: "already-in" }]);
    expect(await usedBy(OTHER)).toEqual([]);
  });

  it("refuses a code that has expired, and one that nobody made", async () => {
    await sql("update invites set expires_at = now() - interval '1 second' where code = $1", [CODE]);
    expect(await sendAs(TESS, CODE)).toEqual([409, { error: INVITE_PROBLEMS.expired }]);
    expect(await sendAs(TESS, "NNNNNNNNNNNN")).toEqual([404, { error: INVITE_PROBLEMS.unknown }]);
    expect(await usedBy(CODE)).toEqual([]);
  });

  it("reads small letters, spaces and dashes", async () => {
    expect(await sendAs(TESS, " abcd-efgh 2345 ")).toEqual([200, { result: "joined" }]);
    expect(await usedBy(CODE)).toEqual([TESS]);
  });

  it("keeps a code used after the person who used it deletes their account", async () => {
    await sendAs(TESS, CODE);
    await sql("delete from auth.users where id = $1", [TESS]);
    expect(await sendAs(OLGA, CODE)).toEqual([409, { error: INVITE_PROBLEMS.used }]);
  });

  it("refuses a person who is not signed in, and uses nothing up", async () => {
    test.signedInAs = null;
    const response = await send({ code: CODE });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Sign in first." });
    expect(await usedBy(CODE)).toEqual([]);
    expect(await sql("select name from rate_limits")).toEqual([]);
  });

  it("takes who is joining from the sign-in, never from what was sent", async () => {
    for (const extra of [{ userId: OLGA }, { user_id: OLGA }, { usedBy: OLGA }, { id: TESS }]) {
      const response = await send({ code: CODE, ...extra });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Check what you sent." });
    }
    expect(await usedBy(CODE)).toEqual([]);
    await send({ code: CODE });
    expect(await usedBy(CODE)).toEqual([TESS]);
  });

  it("refuses anything that is not a code", async () => {
    for (const body of ["not json", null, [], CODE]) {
      const response = await send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toEqual({ error: "Check what you sent." });
    }
    for (const code of [undefined, 7, "", "SHORT", `${CODE}A`, "ABCDEFGH234O", "%".repeat(12), "A".repeat(5000)]) {
      const response = await send({ code });
      expect(response.status, String(code)).toBe(400);
      expect(await response.json()).toEqual({ error: INVITE_PROBLEMS.unknown });
    }
  });

  it("refuses a person over the limit on trying codes, and nobody else", async () => {
    await fillLimit(database, "invite-try", TESS, 1);
    expect((await sendAs(TESS, "NNNNNNNNNNNN"))[0]).toBe(404);
    const response = await send({ code: CODE });
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeLessThanOrEqual(RATE_LIMITS["invite-try"].seconds);
    expect(await usedBy(CODE)).toEqual([]);
    expect(await sendAs(OLGA, CODE)).toEqual([200, { result: "joined" }]);
  });

  it("still lets a person in when only the counts cannot be kept", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await sql("alter table rate_limits rename to away");
    try {
      expect(await sendAs(TESS, CODE)).toEqual([200, { result: "joined" }]);
    } finally {
      await sql("alter table away rename to rate_limits");
    }
  });

  it("gives an honest error when the database fails, and never writes the code to the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await sql("alter table invites rename to away");
    try {
      expect(await sendAs(TESS, CODE)).toEqual([503, { error: "The site didn’t answer. Nothing was changed. Try again." }]);
    } finally {
      await sql("alter table away rename to invites");
    }
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain(CODE);
  });

  it("says so on a copy of the site with no database", async () => {
    test.configured = false;
    expect(await sendAs(TESS, CODE)).toEqual([503, { error: "This copy has no invites." }]);
  });
});
