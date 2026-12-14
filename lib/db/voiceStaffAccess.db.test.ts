// Staff phone PINs, voice sessions and logs (migration 20261215000100), on a
// local Postgres with every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const LUCAS = "00000000-0000-0000-0000-00000000e001";
const KATHY = "00000000-0000-0000-0000-00000000e002";
const PACKER = "00000000-0000-0000-0000-00000000e003";
const OFFICE = "00000000-0000-0000-0000-00000000e004";
const HASH = "scrypt$16384$c2FsdA==$aGFzaA==";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${LUCAS}'), ('${KATHY}'), ('${PACKER}'), ('${OFFICE}');
    insert into public.profiles (id, display_name, role) values
      ('${LUCAS}', 'Lucas Nelson', 'admin'), ('${KATHY}', 'Kathy Panner', 'admin'),
      ('${PACKER}', 'Pat Packer', 'packing'), ('${OFFICE}', 'Olive Office', 'office');
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

/** Run as a signed-in person, or as the server (service_role); returns the error message, or null. */
async function as(who: string, sql: string): Promise<string | null> {
  try {
    if (who === "service") await db.exec("set role service_role;");
    else await db.exec(`select set_config('request.jwt.claim.sub', '${who}', false); set role authenticated;`);
    await db.query(sql);
    return null;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
async function rows<T>(who: string, sql: string): Promise<T[]> {
  try {
    if (who === "service") await db.exec("set role service_role;");
    else await db.exec(`select set_config('request.jwt.claim.sub', '${who}', false); set role authenticated;`);
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

describe("staff phone PINs", () => {
  test("the server sets a PIN; the audit log says 'set', never the hash", async () => {
    expect(await as("service", `select public.voice_set_pin('${KATHY}', '${HASH}', '${LUCAS}')`)).toBeNull();
    const list = await rows<{ profile_id: string; pin_hash: string }>("service", "select * from public.voice_pin_hashes()");
    expect(list.map((r) => r.profile_id)).toEqual([KATHY]);
    const audit = await rows<{ t: string }>("service", "select (old_data::text || new_data::text) as t from public.audit_log where table_name = 'staff_pins'");
    expect(audit.length).toBeGreaterThan(0);
    for (const a of audit) expect(a.t).not.toContain("scrypt");
  });

  test("signed-in people can't reach PIN hashes or sessions, or run the server functions", async () => {
    for (const who of [LUCAS, KATHY, OFFICE]) {
      expect(await as(who, "select * from voice_private.staff_pins")).toMatch(/permission denied/);
      expect(await as(who, "select * from voice_private.sessions")).toMatch(/permission denied/);
      expect(await as(who, "select * from public.voice_pin_hashes()")).toMatch(/permission denied/);
      expect(await as(who, `select public.voice_set_pin('${KATHY}', null, '${LUCAS}')`)).toMatch(/permission denied/);
      expect(await as(who, `select * from public.voice_session_user(null, 'conv')`)).toMatch(/permission denied/);
    }
  });

  test("admins see only 'PIN set' and the date; others see nothing", async () => {
    const mine = await rows<{ profile_id: string; pin_set: boolean }>(LUCAS, "select * from public.staff_voice_status()");
    expect(mine).toEqual([expect.objectContaining({ profile_id: KATHY, pin_set: true })]);
    expect(JSON.stringify(mine)).not.toContain("scrypt");
    expect(await rows(OFFICE, "select * from public.staff_voice_status()")).toEqual([]);
  });

  test("Packing can't have a PIN, and moving someone to Packing removes theirs", async () => {
    expect(await as("service", `select public.voice_set_pin('${PACKER}', '${HASH}', '${LUCAS}')`)).toMatch(/Packing logins/);
    await as("service", `select public.voice_set_pin('${OFFICE}', '${HASH}', '${LUCAS}')`);
    await db.exec(`update public.profiles set role = 'packing' where id = '${OFFICE}'`);
    const list = await rows<{ profile_id: string }>("service", "select profile_id from public.voice_pin_hashes()");
    expect(list.map((r) => r.profile_id)).toEqual([KATHY]);
    await db.exec(`update public.profiles set role = 'office' where id = '${OFFICE}'`);
  });

  test("mobile numbers are 10 digits", async () => {
    expect(await as("service", `select public.voice_set_mobile('${KATHY}', '5415550100', '${LUCAS}')`)).toBeNull();
    expect(await as("service", `select public.voice_set_mobile('${KATHY}', '555', '${LUCAS}')`)).toMatch(/check/);
    const [r] = await rows<{ mobile: string }>("service", `select mobile from public.voice_pin_hashes() where profile_id = '${KATHY}'`);
    expect(r.mobile).toBe("5415550100");
  });
});

describe("voice sessions", () => {
  test("a verified phone call finds its person for 30 minutes; a turned-off person is refused", async () => {
    await as("service", `select public.voice_open_session('${KATHY}', 'phone', null, 'conv_1', 30)`);
    const found = await rows<{ profile_id: string; channel: string }>("service", "select * from public.voice_session_user(null, 'conv_1')");
    expect(found).toEqual([expect.objectContaining({ profile_id: KATHY, channel: "phone" })]);
    expect(await rows("service", "select * from public.voice_session_user(null, 'conv_other')")).toEqual([]);

    await db.exec(`update voice_private.sessions set expires_at = now() - interval '1 minute' where conversation_id = 'conv_1'`);
    expect(await rows("service", "select * from public.voice_session_user(null, 'conv_1')")).toEqual([]);

    await as("service", `select public.voice_open_session('${KATHY}', 'phone', null, 'conv_1', 30)`);
    await db.exec(`update public.profiles set active = false where id = '${KATHY}'`);
    expect(await rows("service", "select * from public.voice_session_user(null, 'conv_1')")).toEqual([]);
    await db.exec(`update public.profiles set active = true where id = '${KATHY}'`);
  });

  test("an app token works by its hash; a conversation ID can't stand in for it", async () => {
    await as("service", `select public.voice_open_session('${LUCAS}', 'app', 'tokenhash1', 'conv_app', 30)`);
    expect(await rows("service", "select * from public.voice_session_user('tokenhash1', null)")).toHaveLength(1);
    expect(await rows("service", "select * from public.voice_session_user(null, 'conv_app')")).toEqual([]);
  });
});

describe("voice logs", () => {
  test("admins read the logs and unlock numbers; others can't; nobody signed in writes tries", async () => {
    await as("service", "insert into public.voice_pin_attempts (caller_number, conversation_id, result) values ('5415550199', 'c', 'wrong')");
    await as("service", "insert into public.voice_calls (tool, ok) values ('ask', true)");
    expect(await rows(LUCAS, "select * from public.voice_pin_attempts")).toHaveLength(1);
    expect(await rows(OFFICE, "select * from public.voice_pin_attempts")).toEqual([]);
    expect(await rows(OFFICE, "select * from public.voice_calls")).toEqual([]);
    expect(await as(LUCAS, "insert into public.voice_pin_attempts (result) values ('ok')")).toMatch(/permission denied|row-level/);
    expect(await as(LUCAS, "insert into public.voice_unlocks (caller_number) values ('5415550199')")).toBeNull();
    expect(await as(OFFICE, "insert into public.voice_unlocks (caller_number) values ('5415550199')")).toMatch(/row-level/);
  });
});
