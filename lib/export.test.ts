import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EXPORT_TABLES, exportReadme, toCsv, toSheet } from "./export";
import { schemaFromMigrations } from "./exportSchema";

describe("export all data", () => {
  it("writes CSV with quoting, blanks for nulls, and JSON for objects", () => {
    const csv = toCsv([
      { id: 1, name: 'Joe "the" Butcher', notes: null, data: { a: 1 } },
      { id: 2, name: "Plain", extra: "late column" },
    ]);
    expect(csv.split("\r\n")).toEqual([
      "id,name,notes,data,extra",
      '1,"Joe ""the"" Butcher",,"{""a"":1}",',
      "2,Plain,,,late column",
      "",
    ]);
  });

  // What the migrations create, read from supabase/migrations.
  const dir = join(__dirname, "..", "supabase", "migrations");
  const schema = schemaFromMigrations(
    readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => [f, readFileSync(join(dir, f), "utf8")] as [string, string]),
  );
  const names = EXPORT_TABLES.map((t) => t.table);

  it("covers every table the migrations create, once (a new table goes in EXPORT_TABLES)", () => {
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual([...schema.keys()].sort());
    expect(names.length).toBeGreaterThanOrEqual(94);
  });

  it("puts parents before the rows that point at them", () => {
    for (const t of schema.values()) {
      for (const parent of t.refs) {
        if (parent === t.table) continue; // made_from, parent_customer_id, replaces_id: see EXPORT_TABLES
        expect(names.indexOf(parent), `${parent} before ${t.table}`).toBeLessThan(names.indexOf(t.table));
      }
    }
  });

  it("pages each table by its primary key", () => {
    for (const { table, order } of EXPORT_TABLES) expect(order, table).toEqual(schema.get(table)?.key);
  });

  it("reads the migrations right: tables, links, keys, drops and other schemas", () => {
    const s = schemaFromMigrations([
      ["2_b.sql", "alter table public.kids add column toy_id uuid references public.toys (id); drop table public.old;"],
      [
        "1_a.sql",
        `create table public.toys (id uuid primary key); -- a note; with a semicolon
         create table public.old (id int primary key);
         create table private.hidden (id int primary key);
         create table public.kids (name text, toy text default 'a;b', primary key (name, toy),
           parent text references public.kids (name), check (length(name) > 0));
         create function f() returns void as $$ create table public.fake (id int); $$ language sql;`,
      ],
    ]);
    expect([...s.keys()].sort()).toEqual(["kids", "toys"]);
    expect(s.get("kids")).toEqual({ table: "kids", refs: ["kids", "toys"], key: ["name", "toy"] });
    expect(s.get("toys")?.key).toEqual(["id"]);
  });

  it("explains itself", () => {
    expect(exportReadme("2026-10-05", [{ table: "parts", rows: 8 }])).toContain(" 1. parts.csv  (8 rows)");
  });
});

describe("Excel export", () => {
  it("turns rows into a sheet: numbers stay numbers, objects become JSON, booleans TRUE/FALSE", () => {
    const s = toSheet("parts", [
      { id: "leg", per_lamb: 2, confirmed: true, roles: ["orders"], note: null },
      { id: "neck", extra: "x" },
    ]);
    expect(s.header).toEqual(["id", "per_lamb", "confirmed", "roles", "note", "extra"]);
    expect(s.rows).toEqual([
      ["leg", 2, "TRUE", '["orders"]', null, null],
      ["neck", null, null, null, null, "x"],
    ]);
  });
});
