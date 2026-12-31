import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNED_IN_AS_HEADER, SIGNED_IN_AS_SOMEONE_ELSE } from "@/lib/api/signed-in-as";
import { RATE_LIMITS } from "@/lib/config";
import { addAccount, testDatabase, type TestDatabase } from "@/lib/db/test-database";
import { inviteCodeSchema, newInviteAnswerSchema } from "@/lib/invites/wire";
import { countAgain } from "@/lib/limits";
import { fillLimit } from "@/lib/limits/test-limits";
import { POST } from "./route";

// POST /invites, against a real Postgres with our real migrations in it. Only the sign-in is made up. Mara and
// Olga are members. The new person signed in and has no username yet. Everyone is made up.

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

const MARA = "22222222-2222-4222-8222-222222222222";
const OLGA = "33333333-3333-4333-8333-333333333333";
const NEW = "44444444-4444-4444-8444-444444444444";

let database: TestDatabase;
const sql = async <Row = Record<string, unknown>>(query: string, values: unknown[] = []) =>
  (await database.$client.query<Row>(query, values)).rows;

/** Presses the button on a page made for `person`, who is whoever is signed in unless a test says otherwise. */
const press = ({ person = test.signedInAs, body }: { person?: string | null; body?: string } = {}) =>
  POST(new Request("http://localhost/api/v1/invites", { method: "POST", headers: person ? { [SIGNED_IN_AS_HEADER]: person } : {}, body }));

type Row = { code: string; created_by: string; used_by: string | null; used_at: string | null; expires_at: string | null };
const saved = () => sql<Row>("select code, created_by, used_by, used_at, expires_at from invites order by code");
const codeOf = async (response: Response) => newInviteAnswerSchema.parse(await response.json()).invite.code;

beforeAll(async () => {
  database = await testDatabase();
  for (const person of [MARA, OLGA, NEW]) await addAccount(database, person);
});

beforeEach(async () => {
  Object.assign(test, { database, configured: true, signedInAs: MARA });
  countAgain();
  await sql("delete from rate_limits");
  await sql("delete from invites");
  await sql("delete from profiles");
  await sql("insert into profiles (id, username) values ($1, 'mara'), ($2, 'olga')", [MARA, OLGA]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /invites", () => {
  it("refuses a person who is not signed in, and makes nothing", async () => {
    test.signedInAs = null;
    const response = await press({ person: MARA });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Sign in first." });
    expect(await saved()).toEqual([]);
  });

  it("makes an invite from the person signed in, unused and with no last day, and answers with its code alone", async () => {
    const response = await press();
    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");

    const answer = await response.json();
    const [row, ...others] = await saved();
    expect(others).toEqual([]);
    expect(row).toEqual({ code: row.code, created_by: MARA, used_by: null, used_at: null, expires_at: null });
    expect(answer).toEqual({ invite: { code: row.code } });
    // A code the link can carry: read back, it is the same one.
    expect(inviteCodeSchema.parse(row.code)).toBe(row.code);
  });

  it("makes a new one with every press", async () => {
    const codes = [await codeOf(await press()), await codeOf(await press()), await codeOf(await press())];
    expect(new Set(codes).size).toBe(3);
    expect((await saved()).map((row) => row.code)).toEqual([...codes].sort());
  });

  it("takes who is inviting from the sign-in, and never reads a body", async () => {
    for (const body of [JSON.stringify({ userId: OLGA, createdBy: OLGA, code: "AAAAAAAAAAAA", count: 9 }), "not json", ""]) {
      expect((await press({ body })).status, body).toBe(201);
    }
    const rows = await saved();
    expect(rows.map((row) => row.created_by)).toEqual([MARA, MARA, MARA]);
    expect(rows.map((row) => row.code)).not.toContain("AAAAAAAAAAAA");
  });

  it("makes nothing from a page that still shows another account, or from a request that does not say", async () => {
    const other = await press({ person: OLGA });
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({ error: SIGNED_IN_AS_SOMEONE_ELSE });
    const unsaid = await press({ person: null });
    expect(unsaid.status).toBe(400);
    expect(await unsaid.json()).toEqual({ error: "Check what you sent." });
    expect(await saved()).toEqual([]);
  });

  it("makes nothing for a person with no username, who could otherwise let themselves in", async () => {
    test.signedInAs = NEW;
    // With no row of their own, and with one that has no username.
    for (let time = 0; time < 2; time++) {
      const response = await press();
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "Choose a username first." });
      await sql("insert into profiles (id) values ($1) on conflict do nothing", [NEW]);
    }
    expect(await saved()).toEqual([]);
  });

  it("gives an honest error when the database does not answer", async () => {
    const serverLog = vi.spyOn(console, "error").mockImplementation(() => {});
    test.database = null;
    const response = await press();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "The site didn’t answer. Nothing was changed. Try again." });
    expect(serverLog).toHaveBeenCalled();
  });

  it("says so on a copy of the site with no database", async () => {
    test.configured = false;
    const response = await press();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "This copy has nowhere to keep invites yet." });
  });

  it("stops at the limit, says when to try again, and does not hold another person back", async () => {
    await fillLimit(database, "invites-write", MARA, 1);
    expect((await press()).status).toBe(201);

    const response = await press();
    expect(response.status).toBe(429);
    const wait = Number(response.headers.get("Retry-After"));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(RATE_LIMITS["invites-write"].seconds);
    expect(await response.json()).toEqual({ error: expect.stringMatching(/^That’s too many in a short time\. Try again in /) });
    expect(await saved()).toHaveLength(1);

    test.signedInAs = OLGA;
    expect((await press()).status).toBe(201);
  });
});
