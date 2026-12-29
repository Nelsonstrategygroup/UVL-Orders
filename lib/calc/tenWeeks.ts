// The ten-week trend (Lucas, 12/28/26): one row per finished week, with totals
// and averages, for Kathy and Eric. Read only. Every number is the Weekly
// P&L's own (TrendWeek), laid out so a reader can check it:
//
//   Income (invoices, no freezer) − Expenses (no freezer) + Freezer change = Net
//
// so Income ties to the invoices and Net ties to the Weekly P&L. Nothing
// missing is guessed at: it's flagged on its row and in the notes.

import { divRound, money, type TrendWeek } from "./pnlTrends";
import { takeValue, type ValuedBox, type ValuedTake } from "./freezer";
import { niceDate } from "../dates";

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

/** The first week of the new customers, INV# 3001. Weeks before it aren't in the report. */
export const FIRST_WEEK = "2026-10-26";
export const HOW_MANY = 10;

/** Something missing (the week's numbers will change), or something to know about. */
export type Flag = {
  key: string;
  kind: "missing" | "check";
  /** On the week's row. */
  row: string;
  /** The heading of its note under the table. */
  note: string;
  /** After the week's number in the note. */
  detail?: string;
};

export type ExpenseLine = { key: string; name: string; cents: bigint };

export type TenRow = {
  week: string;
  inv: number | null;
  /** "3001", or "Nov 23" for a week with no number. */
  label: string;
  killDates: string[];
  lambs: number;
  carcassLb: bigint;
  /** Average carcass weight in tenths of a lb. */
  avgCarcass: bigint | null;
  income: bigint;
  expense: bigint | null;
  freezer: bigint;
  net: bigint | null;
  netPerLamb: bigint | null;
  /** The Mohawk charge, already in Expenses. Null: none entered. */
  mohawk: bigint | null;
  mohawkPerLamb: bigint | null;
  /** What the freezer was worth when the week was over. */
  freezerValue: bigint;
  lines: ExpenseLine[];
  flags: Flag[];
};

export type TenWeeks = {
  rows: TenRow[];
  /** Weeks with a net: the ones in the totals. */
  counted: number;
  total: { lambs: number; carcassLb: bigint; income: bigint; expense: bigint; freezer: bigint; net: bigint; lines: ExpenseLine[] };
  average: { lambs: bigint; avgCarcass: bigint | null; income: bigint; expense: bigint; freezer: bigint; net: bigint; netPerLamb: bigint | null } | null;
  /** Mohawk, for the weeks that have it (`weeks` of them). Per lamb is across those weeks' lambs. */
  mohawk: { weeks: number; total: bigint; perLamb: bigint | null };
  /** What's in the freezer now. */
  freezerNow: bigint;
  /** Why the freezer's value went up by more than the freezer change. */
  stockNote: string | null;
  /** Something is missing in a week, so the totals will change. */
  incomplete: boolean;
  /** One line per thing missing or estimated, with its weeks. */
  notes: string[];
};

/** An expense whose note mentions fuel, entered in a category that isn't a fuel one (the flat $175 in Other). */
export type FuelNote = { week_id: string; amount: string | number; note: string };
export type KillDate = { week_id: string; kill_date: string };

/**
 * What went in and out of the freezer in a week, in cents, at the value each
 * box went in at. `stock`: the part put in that isn't freezer income (boxes
 * already owned, recorded later). It raises the value and isn't in net.
 */
export type FreezerWeek = { week_id: string; change: number; stock: number };
export type FreezerFigures = { weeks: FreezerWeek[]; noValue: number };

/** The freezer's value by week, from the boxes themselves: added up, it's the Freezer page's value. */
export function freezerWeeks(boxes: (ValuedBox & { qty_left: number | string })[], takes: Pick<ValuedTake, "box_id" | "qty" | "week_id" | "put_back_at" | "put_back_week" | "put_back_credit">[]): FreezerFigures {
  const by = new Map<string, FreezerWeek>();
  const add = (week_id: string, change: bigint | null, stock = false) => {
    if (change == null) return;
    const w = by.get(week_id) ?? { week_id, change: 0, stock: 0 };
    w.change += Number(change);
    if (stock) w.stock += Number(change);
    by.set(week_id, w);
  };
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const value = (b: ValuedBox, qty: number | string) => takeValue(b.value == null || b.value === "" ? null : cents(b.value), b.qty, qty);
  for (const b of boxes) add(b.week_id, value(b, b.qty), !b.counts_as_income);
  for (const t of takes) {
    // Put back unused (12/29/26): as if it never left. Its week was closed: out that week, back in the credit's week.
    if (t.put_back_at && !t.put_back_week) continue;
    if (t.put_back_week && t.put_back_credit != null) add(t.put_back_week, cents(t.put_back_credit));
    const b = byId.get(t.box_id);
    const v = b && value(b, t.qty);
    if (v != null) add(t.week_id, -v);
  }
  return { weeks: [...by.values()].sort((a, b) => a.week_id.localeCompare(b.week_id)), noValue: boxes.filter((b) => Number(b.qty_left) > 0 && (b.value == null || b.value === "")).length };
}

const cents = (v: string | number) => BigInt(Math.round(Number(v) * 100));
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What's missing or estimated in a week. From the Weekly P&L's own checks, plus fuel, which it doesn't check. */
export function weekFlags(w: TrendWeek, fuelNotes: FuelNote[]): Flag[] {
  const out: Flag[] = [];
  const add = (key: string, kind: Flag["kind"], row: string, note: string, detail?: string) => out.push({ key, kind, row, note, detail });
  const costs = w.lines.filter((l) => l.side === "expense");

  if (w.lambs === 0 && !w.noProcessing) add("carcass", "missing", "Carcass weights missing", "Carcass weights missing");
  if (!w.noProcessing && !costs.some((l) => /mohawk/i.test(l.name))) add("mohawk", "missing", "Mohawk cost not entered", "Mohawk cost not entered");

  const fuel = costs.filter((l) => /fuel/i.test(l.name)).reduce((s, l) => s + l.cents, ZERO);
  const noted = fuelNotes.filter((n) => n.week_id === w.week).reduce((s, n) => s + cents(n.amount), ZERO);
  if (fuel === ZERO && noted === ZERO && !w.noProcessing) add("fuel", "missing", "Fuel not entered", "Fuel not entered");
  else if (fuel !== ZERO && noted !== ZERO) add("fuel2", "check", "Fuel may be in twice", "Fuel may be in twice", `${money(fuel)} and ${money(noted)}`);
  else if (noted !== ZERO && fuelNotes.some((n) => n.week_id === w.week && /estimat/i.test(n.note))) add("fuelest", "check", "Fuel estimated", "Fuel estimated", money(noted));

  for (const c of w.checks) {
    let m: RegExpExecArray | null;
    if ((m = /^(\d+) invoices? not finalized/.exec(c)))
      add("draft", "check", `Income estimated: ${count(Number(m[1]), "invoice", "invoices")} not finalized`, "Income estimated from packed weights, invoices not finalized", m[1]);
    else if ((m = /^\d+ locations? with orders not packed: (.*)\.$/.exec(c))) add("notpacked", "check", `Ordered, nothing packed: ${m[1]}`, "Ordered, but nothing packed", m[1]);
    else if ((m = /^Price needed: (.*?) \((.*)\)\.$/.exec(c))) add(`price:${m[1]}`, "missing", `Price needed: ${m[1]}`, `Price needed, ${m[1]}`);
    else if ((m = /^The carcass weights have (\d+) lambs; This week's lamb count is (\d+)/.exec(c)))
      add("count", "check", `${m[1]} lambs weighed, ${m[2]} on This week`, "Lambs weighed and This week's count don't match", `${m[1]} and ${m[2]}`);
    else if ((m = /^Freezer box with no price: (.*?)(?: \(serial .*?\))?\. It's/.exec(c))) add(`frz:${m[1]}`, "missing", `Freezer boxes with no price: ${m[1]}`, `Freezer boxes with no price, ${m[1]}`);
    else if ((m = /^Pallet (.*?) \(.*\): no truck run/.exec(c))) add(`pallet:${m[1]}`, "check", "", "Pallets with no truck run or freight carrier", m[1]);
    else if ((m = /^(.*) has no rate for this week\.$/.exec(c))) add(`rate:${m[1]}`, "missing", `No rate: ${m[1]}`, `No rate, ${m[1]}`);
    else if ((m = /^(.*): (\d+) box(?:es)? (?:isn't|aren't) on a pallet/.exec(c))) add(`loose:${m[1]}`, "check", `${m[1]}: boxes not on a pallet`, `${m[1]}, boxes not on a pallet (not counted)`, m[2]);
    // Already said above, or never part of income.
    else if (/^No carcass weights|^No .*mohawk.* cost entered|^Donation receipt/i.test(c)) continue;
    else add(`other:${c}`, "check", c, c.replace(/\.$/, ""));
  }
  // The same thing twice (two boxes of one product) is said once.
  return out.filter((f, i) => out.findIndex((g) => g.key === f.key) === i);
}

/** Expense lines by name, freezer left out; an adjustment is added to its own line. */
export function expenseLines(w: TrendWeek): ExpenseLine[] {
  const by = new Map<string, ExpenseLine>();
  for (const l of w.lines) {
    if (l.side !== "expense" || l.freezer) continue;
    const key = l.key.replace(/^adj:/, "");
    const name = l.name.replace(/^Adjustments to /, "");
    const cur = by.get(key);
    by.set(key, { key, name, cents: (cur?.cents ?? ZERO) + l.cents });
  }
  return [...by.values()].sort((a, b) => (a.cents === b.cents ? a.name.localeCompare(b.name) : a.cents > b.cents ? -1 : 1));
}

const addLines = (all: ExpenseLine[][]): ExpenseLine[] => {
  const by = new Map<string, ExpenseLine>();
  for (const l of all.flat()) by.set(l.key, { ...l, cents: (by.get(l.key)?.cents ?? ZERO) + l.cents });
  return [...by.values()].sort((a, b) => (a.cents > b.cents ? -1 : a.cents < b.cents ? 1 : a.name.localeCompare(b.name)));
};

export const isSale = (w: TrendWeek) => w.lambs > 0 || w.income - w.freezerIn !== ZERO;

/** The last ten finished weeks (their order week is over), oldest first. `current`: the packing Monday of this week. */
export function tenWeeks(input: { weeks: TrendWeek[]; kills: KillDate[]; fuelNotes: FuelNote[]; freezer: FreezerFigures; current: string }): TenWeeks {
  const all = input.weeks.filter((w) => w.week >= FIRST_WEEK && w.week < input.current).sort((a, b) => a.week.localeCompare(b.week));
  const picked = all.filter(isSale).slice(-HOW_MANY);
  const valueAt = (week: string | null) => BigInt(input.freezer.weeks.reduce((s, f) => (week == null || f.week_id <= week ? s + f.change : s), 0));
  const rows: TenRow[] = picked.map((w) => {
    const lines = expenseLines(w);
    const billed = lines.filter((l) => /mohawk/i.test(l.name));
    const mohawk = billed.length ? billed.reduce((s, l) => s + l.cents, ZERO) : null;
    const income = w.income - w.freezerIn;
    const expense = w.expense == null ? null : w.expense - w.freezerOut;
    return {
      week: w.week,
      inv: w.inv,
      label: w.inv == null ? niceDate(w.week) : String(w.inv),
      killDates: [...new Set(input.kills.filter((k) => k.week_id === w.week).map((k) => k.kill_date))].sort(),
      lambs: w.lambs,
      carcassLb: w.carcassLb,
      avgCarcass: w.lambs ? divRound(w.carcassLb, BigInt(w.lambs) * BigInt(10)) : null,
      income,
      expense,
      freezer: w.netFreezer,
      net: w.net,
      netPerLamb: w.net != null && w.lambs ? divRound(w.net, BigInt(w.lambs)) : null,
      mohawk,
      mohawkPerLamb: mohawk != null && w.lambs ? divRound(mohawk, BigInt(w.lambs)) : null,
      freezerValue: valueAt(w.week),
      lines,
      flags: weekFlags(w, input.fuelNotes),
    };
  });

  const inTotal = rows.filter((r) => r.net != null);
  const sum = (f: (r: TenRow) => bigint) => inTotal.reduce((s, r) => s + f(r), ZERO);
  const lambs = inTotal.reduce((s, r) => s + r.lambs, 0);
  const total = {
    lambs,
    carcassLb: sum((r) => r.carcassLb),
    income: sum((r) => r.income),
    expense: sum((r) => r.expense ?? ZERO),
    freezer: sum((r) => r.freezer),
    net: sum((r) => r.net!),
    lines: addLines(inTotal.map((r) => r.lines)),
  };
  const n = BigInt(inTotal.length);
  const average = inTotal.length
    ? {
        /** In tenths. */
        lambs: divRound(BigInt(lambs) * BigInt(10), n),
        // Across every lamb, not an average of the weeks' averages.
        avgCarcass: lambs ? divRound(total.carcassLb, BigInt(lambs) * BigInt(10)) : null,
        income: divRound(total.income, n),
        expense: divRound(total.expense, n),
        freezer: divRound(total.freezer, n),
        net: divRound(total.net, n),
        netPerLamb: lambs ? divRound(total.net, BigInt(lambs)) : null,
      }
    : null;

  // Notes: each thing once, with its weeks.
  const groups = new Map<string, { kind: Flag["kind"]; weeks: { label: string; details: string[] }[] }>();
  for (const r of rows)
    for (const f of r.flags) {
      const g = groups.get(f.note) ?? { kind: f.kind, weeks: [] };
      let wk = g.weeks.find((x) => x.label === r.label);
      if (!wk) g.weeks.push((wk = { label: r.label, details: [] }));
      if (f.detail) wk.details.push(f.detail);
      groups.set(f.note, g);
    }
  const notes = [...groups.entries()]
    .sort(([, a], [, b]) => (a.kind === b.kind ? 0 : a.kind === "missing" ? -1 : 1))
    .map(([note, g]) => `${note}: ${g.weeks.map((w) => (w.details.length ? `${w.label} (${w.details.join(", ")})` : w.label)).join(", ")}.`);
  const left = rows.filter((r) => r.net == null);
  if (left.length) notes.unshift(`Not in the totals, because net can't be worked out yet: ${left.map((r) => r.label).join(", ")}.`);
  // A week with no sales between them still had costs.
  for (const w of all.filter((x) => !isSale(x) && rows.length && x.week > rows[0].week)) {
    const c = expenseLines(w).reduce((s, l) => s + l.cents, ZERO);
    if (c !== ZERO) notes.push(`The week of ${niceDate(w.week)} had no invoices. Its ${money(c)} of costs isn't in the table.`);
  }
  // The freezer's value can move for reasons that aren't in net.
  const stock = rows.flatMap((r) => input.freezer.weeks.filter((f) => f.week_id === r.week && f.stock).map((f) => `${r.label} (${money(BigInt(f.stock))})`));
  const stockNote = stock.length ? `Freezer value also went up when boxes you already had were added to the app: ${stock.join(", ")}. That isn't in freezer change or net.` : null;
  if (stockNote) notes.push(stockNote);
  if (input.freezer.noValue) notes.push(`Not in the freezer value now: ${count(input.freezer.noValue, "box", "boxes")} with no price.`);
  const withMohawk = rows.filter((r) => r.mohawk != null);
  const mohawkTotal = withMohawk.reduce((s, r) => s + r.mohawk!, ZERO);
  const mohawkLambs = withMohawk.reduce((s, r) => s + r.lambs, 0);
  const mohawk = { weeks: withMohawk.length, total: mohawkTotal, perLamb: mohawkLambs ? divRound(mohawkTotal, BigInt(mohawkLambs)) : null };
  return { rows, counted: inTotal.length, total, average, mohawk, freezerNow: valueAt(null), stockNote, incomplete: left.length > 0 || rows.some(willChange), notes };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** "+$12.00", "-$12.00" (a plain hyphen, so the PDF font can print it). */
export const signed = (c: bigint) => `${c > ZERO ? "+" : ""}${money(c)}`;
/** Tenths: 643 → "64.3". */
export const tenths = (v: bigint) => `${v / BigInt(10)}.${v % BigInt(10)}`;
export const killText = (d: string[]) => (d.length ? d.map((x) => `${Number(x.slice(5, 7))}/${Number(x.slice(8))}`).join(", ") : "No date");
/** Something is missing in the week, so its net will change. */
export const willChange = (r: TenRow) => r.flags.some((f) => f.kind === "missing");
/** The flags said on the row ("" for ones only in the notes). */
export const rowFlags = (r: TenRow) => [...new Set(r.flags.map((f) => f.row).filter(Boolean))];

export function subtitle(t: TenWeeks): string {
  if (!t.rows.length) return "No finished weeks yet.";
  const span = t.rows.length === 1 ? t.rows[0].label : `${t.rows[0].label} to ${t.rows[t.rows.length - 1].label}`;
  return t.rows.length < HOW_MANY ? `INV# ${span}. ${count(t.rows.length, "finished week", "finished weeks")} so far; it shows the last ten once there are ten.` : `INV# ${span}, the last ten finished weeks.`;
}

export const FREEZER_VALUE = "Mohawk is already in expenses. Freezer value is what was in the freezer when the week ended, at the value each box went in at (90% of its sale price that day).";
export const HOW_IT_ADDS = "Income minus expenses, plus or minus the freezer change, is net. Freezer change is product put in the freezer less product taken out: it isn't cash.";

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

const plain = (c: bigint | null) => {
  if (c == null) return "";
  const a = c < ZERO ? -c : c;
  return `${c < ZERO ? "-" : ""}${a / HUNDRED}.${(a % HUNDRED).toString().padStart(2, "0")}`;
};

/** One row per week, then Total and Average; every expense line is a column. */
export function csvRows(t: TenWeeks): Record<string, string | number>[] {
  const cols = t.total.lines.concat(t.rows.flatMap((r) => r.lines)).filter((l, i, a) => a.findIndex((x) => x.key === l.key) === i);
  const lines = (ls: ExpenseLine[], by = BigInt(1)) =>
    Object.fromEntries(cols.map((c) => [`Expense: ${c.name}`, plain(divRound(ls.find((l) => l.key === c.key)?.cents ?? ZERO, by))]));
  const out: Record<string, string | number>[] = t.rows.map((r) => ({
    "INV#": r.inv ?? "",
    "Packing Monday": r.week,
    "Kill date": r.killDates.join(" "),
    Lambs: r.lambs,
    "Average carcass (lb)": r.avgCarcass == null ? "" : tenths(r.avgCarcass),
    "Carcass (lb)": plain(r.carcassLb),
    Income: plain(r.income),
    Expenses: plain(r.expense),
    "Freezer change": plain(r.freezer),
    Net: plain(r.net),
    "Net per lamb": plain(r.netPerLamb),
    "Mohawk (in expenses)": plain(r.mohawk),
    "Mohawk per lamb": plain(r.mohawkPerLamb),
    "Freezer value, end of week": plain(r.freezerValue),
    ...lines(r.lines),
    "Missing or estimated": rowFlags(r).join("; "),
  }));
  if (t.average) {
    const note = t.incomplete ? "Incomplete: something is missing in a week above" : "";
    out.push({ "INV#": "Total", Lambs: t.total.lambs, "Carcass (lb)": plain(t.total.carcassLb), Income: plain(t.total.income), Expenses: plain(t.total.expense), "Freezer change": plain(t.total.freezer), Net: plain(t.total.net), "Mohawk (in expenses)": plain(t.mohawk.total), ...lines(t.total.lines), "Missing or estimated": note });
    out.push({
      "INV#": "Average",
      Lambs: tenths(t.average.lambs),
      "Average carcass (lb)": t.average.avgCarcass == null ? "" : tenths(t.average.avgCarcass),
      Income: plain(t.average.income),
      Expenses: plain(t.average.expense),
      "Freezer change": plain(t.average.freezer),
      Net: plain(t.average.net),
      "Net per lamb": plain(t.average.netPerLamb),
      "Mohawk per lamb": plain(t.mohawk.perLamb),
      ...lines(t.total.lines, BigInt(t.counted)),
      "Missing or estimated": note,
    });
    out.push({ "INV#": "Freezer now", "Freezer value, end of week": plain(t.freezerNow) });
  }
  return out;
}
