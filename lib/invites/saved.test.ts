import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { INVITE_BATCH_DAYS, INVITE_BATCH_MAX } from "@/lib/config";
import { addAccount, testDatabase, type TestDatabase } from "@/lib/db/test-database";
import { inviteStanding, makeInvite, makeInviteBatch, redeemInvite } from "./saved";
import { inviteCodeSchema } from "./wire";

// Invites, against a real Postgres with our real migrations in it. It has one connection, so nothing here happens at
// the same moment: race.test.ts is for that. Everyone is made up. Mara is a member, and Tess and Olga are new.

const test = vi.hoisted(() => ({}) as { database: TestDatabase });
vi.mock("@/lib/db", async (original) => ({
  ...(await original<typeof import("@/lib/db")>()),
  getDatabase: () => test.database,
}));

const TESS = "11111111-1111-4111-8111-111111111111";
const MARA = "22222222-2222-4222-8222-222222222222";
const OLGA = "33333333-3333-4333-8333-333333333333";
const CODE = "ABCDEFGH2345";
const OTHER = "ZYXWVUTS9876";
const NOBODYS = "NNNNNNNNNNNN";

const sql = async <Row = Record<string, unknown>>(query: string, values: unknown[] = []) =>
  (await test.database.$client.query<Row>(query, values)).rows;

/** Puts an invite from Mara in the table. `expires` is an interval from now, such as "-1 second". */
const addInvite = (code: string, expires: string | null = null) =>
  sql("insert into invites (code, created_by, expires_at) values ($1, $2, now() + $3::interval)", [code, MARA, expires]);
const invite = async (code: string) =>
  (await sql("select used_by, used_at is not null as used from invites where code = $1", [code]))[0];
const UNUSED = { used_by: null, used: false };

beforeAll(async () => {
  test.database = await testDatabase();
});

beforeEach(async () => {
  await sql("delete from invites");
  await sql("delete from auth.users");
  for (const person of [TESS, MARA, OLGA]) await addAccount(test.database, person);
  await sql("insert into profiles (id, username) values ($1, 'mara')", [MARA]);
});

describe("using a code", () => {
  it("works once, and makes the row of a person who has opened no page yet", async () => {
    await addInvite(CODE);
    expect(await redeemInvite(TESS, CODE)).toBe("joined");
    expect(await invite(CODE)).toEqual({ used_by: TESS, used: true });
    expect(await sql("select username from profiles where id = $1", [TESS])).toEqual([{ username: null }]);

    expect(await redeemInvite(OLGA, CODE)).toBe("used");
    expect(await invite(CODE)).toEqual({ used_by: TESS, used: true });
  });

  it("lets a person who used one try again, and spends no second code", async () => {
    await addInvite(CODE);
    await addInvite(OTHER);
    expect(await redeemInvite(TESS, CODE)).toBe("joined");
    expect(await redeemInvite(TESS, CODE)).toBe("already-in");
    expect(await redeemInvite(TESS, OTHER)).toBe("already-in");
    expect(await redeemInvite(TESS, NOBODYS)).toBe("already-in");
    expect(await invite(OTHER)).toEqual(UNUSED);
  });

  it("leaves a member's code alone", async () => {
    await addInvite(CODE);
    expect(await redeemInvite(MARA, CODE)).toBe("already-in");
    expect(await invite(CODE)).toEqual(UNUSED);
    expect(await redeemInvite(TESS, CODE)).toBe("joined");
  });

  it("works until the moment it expires, and not after", async () => {
    await addInvite(CODE, "1 minute");
    await addInvite(OTHER, "-1 second");
    expect(await redeemInvite(TESS, OTHER)).toBe("expired");
    expect(await invite(OTHER)).toEqual(UNUSED);
    expect(await redeemInvite(TESS, CODE)).toBe("joined");
  });

  it("says so when there is no such code, and the person may try another", async () => {
    await addInvite(CODE);
    expect(await redeemInvite(TESS, NOBODYS)).toBe("unknown");
    expect(await redeemInvite(TESS, CODE)).toBe("joined");
  });

  it("stays used after the person who used it deletes their account", async () => {
    await addInvite(CODE);
    await redeemInvite(TESS, CODE);
    await sql("delete from auth.users where id = $1", [TESS]);
    expect(await invite(CODE)).toEqual({ used_by: null, used: true });
    expect(await redeemInvite(OLGA, CODE)).toBe("used");
    expect(await inviteStanding(CODE)).toBe("used");
  });

  it("still works after the person who made it deletes their account", async () => {
    await addInvite(CODE);
    await sql("delete from auth.users where id = $1", [MARA]);
    expect(await redeemInvite(TESS, CODE)).toBe("joined");
  });
});

describe("how a code stands", () => {
  it("is open, used, expired or unknown, and asking changes nothing", async () => {
    await addInvite(CODE);
    await addInvite(OTHER, "-1 second");
    const before = await sql("select * from invites order by code");
    expect(await inviteStanding(CODE)).toBe("open");
    expect(await inviteStanding(OTHER)).toBe("expired");
    expect(await inviteStanding(NOBODYS)).toBe("unknown");
    expect(await sql("select * from invites order by code")).toEqual(before);

    await redeemInvite(TESS, CODE);
    expect(await inviteStanding(CODE)).toBe("used");
  });

  it("is used when it is both used and expired", async () => {
    await addInvite(CODE, "1 minute");
    await redeemInvite(TESS, CODE);
    await sql("update invites set expires_at = now() - interval '1 second'");
    expect(await inviteStanding(CODE)).toBe("used");
    expect(await redeemInvite(OLGA, CODE)).toBe("used");
  });
});

describe("making invites", () => {
  it("gives a new code each time, from the person, that works and never expires", async () => {
    const codes = [await makeInvite(MARA), await makeInvite(MARA)];
    expect(new Set(codes).size).toBe(2);
    for (const code of codes) expect(inviteCodeSchema.parse(code)).toBe(code);
    expect(await sql("select created_by, used_at, expires_at from invites")).toEqual(
      codes.map(() => ({ created_by: MARA, used_at: null, expires_at: null })),
    );
    expect(await redeemInvite(TESS, codes[0])).toBe("joined");
  });

  it("makes the row of a person who has opened no page yet", async () => {
    await makeInvite(TESS);
    expect(await sql("select created_by from invites")).toEqual([{ created_by: TESS }]);
    await makeInviteBatch(OLGA, 1);
    expect(await sql("select id from profiles where id = $1", [OLGA])).toEqual([{ id: OLGA }]);
  });

  it(`makes a batch of ${INVITE_BATCH_MAX} that expire together`, async () => {
    const { codes, expiresAt } = await makeInviteBatch(MARA, INVITE_BATCH_MAX);
    expect(new Set(codes).size).toBe(INVITE_BATCH_MAX);
    for (const code of codes) expect(inviteCodeSchema.parse(code)).toBe(code);

    const rows = await sql<{ code: string; created_by: string; expires_at: Date }>("select code, created_by, expires_at from invites");
    expect(rows.map(({ code }) => code).sort()).toEqual([...codes].sort());
    expect(new Set(rows.map(({ created_by }) => created_by))).toEqual(new Set([MARA]));
    expect(new Set(rows.map(({ expires_at }) => expires_at.toISOString()))).toEqual(new Set([expiresAt]));

    const [{ days }] = await sql<{ days: number }>("select round(extract(epoch from $1::timestamptz - now()) / 86400)::int as days", [expiresAt]);
    expect(days).toBe(INVITE_BATCH_DAYS);
    expect(await redeemInvite(TESS, codes[0])).toBe("joined");
  });
});
