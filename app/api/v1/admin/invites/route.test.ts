import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { INVITE_BATCH_DAYS, INVITE_BATCH_MAX } from "@/lib/config";
import { addAccount, testDatabase, type TestDatabase } from "@/lib/db/test-database";
import { inviteBatchAnswerSchema, inviteCodeSchema } from "@/lib/invites/wire";
import { countAgain } from "@/lib/limits";
import { fillLimit } from "@/lib/limits/test-limits";
import { POST } from "./route";

// The admins' batch of invites, against a real Postgres with our real migrations in it. Only the sign-in is made
// up. Ada is the admin. Tess is a member, and may not know this route is here.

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
// The admin routes wait for a real request before they do anything. A test has none.
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/supabase/env", () => ({ supabaseConfigured: true }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const user = test.signedInAs && { id: test.signedInAs };
    return { auth: { getUser: async () => ({ data: { user }, error: null }) } };
  },
}));

const TESS = "11111111-1111-4111-8111-111111111111";
const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
/** What Next throws for notFound(), which it answers with a 404. */
const NO_SUCH_ROUTE = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };
const DAY_MS = 24 * 60 * 60 * 1000;

let database: TestDatabase;
const sql = async <Row = Record<string, unknown>>(query: string, values: unknown[] = []) =>
  (await database.$client.query<Row>(query, values)).rows;

const send = (body: unknown) =>
  POST(new Request("http://localhost/api/v1/admin/invites", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const saved = () => sql<{ code: string; created_by: string; used_by: string | null; expires_at: Date }>("select code, created_by, used_by, expires_at from invites order by code");

beforeAll(async () => {
  database = await testDatabase();
  for (const person of [TESS, ADA]) await addAccount(database, person);
});

beforeEach(async () => {
  Object.assign(test, { database, configured: true, signedInAs: ADA });
  vi.stubEnv("ADMIN_USER_IDS", ADA);
  vi.spyOn(console, "info").mockImplementation(() => {});
  countAgain();
  await sql("delete from rate_limits");
  await sql("delete from invites");
  await sql("delete from profiles");
  await sql("insert into profiles (id, username) values ($1, 'tess'), ($2, 'ada')", [TESS, ADA]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /admin/invites", () => {
  it.each([
    ["a signed-in person who is not an admin", () => void (test.signedInAs = TESS)],
    ["a person who is not signed in", () => void (test.signedInAs = null)],
    ["anyone, when ADMIN_USER_IDS is empty", () => vi.stubEnv("ADMIN_USER_IDS", "")],
  ])("%s gets a 404, and nothing is made", async (_, become) => {
    become();
    await expect(send({ count: 2 })).rejects.toMatchObject(NO_SUCH_ROUTE);
    expect(await saved()).toEqual([]);
    expect(console.info).not.toHaveBeenCalled();
  });

  it(`makes as many as were asked for, all from the admin, which expire together in ${INVITE_BATCH_DAYS} days`, async () => {
    const before = Date.now();
    const response = await send({ count: 3 });
    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");

    const answer = inviteBatchAnswerSchema.parse(await response.json());
    const codes = answer.invites.map((invite) => invite.code);
    expect(new Set(codes).size).toBe(3);
    for (const code of codes) expect(inviteCodeSchema.parse(code)).toBe(code);
    // The screen reads the day from the front of it.
    expect(new Date(answer.expiresAt).toISOString()).toBe(answer.expiresAt);
    const lasts = Date.parse(answer.expiresAt) - before;
    expect(Math.round(lasts / DAY_MS)).toBe(INVITE_BATCH_DAYS);

    const rows = await saved();
    expect(rows.map((row) => row.code)).toEqual([...codes].sort());
    for (const row of rows) {
      expect(row).toMatchObject({ created_by: ADA, used_by: null });
      expect(new Date(row.expires_at).toISOString()).toBe(answer.expiresAt);
    }
  });

  it("makes other codes the next time", async () => {
    const first = inviteBatchAnswerSchema.parse(await (await send({ count: 2 })).json());
    const second = inviteBatchAnswerSchema.parse(await (await send({ count: 2 })).json());
    expect(new Set([...first.invites, ...second.invites].map((invite) => invite.code)).size).toBe(4);
  });

  it(`takes 1 and ${INVITE_BATCH_MAX}, and refuses any other count`, async () => {
    for (const count of [0, -1, 1.5, INVITE_BATCH_MAX + 1, "3", null]) {
      const response = await send({ count });
      expect(response.status, String(count)).toBe(400);
      expect(await response.json()).toEqual({ error: `Choose a number from 1 to ${INVITE_BATCH_MAX}.` });
    }
    for (const body of ["not json", null, [], { count: 2, createdBy: TESS }]) {
      const response = await send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toEqual({ error: "Check what you sent." });
    }
    expect(await saved()).toEqual([]);
    expect(console.info).not.toHaveBeenCalled();

    expect((await send({ count: 1 })).status).toBe(201);
    expect((await send({ count: INVITE_BATCH_MAX })).status).toBe(201);
    expect(await saved()).toHaveLength(1 + INVITE_BATCH_MAX);
  });

  it("writes down who made them and how many, and never a code", async () => {
    const { invites } = inviteBatchAnswerSchema.parse(await (await send({ count: 2 })).json());
    const lines = vi.mocked(console.info).mock.calls.map((call) => call.join(" "));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0].replace("Admin action: ", ""))).toEqual({ at: expect.any(String), admin: ADA, action: "make-invites", count: 2 });
    for (const { code } of invites) expect(lines[0]).not.toContain(code);
  });

  it("makes nothing over the admins' limit", async () => {
    await fillLimit(database, "admin", ADA);
    expect((await send({ count: 2 })).status).toBe(429);
    expect(await saved()).toEqual([]);
  });

  it("gives an honest error, and writes no line, when the database does not answer or there is none", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    test.database = null;
    const failed = await send({ count: 2 });
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: "The site didn’t answer. Nothing was changed. Try again." });
    test.configured = false;
    expect((await send({ count: 2 })).status).toBe(503);
    expect(console.info).not.toHaveBeenCalled();
  });
});
