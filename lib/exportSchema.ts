// What the migrations say the database holds: every public table, the tables
// each one points at, and its primary key. Used by the export test so "Export
// all data" can't quietly fall behind when a migration adds a table.
// Reads SQL text only; nothing here touches a database.

export type TableInfo = { table: string; refs: string[]; key: string[] };

/** Drop comments and $$ bodies (functions, do blocks) so only plain statements are left. */
function plainSql(sql: string): string {
  return sql
    .replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, "''")
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/'(?:[^']|'')*'/g, "''");
}

const NAME = String.raw`(?:public\.)?"?([a-z_][a-z0-9_]*)"?`;

/** Splits on top-level commas: a table body into its columns and constraints. */
function parts(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((p) => p.trim());
}

const refsIn = (s: string) =>
  [...s.matchAll(new RegExp(String.raw`\breferences\s+${NAME}`, "gi"))].map((m) => m[1].toLowerCase());

/** Migration files in the order they run (file name order), as [name, text]. */
export function schemaFromMigrations(files: [string, string][]): Map<string, TableInfo> {
  const tables = new Map<string, TableInfo>();
  const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [, text] of sorted) {
    for (const raw of plainSql(text).split(";")) {
      const stmt = raw.trim().replace(/\s+/g, " ");
      const created = stmt.match(/^create table (?:if not exists )?(?:(\w+)\.)?"?(\w+)"? \((.*)\)/i);
      if (created) {
        if (created[1] && created[1].toLowerCase() !== "public") continue;
        const table = created[2].toLowerCase();
        const body = created[3];
        const cols = parts(body);
        let key: string[] = [];
        for (const c of cols) {
          const tableKey = c.match(/^(?:constraint \S+ )?primary key \(([^)]*)\)/i);
          if (tableKey) key = tableKey[1].split(",").map((s) => s.trim().replace(/"/g, ""));
          else if (/\bprimary key\b/i.test(c) && !/^(constraint|unique|check|foreign|exclude)\b/i.test(c)) {
            key = [c.split(" ")[0].replace(/"/g, "")];
          }
        }
        tables.set(table, { table, refs: refsIn(body), key });
        continue;
      }
      const dropped = stmt.match(/^drop table (?:if exists )?(.*?)(?: cascade| restrict)?$/i);
      if (dropped) {
        for (const n of dropped[1].split(",")) tables.delete(n.trim().replace(/^public\./i, "").replace(/"/g, "").toLowerCase());
        continue;
      }
      const altered = stmt.match(/^alter table (?:if exists )?(?:only )?(?:(\w+)\.)?"?(\w+)"? (.*)$/i);
      if (altered && (!altered[1] || altered[1].toLowerCase() === "public")) {
        const m = [altered[0], altered[2], altered[3]];
        const t = tables.get(m[1].toLowerCase());
        if (!t) continue;
        const rename = m[2].match(/^rename to "?(\w+)"?$/i);
        if (rename) {
          tables.delete(t.table);
          t.table = rename[1].toLowerCase();
          tables.set(t.table, t);
          continue;
        }
        t.refs.push(...refsIn(m[2]));
        const pk = m[2].match(/add (?:constraint \S+ )?primary key \(([^)]*)\)/i);
        if (pk) t.key = pk[1].split(",").map((s) => s.trim().replace(/"/g, ""));
      }
    }
  }
  for (const t of tables.values()) t.refs = [...new Set(t.refs)].filter((r) => tables.has(r));
  return tables;
}
