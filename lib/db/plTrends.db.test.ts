// P&L Trends access, settings, notes and Ask grants (migration
// 20261212000100), on a local Postgres with every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const LUCAS = "00000000-0000-0000-0000-00000000f001";
const KATHY = "00000000-0000-0000-0000-00000000f002";
const CHRIS = "00000000-0000-0000-0000-00000000f003";
const PACKER = "00000000-0000-0000-0000-00000000f004";
const WEEK = "2099-12-07";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${LUCAS}'), ('${KATHY}'), ('${CHRIS}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values
      ('${LUCAS}', 'Lucas Nelson', 'admin'), ('${KATHY}', 'Kathy Panner', 'admin'),
      ('${CHRIS}', 'Chris Panner', 'admin'), ('${PACKER}', 'Pat Packer', 'packing');
    -- As live: Kathy linked by the 11/21 migration, Lucas by this one.
    update public.pnl_owners set profile_id = '${KATHY}' where name = 'Kathy Panner';
    insert into public.pnl_owners (name, profile_id, sort) values ('Lucas Nelson', '${LUCAS}', 3);
    insert into public.weeks (id, invoice_number) values ('${WEEK}', 9006);
    insert into public.pnl_week_summaries (week_id, invoice_number, status, draft, lambs, income, expense, net, source)
      values ('${WEEK}', '9006', 'open', true, 70, 30000, 25000, 5000, 'live');
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

/** Run as a signed-in person (null: the back end); returns the error message, or null. */
async function as(user: string | null, sql: string): Promise<string | null> {
  try {
    if (user) await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    await db.query(sql);
    return null;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

/** A query's rows as a signed-in person. */
async function rows<T>(user: string, sql: string): Promise<T[]> {
  try {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

const canView = async (user: string) => (await rows<{ ok: boolean }>(user, "select public.can_view_pl_trends() as ok"))[0].ok;

/** Rows a reader role sees in an ai view, or the error. */
async function asReader(reader: string, sql: string, preview = false): Promise<number | string> {
  try {
    await db.exec("begin");
    if (preview) await db.exec("select set_config('uvl.trends_preview', 'on', true)");
    await db.exec(`set local role ${reader}`);
    return (await db.query(sql)).rows.length;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("rollback");
  }
}

describe("who can see P&L Trends", () => {
  test("Admins (the default): every admin, not packing", async () => {
    expect(await canView(LUCAS)).toBe(true);
    expect(await canView(KATHY)).toBe(true);
    expect(await canView(CHRIS)).toBe(true);
    expect(await canView(PACKER)).toBe(false);
  });

  test("a packing user gets nothing from the tables or the settings", async () => {
    expect(await rows(PACKER, "select * from public.pnl_week_summaries")).toHaveLength(0);
    expect(await rows(PACKER, "select * from public.pl_notes")).toHaveLength(0);
    expect(await rows(PACKER, "select * from public.pl_trends_settings")).toHaveLength(0);
    expect(await as(PACKER, `insert into public.pl_notes (week_id, body, category) values ('${WEEK}', 'x', 'Other')`)).toMatch(/row-level security/);
  });

  test("nobody signed in writes the summaries or the settings directly", async () => {
    expect(await as(LUCAS, `update public.pnl_week_summaries set net = 1`)).toMatch(/permission denied/);
    expect(await as(LUCAS, `update public.pl_trends_settings set access = 'owners'`)).toMatch(/permission denied/);
    expect(await as(CHRIS, `delete from public.pl_notes`)).toMatch(/permission denied/);
  });

  test("a deactivated owner loses it", async () => {
    await db.exec(`update public.profiles set active = false where id = '${KATHY}'`);
    expect(await canView(KATHY)).toBe(false);
    await db.exec(`update public.profiles set active = true where id = '${KATHY}'`);
  });
});

describe("the owner flag", () => {
  test("Chris can't make himself an owner: function, table or link", async () => {
    expect(await as(CHRIS, `select public.set_owner('${CHRIS}', true)`)).toMatch(/Only an owner/);
    expect(await as(CHRIS, `insert into public.pnl_owners (name, profile_id) values ('Chris', '${CHRIS}')`)).toMatch(/row-level security/);
    expect(await as(CHRIS, `update public.pnl_owners set profile_id = '${CHRIS}' where name = 'Eric Freepons'`)).toBeNull();
    // The update matched no row he may change.
    expect((await db.query(`select count(*)::int n from public.pnl_owners where profile_id = '${CHRIS}'`)).rows[0]).toEqual({ n: 0 });
  });

  test("an owner sets and clears it, and each change is in the audit log", async () => {
    expect(await as(LUCAS, `select public.set_owner('${CHRIS}', true)`)).toBeNull();
    expect((await db.query(`select count(*)::int n from public.pnl_owners where profile_id = '${CHRIS}'`)).rows[0]).toEqual({ n: 1 });
    expect(await as(LUCAS, `select public.set_owner('${CHRIS}', false)`)).toBeNull();
    expect((await db.query(`select count(*)::int n from public.pnl_owners where profile_id = '${CHRIS}'`)).rows[0]).toEqual({ n: 0 });
    const log = await db.query<{ action: string; source: string }>(
      `select action, source from public.audit_log where table_name = 'pnl_owners' and user_id = '${LUCAS}' order by id`,
    );
    expect(log.rows.map((r) => r.action)).toEqual(["insert", "delete"]);
    expect(log.rows.every((r) => r.source === "Users (Owner)")).toBe(true);
  });

  test("turning it on links a name already on the list", async () => {
    await db.exec(`insert into auth.users (id) values ('00000000-0000-0000-0000-00000000f005');
      insert into public.profiles (id, display_name, role) values ('00000000-0000-0000-0000-00000000f005', 'Eric Freepons', 'admin')`);
    expect(await as(LUCAS, `select public.set_owner('00000000-0000-0000-0000-00000000f005', true)`)).toBeNull();
    const r = await db.query<{ n: number }>(`select count(*)::int n from public.pnl_owners where name = 'Eric Freepons'`);
    expect(r.rows[0].n).toBe(1);
    expect(await as(LUCAS, `select public.set_owner('00000000-0000-0000-0000-00000000f005', false)`)).toBeNull();
    await db.exec(`insert into public.pnl_owners (name, sort) values ('Eric Freepons', 2)`);
  });

  test("the last owner with a login can't be removed", async () => {
    expect(await as(LUCAS, `select public.set_owner('${KATHY}', false)`)).toBeNull();
    expect(await as(LUCAS, `select public.set_owner('${LUCAS}', false)`)).toMatch(/at least one owner/);
    await as(null, `select public.set_owner('${KATHY}', true)`);
    expect(await canView(KATHY)).toBe(true);
  });
});

describe("the setting", () => {
  test("only an owner changes who sees Trends", async () => {
    expect(await as(CHRIS, `select public.set_pl_trends_setting('owners')`)).toMatch(/Only an owner/);
    expect(await as(CHRIS, `select public.set_pl_trends_setting(null, 10, 2)`)).toBeNull();
    expect((await db.query(`select outlier_window, outlier_band::text from public.pl_trends_settings`)).rows[0]).toEqual({
      outlier_window: 10,
      outlier_band: "2.00",
    });
    await as(CHRIS, `select public.set_pl_trends_setting(null, 8, 1.5)`);
  });

  test("Owners only: owners keep it; Chris loses it everywhere; switching back restores it; both logged", async () => {
    expect(await as(LUCAS, `select public.set_pl_trends_setting('owners')`)).toBeNull();
    expect(await canView(LUCAS)).toBe(true);
    expect(await canView(KATHY)).toBe(true);
    expect(await canView(CHRIS)).toBe(false);
    expect(await rows(CHRIS, "select * from public.pnl_week_summaries")).toHaveLength(0);
    expect(await rows(LUCAS, "select * from public.pnl_week_summaries")).toHaveLength(1);
    expect(await as(CHRIS, `insert into public.pl_notes (week_id, body, category) values ('${WEEK}', 'x', 'Other')`)).toMatch(/row-level security/);
    // Ask: the admin reader loses the grant and the rows; the owner reader keeps both.
    expect(await asReader("ai_reader_admin", "select * from ai.pnl_week_trends")).toMatch(/permission denied/);
    expect(await asReader("ai_reader_owner", "select * from ai.pnl_week_trends")).toBe(1);

    expect(await as(LUCAS, `select public.set_pl_trends_setting('admins')`)).toBeNull();
    expect(await canView(CHRIS)).toBe(true);
    expect(await rows(CHRIS, "select * from public.pnl_week_summaries")).toHaveLength(1);
    expect(await asReader("ai_reader_admin", "select * from ai.pnl_week_trends")).toBe(1);

    const log = await db.query<{ access: string }>(
      `select new_data ->> 'access' as access from public.audit_log
       where table_name = 'pl_trends_settings' and user_id = '${LUCAS}' and (old_data ->> 'access') is distinct from (new_data ->> 'access') order by id`,
    );
    expect(log.rows.map((r) => r.access)).toEqual(["owners", "admins"]);
  });
});

describe("Ask", () => {
  test("only the admin and owner readers can read the trend views", async () => {
    for (const r of ["ai_reader_packing", "ai_reader_billing", "ai_reader_office", "ai_reader_viewer"]) {
      expect(await asReader(r, "select * from ai.pnl_week_trends")).toMatch(/permission denied/);
      expect(await asReader(r, "select * from ai.pnl_trend_notes")).toMatch(/permission denied/);
    }
  });

  test("the owner reader reads what the admin reader reads", async () => {
    const r = await db.query<{ n: number }>(
      `select count(*)::int n from pg_views v where v.schemaname = 'ai'
         and has_table_privilege('ai_reader_admin', 'ai.' || quote_ident(v.viewname), 'SELECT')
         and not has_table_privilege('ai_reader_owner', 'ai.' || quote_ident(v.viewname), 'SELECT')`,
    );
    expect(r.rows[0].n).toBe(0);
  });

  test("a preview returns nothing, even to the owner reader", async () => {
    expect(await asReader("ai_reader_owner", "select * from ai.pnl_week_trends", true)).toBe(0);
    expect(await asReader("ai_reader_admin", "select * from ai.pnl_week_trends", true)).toBe(0);
  });

  test("the owner reader can't write or read public tables", async () => {
    expect(await asReader("ai_reader_owner", "select * from public.pnl_week_summaries")).toMatch(/permission denied/);
    expect(await asReader("ai_reader_owner", "delete from ai.pnl_trend_notes")).toMatch(/permission denied|read-only/);
  });
});

describe("notes", () => {
  test("added by anyone with Trends, edited only by the author, deleted with a snapshot and restored exactly", async () => {
    expect(await as(CHRIS, `insert into public.pl_notes (week_id, body, category) values ('${WEEK}', 'Raven price up', 'Price change')`)).toBeNull();
    const [note] = await rows<{ id: string; created_by_name: string; created_at: string }>(CHRIS, "select id, created_by_name, created_at::text from public.pl_notes");
    expect(note.created_by_name).toBe("Chris Panner");

    // Kathy can't edit Chris's note (no row matched), Chris can.
    await as(KATHY, `update public.pl_notes set body = 'changed' where id = '${note.id}'`);
    expect((await db.query<{ body: string }>(`select body from public.pl_notes where id = '${note.id}'`)).rows[0].body).toBe("Raven price up");
    expect(await as(CHRIS, `update public.pl_notes set body = 'Raven price up 5%' where id = '${note.id}'`)).toBeNull();

    // Kathy isn't the author but is an owner: she may delete it; a packing user may not.
    expect(await as(PACKER, `select public.delete_pl_note('${note.id}')`)).toMatch(/Only the person/);
    expect(await as(KATHY, `select public.delete_pl_note('${note.id}', 'Wrong week')`)).toBeNull();
    const d = await db.query<{ id: string; summary: string; body: string }>(
      `select id, summary, snapshot -> 'pl_notes' -> 0 ->> 'body' as body from public.deleted_records where entity_type = 'pl_note'`,
    );
    expect(d.rows[0].body).toBe("Raven price up 5%");
    expect(d.rows[0].summary).toMatch(/Price change/);

    // Restore: owners only (Chris is past Undo? he didn't delete it).
    expect(await as(CHRIS, `select public.restore_pl_note('${d.rows[0].id}')`)).toMatch(/Only an owner/);
    expect(await as(LUCAS, `select public.restore_pl_note('${d.rows[0].id}')`)).toBeNull();
    const back = await db.query<{ body: string; created_by_name: string; created_at: string }>(
      `select body, created_by_name, created_at::text from public.pl_notes where id = '${note.id}'`,
    );
    expect(back.rows[0]).toEqual({ body: "Raven price up 5%", created_by_name: "Chris Panner", created_at: note.created_at });
    expect(await as(LUCAS, `select public.restore_pl_note('${d.rows[0].id}')`)).toMatch(/already put back/);
  });

  test("under Owners only, an admin who isn't an owner can't read note snapshots in deleted_records", async () => {
    await as(LUCAS, `select public.set_pl_trends_setting('owners')`);
    expect(await rows(CHRIS, "select * from public.deleted_records where entity_type = 'pl_note'")).toHaveLength(0);
    expect(await rows(LUCAS, "select * from public.deleted_records where entity_type = 'pl_note'")).toHaveLength(1);
    await as(LUCAS, `select public.set_pl_trends_setting('admins')`);
  });
});

describe("prefs", () => {
  test("each person reads and writes only their own", async () => {
    expect(await as(CHRIS, `insert into public.pl_trends_prefs (prefs) values ('{"period":"month"}')`)).toBeNull();
    expect(await rows(KATHY, "select * from public.pl_trends_prefs")).toHaveLength(0);
    expect(await as(KATHY, `insert into public.pl_trends_prefs (user_id, prefs) values ('${CHRIS}', '{}')`)).toMatch(/row-level security/);
  });
});
