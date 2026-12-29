// P&L activity (stage D, Lucas 11/16/26): every change that affects the P&L,
// from the change log (audit_log): rates, prices, Mohawk charges, weigh
// sheets, expenses, other income and adjustments, plus closes and reopens.
// Each entry says what changed, the old and new values, who and when. Rates
// and prices say which weeks they apply to ("from Oct 8 on").

import { addDays, niceDate, weekDays, weekEnd } from "../dates";
import { factorText, rateText } from "./lambCost";
import { METHOD_LABEL, type CategoryMethod } from "./pnl";
import { priceText } from "./prices";

export type AuditRow = {
  id: number;
  table_name: string;
  row_id: string | null;
  action: "insert" | "update" | "delete";
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  user_id: string | null;
  at: string;
  source: string | null;
};

/** The change log tables the activity page reads. */
export const RATE_TABLES = ["prices", "carcass_charges", "expense_category_rates", "producer_rates", "lamb_cost_settings", "truck_driver_rates", "freezer_value_rates"] as const;
/** Rate tables that are gone (charges became expense categories, 11/16/26): their log rows still show. */
export const OLD_RATE_TABLES = ["pnl_lamb_charges", "pnl_percent_charges"] as const;
/** freezer_boxes and freezer_takes: only rows that count on the P&L show (describe). */
export const WEEK_TABLES = ["kill_sheets", "pnl_expenses", "pnl_income", "pnl_adjustments", "truck_runs", "freezer_boxes", "freezer_takes"] as const;
export const SHEET_TABLES = ["kill_lambs", "kill_adjustments"] as const;
export const ACTIVITY_TABLES = [
  ...RATE_TABLES,
  ...OLD_RATE_TABLES,
  ...WEEK_TABLES,
  ...SHEET_TABLES,
  "pnl_expense_files",
  "expense_categories",
  "truck_run_stops",
  "truck_drivers",
] as const;

/** Names for the ids in the log. */
export type Names = {
  product: (id: string) => string;
  /** null: the default for everyone. */
  customer: (id: string | null) => string;
  producer: (id: string) => string;
  category: (id: string) => string;
  user: (id: string | null) => string;
  /** A carcass weights sheet by id: "Eric Freepons, kill Nov 13", and its week. */
  sheet: (id: string) => { label: string; week: string | null };
  /** An expense by id: its week. */
  expenseWeek: (id: string) => string | null;
  /** A truck driver by id. */
  driver?: (id: string) => string;
  /** A truck run by id: "Nov 17, Sam", and its week. */
  run?: (id: string) => { label: string; week: string | null };
};

export type Field = { label: string; old?: string; new?: string };
export type Entry = {
  id: string;
  at: string;
  who: string;
  source: string;
  /** "Added", "Changed", "Deleted", "Closed", ... */
  action: string;
  title: string;
  fields: Field[];
  /** The week it belongs to (packing Monday), if one. */
  week: string | null;
  /** For a rate or price: which weeks it applies to. */
  applies: string | null;
  /** What it groups with (same kind of change, same person, same place). */
  groupKey: string;
};

const s = (v: unknown) => (v == null ? "" : String(v));
const dollars = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money = (v: unknown) => (v == null || v === "" ? "" : dollars(Number(v)));
const signedMoney = (v: unknown) => {
  if (v == null || v === "") return "";
  const n = Number(v);
  return n < 0 ? `-${dollars(-n)}` : dollars(n);
};
const date = (v: unknown) => (v ? niceDate(String(v)) : "");
const ACTIONS = { insert: "Added", update: "Changed", delete: "Deleted" } as const;

type FieldSpec = [key: string, label: string, fmt?: (v: unknown, row: Record<string, unknown>) => string];

/** Which fields each table shows, and how. */
function spec(table: string, n: Names): FieldSpec[] {
  switch (table) {
    case "prices":
      return [
        ["price", "Price", (v) => priceText(Number(v))],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "carcass_charges":
      return [
        ["amount", "Charge a carcass", money],
        ["name", "Line name"],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "expense_category_rates":
      return [
        ["amount", "Amount", (v) => rateText(s(v))],
        ["percent", "Percent", (v) => `${factorText(s(v))}%`],
        [
          "parts",
          "Parts",
          (v) =>
            Array.isArray(v) && v.length
              ? (v as { label: string; amount: number; per: string }[]).map((q) => `${q.label} ${money(q.amount)}${q.per === "year" ? " a year" : " a week"}`).join(" + ")
              : "",
        ],
        ["per_box_lb", "Lb a box (gross)", (v) => (Number(v) ? `${Number(v)} lb` : "")],
        ["per_pallet_lb", "Lb a pallet (gross)", (v) => (Number(v) ? `${Number(v)} lb` : "")],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "expense_categories":
      return [
        ["name", "Name"],
        ["group_name", "Group"],
        ["method", "Method", (v) => METHOD_LABEL[s(v) as CategoryMethod] ?? s(v)],
        ["carrier", "Carrier"],
        ["weight_basis", "Weight", (v, r) => (r.method === "freight_weight" ? (v === "net" ? "net" : "gross") : "")],
        ["customer_ids", "Locations", (v) => (Array.isArray(v) && v.length ? v.map((id) => n.customer(s(id))).join(", ") : "")],
        ["income_base", "Percent of", (v, r) => (r.method === "percent_income" ? (v === "sales" ? "sales only" : "all income") : "")],
        ["active", "In use", (v) => (v === false ? "retired" : "yes")],
      ];
    case "pnl_lamb_charges":
      return [
        ["per_lamb", "Per lamb", (v) => rateText(s(v))],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "pnl_percent_charges":
      return [
        ["percent", "Percent", (v) => `${factorText(s(v))}%`],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "producer_rates":
      return [
        ["rate", "Rate per live lb", (v) => rateText(s(v))],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "lamb_cost_settings":
      return [
        ["base_rate", "Base rate per live lb", (v) => rateText(s(v))],
        ["live_factor", "Live factor", (v) => factorText(s(v))],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "kill_sheets":
      return [
        ["kill_date", "Kill date", date],
        ["base_rate", "Rate per live lb", (v) => rateText(s(v))],
        ["live_factor", "Live factor", (v) => factorText(s(v))],
        ["override_reason", "Override because"],
        ["notes", "Notes"],
      ];
    case "kill_lambs":
      return [
        ["position", "Lamb #"],
        ["carcass_lb", "Carcass lb", (v) => Number(v).toFixed(2)],
      ];
    case "kill_adjustments":
      return [
        ["amount", "Amount", (v, r) => (r.kind === "per_live_lb" ? `${rateText(s(v))} per live lb` : signedMoney(v))],
        ["reason", "Reason"],
        ["note", "Note"],
      ];
    case "pnl_expenses":
      return [
        ["category_id", "Category", (v) => n.category(s(v))],
        ["entry_date", "Date", date],
        ["amount", "Amount", money],
        ["note", "Note"],
      ];
    case "pnl_income":
      return [
        ["customer_name", "Customer"],
        ["entry_date", "Date", date],
        ["amount", "Amount", money],
        ["note", "Note"],
      ];
    case "pnl_adjustments":
      return [
        ["amount", "Amount", signedMoney],
        ["reason", "Reason"],
        ["void_reason", "Voided because"],
      ];
    case "pnl_expense_files":
      return [["name", "File"]];
    case "truck_runs":
      return [
        ["run_date", "Date", date],
        ["driver_id", "Driver", (v) => n.driver?.(s(v)) ?? "a driver"],
        ["fuel", "Fuel", money],
        ["note", "Note"],
        ["receipt_name", "Receipt"],
      ];
    case "truck_run_stops":
      return [
        ["name", "Stop"],
        ["kind", "Kind", (v) => ({ stop: "stop", extra: "extra stop", skipped: "skipped" })[s(v)] ?? s(v)],
      ];
    case "truck_drivers":
      return [
        ["name", "Name"],
        ["maintenance", "Maintenance", (v) => (v ? "on" : "off")],
        ["active", "Drives", (v) => (v === false ? "no longer" : "yes")],
      ];
    case "truck_driver_rates":
      return [
        ["base", "A run", money],
        ["per_extra", "Per extra stop", money],
        ["per_skipped", "Per skipped stop", money],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "freezer_value_rates":
      return [
        ["percent", "Percent of default sale price", (v) => `${factorText(s(v))}%`],
        ["effective_from", "From", date],
        ["note", "Note"],
      ];
    case "freezer_boxes":
      return [
        ["product_id", "Product", (v) => n.product(s(v))],
        ["qty", "Count"],
        ["weight_lb", "Weight", (v) => `${Number(v).toFixed(2)} lb`],
        ["added_on", "Date", date],
        ["counts_as_income", "Counts as freezer income", (v) => (v ? "yes" : "no")],
      ];
    case "freezer_takes":
      return [
        ["qty", "Count"],
        ["taken_on", "Date", date],
        ["reason", "Why", (v) => ({ packed: "packed for an order", half_whole: "half or whole order", combined: "ground or combined", not_found: "not found in a count" })[s(v)] ?? s(v)],
        ["counts_in_pnl", "Counts as Out of freezer", (v) => (v ? "yes" : "no")],
        ["put_back_by_name", "Put back by"],
        ["put_back_week", "Credit goes in the week of", date],
        ["put_back_credit", "Credit", (v) => `$${Number(v).toFixed(2)}`],
      ];
    default:
      return [];
  }
}

const LINE: Record<string, string> = { income: "Income", producer: "Producer cost", freezer_in: "Into freezer", freezer_out: "Out of freezer" };

/** What the row is, in words. */
function title(table: string, d: Record<string, unknown>, n: Names): string {
  switch (table) {
    case "prices":
      return `Price: ${n.product(s(d.product_id))} · ${n.customer((d.customer_id as string | null) ?? null)}`;
    case "carcass_charges":
      return `Mohawk charge: ${n.product(s(d.product_id))} · ${n.customer((d.customer_id as string | null) ?? null)}`;
    case "expense_category_rates":
      return `Rate: ${n.category(s(d.category_id))}`;
    case "expense_categories":
      return `Expense category: ${s(d.name)}`;
    case "pnl_lamb_charges":
      return `Per-lamb charge: ${s(d.name)}`;
    case "pnl_percent_charges":
      return `Percent charge: ${s(d.name)}`;
    case "producer_rates":
      return `Producer rate: ${n.producer(s(d.producer_id))}`;
    case "lamb_cost_settings":
      return "Base rate and live factor";
    case "kill_sheets":
      return `Carcass weights: ${n.producer(s(d.producer_id))}, kill ${date(d.kill_date)}`;
    case "kill_lambs":
      return `Lamb weight: ${n.sheet(s(d.sheet_id)).label}`;
    case "kill_adjustments":
      return `Carcass weights adjustment: ${n.sheet(s(d.sheet_id)).label}`;
    case "pnl_expenses":
      return `Expense: ${n.category(s(d.category_id))}`;
    case "pnl_income":
      return `Other income: ${s(d.customer_name)}`;
    case "pnl_adjustments": {
      if (d.kind === "one_off") return `One-off ${d.side === "income" ? "income" : "expense"}: ${s(d.label)}`;
      const key = s(d.line_key);
      const line = LINE[key] ?? (key.startsWith("charge:") ? `Charge: ${key.slice(7)}` : key.startsWith("category:") ? `Expense: ${n.category(key.slice(9))}` : key);
      return `Adjustment: ${line}`;
    }
    case "pnl_expense_files":
      return "File on an expense";
    case "truck_runs":
      return `Truck run: ${date(d.run_date)}, ${n.driver?.(s(d.driver_id)) ?? "a driver"}`;
    case "truck_run_stops":
      return `Truck run stop: ${n.run?.(s(d.run_id)).label ?? "a run"}`;
    case "truck_drivers":
      return `Truck driver: ${s(d.name)}`;
    case "truck_driver_rates":
      return `Driver pay rate: ${n.driver?.(s(d.driver_id)) ?? "a driver"}`;
    case "freezer_value_rates":
      return "Freezer value percent";
    case "freezer_boxes":
      return `Into freezer: ${n.product(s(d.product_id))}${d.serial ? ` (serial ${s(d.serial)})` : ""}`;
    case "freezer_takes":
      return "Out of freezer";
    default:
      return table;
  }
}

/** The week a row belongs to, if it belongs to one. */
export function rowWeek(table: string, d: Record<string, unknown>, n: Names): string | null {
  if ((WEEK_TABLES as readonly string[]).includes(table)) return (d.week_id as string | null) ?? null;
  if ((SHEET_TABLES as readonly string[]).includes(table)) return n.sheet(s(d.sheet_id)).week;
  if (table === "pnl_expense_files") return n.expenseWeek(s(d.expense_id));
  if (table === "truck_run_stops") return n.run?.(s(d.run_id)).week ?? null;
  return null;
}

/** Which rows of a rate table follow one another (the same price, charge or rate). */
export function rateKey(table: string, d: Record<string, unknown>): string {
  switch (table) {
    case "prices":
      return `${s(d.product_id)}|${s(d.customer_id)}`;
    case "carcass_charges":
      return `${s(d.product_id)}|${s(d.customer_id)}`;
    case "pnl_lamb_charges":
    case "pnl_percent_charges":
      return s(d.name);
    case "producer_rates":
      return s(d.producer_id);
    case "expense_category_rates":
      return s(d.category_id);
    case "truck_driver_rates":
      return s(d.driver_id);
    default:
      return "";
  }
}

export type RateRow = { table: string; key: string; effective_from: string };

/**
 * The days a rate row applies to: from its start until the day before the
 * next one of the same kind starts (rows as they are now), or on.
 */
export function rateRange(table: string, d: Record<string, unknown>, current: RateRow[]): { from: string; to: string | null } {
  const from = s(d.effective_from);
  const key = rateKey(table, d);
  const next = current
    .filter((r) => r.table === table && r.key === key && r.effective_from > from)
    .map((r) => r.effective_from)
    .sort()[0];
  return { from, to: next ? addDays(next, -1) : null };
}

/** "From Oct 8 on", "Oct 8 to Nov 1". */
export function rangeText({ from, to }: { from: string; to: string | null }): string {
  return to ? `${niceDate(from)} to ${niceDate(to)}` : `From ${niceDate(from)} on`;
}

/** The days in a week a rate is looked up on (prices: the invoice date; carcass weights: the kill days; charges: the Monday). */
export function weekRateDays(table: string, week: string): { from: string; to: string } {
  if (table === "prices" || table === "carcass_charges") return { from: addDays(week, 1), to: addDays(week, 1) };
  if (table === "producer_rates" || table === "lamb_cost_settings" || table === "truck_driver_rates" || table === "freezer_value_rates") return { from: weekDays(week)[0], to: weekEnd(week) };
  return { from: week, to: week };
}

/** Does this rate row (as it was, or is) apply to the week? */
export function rateAppliesTo(table: string, d: Record<string, unknown>, current: RateRow[], week: string): boolean {
  const r = rateRange(table, d, current);
  const w = weekRateDays(table, week);
  return r.from <= w.to && (r.to == null || r.to >= w.from);
}

const APPLIES_NOTE: Record<string, string> = {
  prices: "invoices dated",
  carcass_charges: "invoices dated",
  producer_rates: "carcass weights for kills",
  lamb_cost_settings: "carcass weights for kills",
  pnl_lamb_charges: "weeks",
  pnl_percent_charges: "weeks",
  expense_category_rates: "weeks",
  truck_driver_rates: "truck runs dated",
  freezer_value_rates: "boxes put in the freezer",
};

/** One change log row in words. null: nothing the P&L shows changed. */
export function describe(row: AuditRow, n: Names, current: RateRow[]): Entry | null {
  const d = (row.new_data ?? row.old_data ?? {}) as Record<string, unknown>;
  const o = (row.old_data ?? {}) as Record<string, unknown>;
  const nw = (row.new_data ?? {}) as Record<string, unknown>;
  // Freezer boxes and take-outs that never counted on the P&L aren't P&L activity.
  if (row.table_name === "freezer_boxes" && !o.counts_as_income && !nw.counts_as_income) return null;
  if (row.table_name === "freezer_takes" && !o.counts_in_pnl && !nw.counts_in_pnl) return null;
  const fields: Field[] = [];
  let action: string = ACTIONS[row.action];
  for (const [key, label, fmt] of spec(row.table_name, n)) {
    const f = (v: unknown, r: Record<string, unknown>) => (v == null || v === "" ? "" : fmt ? fmt(v, r) : s(v));
    if (row.action === "update") {
      const a = f(o[key], o);
      const b = f(nw[key], nw);
      if (a !== b) fields.push({ label, old: a, new: b });
    } else if (row.action === "insert") {
      const b = f(nw[key], nw);
      if (b) fields.push({ label, new: b });
    } else {
      const a = f(o[key], o);
      if (a) fields.push({ label, old: a });
    }
  }
  if (row.table_name === "pnl_adjustments" && row.action === "update" && !o.voided_at && nw.voided_at) action = "Voided";
  if (row.action === "update" && fields.length === 0) return null;

  const isRate = [...RATE_TABLES, ...OLD_RATE_TABLES].includes(row.table_name as (typeof RATE_TABLES)[number]);
  const range = isRate ? rateRange(row.table_name, d, current) : null;
  const applies = range ? `${APPLIES_NOTE[row.table_name] ?? ""} ${rangeText(range).replace(/^From/, "from")}`.trim() : null;
  const parent = (SHEET_TABLES as readonly string[]).includes(row.table_name) ? s(d.sheet_id) : row.table_name === "truck_run_stops" ? s(d.run_id) : "";
  return {
    id: `a${row.id}`,
    at: row.at,
    who: n.user(row.user_id),
    source: row.source ?? "",
    action,
    title: title(row.table_name, d, n),
    fields,
    week: rowWeek(row.table_name, d, n),
    applies: applies ? applies[0].toUpperCase() + applies.slice(1) : null,
    groupKey: [row.table_name, row.action, row.user_id ?? "", row.source ?? "", parent].join("|"),
  };
}

export type WeekEventRow = {
  id: string;
  week_id: string;
  action: "reviewed" | "review_removed" | "closed" | "reopened";
  reason: string;
  missing: string[];
  by_name: string;
  at: string;
};
const EVENT: Record<WeekEventRow["action"], string> = {
  reviewed: "Reviewed",
  review_removed: "Review taken back",
  closed: "Closed",
  reopened: "Reopened",
};

/** A review, close or reopen of a week. */
export function describeEvent(e: WeekEventRow): Entry {
  const fields: Field[] = [];
  if (e.reason) fields.push({ label: "Reason", new: e.reason });
  if (e.missing.length) fields.push({ label: "Still missing", new: e.missing.join(" ") });
  return {
    id: `e${e.id}`,
    at: e.at,
    who: e.by_name || "someone",
    source: "",
    action: EVENT[e.action],
    title: `Week of ${niceDate(e.week_id)}`,
    fields,
    week: e.week_id,
    applies: null,
    groupKey: `event|${e.id}`,
  };
}

export type Group = { key: string; entries: Entry[] };

/**
 * Newest first, with runs of the same kind of change by the same person from
 * the same place, within 15 minutes of each other, as one group (a weigh
 * sheet's lambs, a price list loaded at once).
 */
export function groupEntries(entries: Entry[], minutes = 15): Group[] {
  const sorted = [...entries].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  const out: Group[] = [];
  for (const e of sorted) {
    const last = out[out.length - 1];
    const prev = last?.entries[last.entries.length - 1];
    if (last && prev && prev.groupKey === e.groupKey && Date.parse(prev.at) - Date.parse(e.at) <= minutes * 60_000) last.entries.push(e);
    else out.push({ key: e.id, entries: [e] });
  }
  return out;
}
