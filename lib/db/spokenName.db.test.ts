import { describe, expect, it } from "vitest";
import { migratedDb } from "@/lib/ai/testing/migratedDb";

describe("products.spoken_name (12/14/26)", () => {
  it("exists, defaults to blank, and Ask's products view has it", async () => {
    const db = await migratedDb();
    await db.exec(`insert into public.products (id, name, unit, group_name) values ('t-ao', 'AO Legs', 'each', 'Legs')`);
    const r = await db.query<{ spoken_name: string }>(`select spoken_name from ai.products where id = 't-ao'`);
    expect(r.rows[0].spoken_name).toBe("");
    await expect(db.exec(`update public.products set spoken_name = repeat('x', 61) where id = 't-ao'`)).rejects.toThrow();
  }, 60_000); // building the test database is slow when every test runs at once
});
