// "What's missing" (Lucas, 12/28/26; SPEC 23): what the ten-week trend still
// needs, for the accountant to fill in. The same weeks as the trend, plus this
// week. Everything comes from the Weekly P&L's own results, so an item drops
// off once it's entered. Read only: an estimate here is a guide for checking a
// bill and is never counted anywhere.
//
// Invoices not finalized are left out on purpose (Lucas, 12/28/26).
//
// Each part of an item has a key that says exactly what was seen, amounts
// included. "Checked, this is right" saves the key, so when an amount changes
// the item comes back.

import { niceDate } from "../dates";
import type { CategoryLine, PackedLine } from "./pnl";
import type { PnlCheck } from "./pnlDetail";
import { TRUCK_RUNS_ON } from "./truck";
import { divRound, money, type TrendWeek } from "./pnlTrends";
import { lineTotalCents, PRICE_UNIT_SHORT, priceFor, priceText, type PriceRow } from "./prices";
import { expenseLines, FIRST_WEEK, HOW_MANY, isSale, killText, weekFlags, type FuelNote } from "./tenWeeks";

const ZERO = BigInt(0);

export type NoPriceLine = { productId: string; product: string; customerId: string; chainId: string | null; location: string; quantity: string | null; unit: "lb" | "case" | "each" | null; boxes: number };
export type NoPriceBox = { productId: string; product: string; lb: number | null };

export type MissWeek = {
  t: TrendWeek;
  killDates: string[];
  checks: PnlCheck[];
  /** Packed with no price for that customer. */
  noPrice: NoPriceLine[];
  /** In or out of the freezer with no price. */
  noPriceBoxes: NoPriceBox[];
  categories: CategoryLine[];
  /** Pallets no truck run or carrier covers: the places on each. */
  pallets: { tag: string; places: string }[];
  /** Ordered, and nothing packed. */
  notPacked: { customerId: string; name: string; lines: Pick<PackedLine, "description" | "ordered_qty" | "ordered_unit">[] }[];
  /** Everyone with an order or an invoice this week. */
  orderedBy: string[];
};

export type MissInput = {
  weeks: MissWeek[];
  fuelNotes: FuelNote[];
  prices: PriceRow[];
  /** The product whose price this one uses (Kidney uses Heart's), or itself. */
  priceAs: (productId: string) => { id: string; name: string };
  /** Customers to ask about when a week has no order from them (Emerson), each with its locations. */
  watch: { id: string; name: string; ids: string[] }[];
  categoryName: (id: string) => string;
  /** The percent categories' bases. */
  baseOf: (categoryId: string) => string[];
  /** This week's packing Monday, and today. */
  current: string;
  today: string;
};

export type Part = { key: string; /** "3005", or "" for every week. */ inv: string; /** What was checked, in words. */ label: string };
export type Item = {
  id: string;
  what: string;
  /** What the app has now. */
  now: string;
  parts: Part[];
  /** "Checked, this is right" is offered. Not for a missing cost or price: that clears when it's entered. */
  canCheck: boolean;
  href: string;
  link: string;
};
/** What the accountant writes in: the PDF's blank. */
export type Blank = "bill" | "amount" | "price" | "zero" | "answer";
export type SectionId = "mohawk" | "fuel" | "prices" | "zero" | "set" | "questions";
export type Section = { id: SectionId; title: string; intro: string; blank: Blank; items: Item[] };
export type GlanceRow = { inv: string; kill: string; lambs: number; mohawk: string; fuel: string };
export type Missing = { span: string; glance: GlanceRow[]; sections: Section[] };

/** A saved "Checked, this is right". */
export type CheckedRow = { id: string; item_key: string; label: string; checked_by_name: string; checked_at: string };

const MISSING = "Missing";
const label = (w: TrendWeek) => (w.inv == null ? `Week of ${niceDate(w.week)}` : String(w.inv));
const day = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${d.slice(2, 4)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lbText = (n: number) => `${Math.round(n * 100) / 100} lb`;

/** The weeks on the report: the trend's last ten finished weeks and this one, and any week between them with costs and no sales. */
export function reportWeeks(weeks: MissWeek[], current: string): { rows: MissWeek[]; gaps: MissWeek[] } {
  const all = weeks.filter((w) => w.t.week >= FIRST_WEEK && w.t.week <= current).sort((a, b) => a.t.week.localeCompare(b.t.week));
  const rows = [...all.filter((w) => isSale(w.t) && w.t.week < current).slice(-HOW_MANY), ...all.filter((w) => isSale(w.t) && w.t.week === current)];
  const gaps = rows.length ? all.filter((w) => !isSale(w.t) && w.t.week > rows[0].t.week && w.t.week < current) : [];
  return { rows, gaps };
}

/** A set charge in words, from its rate. */
function rateText(l: CategoryLine, bases: string): string {
  const r = l.rate;
  if (!r) return "No rate";
  if (l.method === "fixed_weekly") return `${money(l.calc ?? ZERO)} a week`;
  if (l.method === "percent_category") return `${Number(r.percent)}% of ${bases || "other costs"}: ${money(l.calc ?? ZERO)} a week`;
  if (l.method === "freight_pallet") return `${priceText(r.amount ?? 0)} a pallet`;
  if (l.freight?.basis === "net") return `${priceText(r.amount ?? 0)} a lb of meat`;
  const box = Number(r.per_box_lb ?? 0);
  const pallet = Number(r.per_pallet_lb ?? 0);
  return `${priceText(r.amount ?? 0)} a lb. ${box || pallet ? `Adds ${box} lb a box and ${pallet} lb a pallet.` : "The weight of the boxes and pallets themselves is set to 0."}`;
}

const rateKey = (l: CategoryLine) => {
  const r = l.rate;
  return r ? [r.id, r.amount ?? "", r.percent ?? "", r.parts.map((p) => `${p.amount}/${p.per}`).join("+"), r.per_box_lb ?? "", r.per_pallet_lb ?? ""].join("|") : "none";
};

export function whatsMissing(x: MissInput): Missing {
  const { rows, gaps } = reportWeeks(x.weeks, x.current);
  const mohawk: Item[] = [];
  const fuel: Item[] = [];
  const prices: Item[] = [];
  const questions: Item[] = [];
  const glance: GlanceRow[] = [];

  // Mohawk: the average per lamb of the weeks that have it, as a guide only.
  const mohawkOf = (w: MissWeek) => w.t.lines.filter((l) => l.side === "expense" && /mohawk/i.test(l.name)).reduce((s, l) => s + l.cents, ZERO);
  const has = rows.filter((w) => w.t.lambs > 0 && mohawkOf(w) > ZERO);
  const hasLambs = has.reduce((s, w) => s + w.t.lambs, 0);
  const hasCents = has.reduce((s, w) => s + mohawkOf(w), ZERO);
  // To the nearest $10: it isn't a bill.
  const estimate = (lambs: number) => (hasLambs ? divRound(hasCents * BigInt(lambs), BigInt(hasLambs) * BigInt(1000)) * BigInt(1000) : null);
  const about = (c: bigint) => money(c).replace(/\.00$/, "");

  const one = (list: Item[], w: MissWeek, key: string, what: string, now: string, canCheck: boolean, href: string, link: string) =>
    list.push({ id: `${key}:${w.t.week}`, what, now, parts: [{ key: `${key}:${w.t.week}`, inv: label(w.t), label: `${label(w.t)}: ${what}${now ? ` ${now}` : ""}` }], canCheck, href, link });

  let guessed = ZERO;
  for (const w of rows) {
    const { t } = w;
    const entries = `/pnl/entries?week=${t.week}`;
    const flags = new Map(weekFlags(t, x.fuelNotes).map((f) => [f.key, f]));
    const fuelIn = t.lines.filter((l) => l.side === "expense" && /fuel/i.test(l.name)).reduce((s, l) => s + l.cents, ZERO);
    const paid = mohawkOf(w);

    if (flags.has("mohawk")) {
      const e = t.lambs ? estimate(t.lambs) : null;
      if (e != null) guessed += e;
      one(mohawk, w, "mohawk", `Killed ${killText(w.killDates)}, ${plural(t.lambs, "lamb")}`, e == null ? MISSING : `${MISSING}. Estimate: about ${about(e)}`, false, entries, "Add it");
    }
    if (flags.has("fuel")) one(fuel, w, "fuel", "Truck fuel", MISSING, false, entries, "Add it");
    const two = flags.get("fuel2");
    if (two) one(fuel, w, `fuel2:${two.detail}`, "Fuel may be in twice.", `${two.detail}. If both are the same fuel, one should come out.`, true, entries, "Look at it");
    const est = flags.get("fuelest");
    if (est) one(fuel, w, `fuelest:${est.detail}`, "Fuel is an estimate.", `${est.detail}`, true, entries, "Look at it");
    if (flags.has("carcass")) one(questions, w, "carcass", "Carcass weights are missing, so the week has no net yet.", "", false, `/carcass-weights?week=${t.week}`, "Carcass weights");

    glance.push({
      inv: label(t),
      kill: killText(w.killDates),
      lambs: t.lambs,
      mohawk: flags.has("mohawk") ? MISSING : t.noProcessing && paid === ZERO ? "No processing" : money(paid),
      fuel: flags.has("fuel") ? MISSING : two ? two.detail! : est ? `${est.detail} estimate` : money(fuelIn),
    });

    for (const n of w.notPacked) {
      const lines = n.lines.map((l) => `${Number(l.ordered_qty ?? 0)} ${l.description}`).join(" and ");
      one(questions, w, `notpacked:${n.customerId}:${lines}`.slice(0, 400), `${n.name} ordered ${lines || "product"}. Nothing is recorded as packed. Was it sold, and for how much?`, "", true, `/packing?week=${t.week}`, "Packing");
    }
    for (const c of x.watch)
      if (!c.ids.some((id) => w.orderedBy.includes(id))) one(questions, w, `noorder:${c.id}`, `Nothing is ordered for ${c.name}. Is that right?`, "", true, `/orders?week=${t.week}`, "Orders");
    for (const c of w.checks) {
      // Said above or below, or left out on purpose (invoices, donation receipts).
      if (/^(donations|invoices|notpacked|sheet|butcher)$|^(price|ship|freezer):/.test(c.key) && !(c.key.startsWith("freezer:") && !/^Freezer box with no price/.test(c.text))) continue;
      if (c.key === "lambs") {
        const m = /have (\d+) lambs; .* is (\d+)/.exec(c.text);
        one(questions, w, `count:${m?.[1]}:${m?.[2]}`, m ? `${m[1]} lambs were weighed. The app's count for the week is ${m[2]}. Which did Mohawk bill for?` : c.text, "", true, `/carcass-weights?week=${t.week}`, "Carcass weights");
      } else {
        const gone = c.key.startsWith("rate:");
        one(questions, w, `other:${c.text}`.slice(0, 400), c.text, "", !gone, c.href ?? entries, c.link ?? "Look at it");
      }
    }
  }

  // Products with no price: one line per product, with every week and place.
  type Group = { product: string; ids: Set<string>; lines: { w: MissWeek; l: NoPriceLine }[]; boxes: { w: MissWeek; b: NoPriceBox }[] };
  const groups = new Map<string, Group>();
  const group = (kind: string, id: string, product: string) => {
    const k = `${kind}:${id}`;
    if (!groups.has(k)) groups.set(k, { product, ids: new Set([id]), lines: [], boxes: [] });
    return groups.get(k)!;
  };
  for (const w of rows) {
    for (const l of w.noPrice) group("price", l.productId, l.product).lines.push({ w, l });
    for (const b of w.noPriceBoxes) group("freezer", b.productId, b.product).boxes.push({ w, b });
  }
  for (const [key, g] of groups) {
    const id = [...g.ids][0];
    const as = x.priceAs(id);
    const uses = as.id === id ? "" : `Uses ${as.name}'s price: `;
    const invs = [...new Set([...g.lines, ...g.boxes].map((e) => label(e.w.t)))];
    const parts = invs.map((inv) => ({ key: `${key}:${inv}`, inv, label: `${inv}: ${g.product} has no price` }));
    if (g.lines.length) {
      const boxes = g.lines.reduce((s, e) => s + e.l.boxes, 0);
      const unit = g.lines[0].l.unit;
      const qty = g.lines.reduce((s, e) => s + Number(e.l.quantity ?? 0), 0);
      const where = invs.map((inv) => `${g.lines.filter((e) => label(e.w.t) === inv).map((e) => e.l.location).join(", ")}${invs.length > 1 ? ` (${inv})` : ""}`).join("; ");
      // The price there is today, if one was added since: it starts after the sale.
      const found = g.lines.map((e) => priceFor(x.prices, as.id, e.l.customerId, x.today, e.l.chainId));
      const same = found[0] && found.every((p) => p && String(p.price) === String(found[0]!.price)) ? found[0] : null;
      let now = `${uses}None`;
      if (same && unit) {
        const sum = g.lines.reduce((s, e) => s + (e.l.quantity == null ? ZERO : lineTotalCents(e.l.quantity, same.price)), ZERO);
        now = `${uses}${priceText(same.price)}${PRICE_UNIT_SHORT[unit]}, but only from ${day(same.effective_from)}. At that price, income goes up ${money(sum)}.`;
      } else if (found.some(Boolean)) now = `${uses}Some of these have a price now, but it starts later.`;
      prices.push({ id: key, what: `${g.product}, ${unit === "lb" ? lbText(qty) : unit === "each" ? `${qty} pieces` : plural(boxes, "case")}: ${where}`, now, parts, canCheck: false, href: "/setup/prices", link: "Prices" });
    } else {
      const lb = g.boxes.every((e) => e.b.lb != null) ? `, ${lbText(g.boxes.reduce((s, e) => s + e.b.lb!, 0))}` : "";
      const p = priceFor(x.prices, as.id, null, x.today);
      
      prices.push({ id: key, what: `${g.product} in the freezer, ${plural(g.boxes.length, "box", "boxes")}${lb}`, now: p ? `${uses}${priceText(p.price)}, but only from ${day(p.effective_from)}` : `${uses}None`, parts, canCheck: false, href: "/setup/prices", link: "Prices" });
    }
  }

  // Expense lines with nothing in any week, and set amounts to check against bills.
  const zero: Item[] = [];
  const set: Item[] = [];
  const last = rows[rows.length - 1];
  for (const l of last?.categories ?? []) {
    if (!l.active) continue;
    // Truck runs are set aside for now, so a cost per run at $0 isn't a gap (12/29/26).
    if (l.method === "per_truck_run" && !TRUCK_RUNS_ON) continue;
    const entered = l.method === "entered" || l.method === "per_truck_run";
    if (entered && !/mohawk|fuel/i.test(l.name) && l.name !== "Other") {
      const any = rows.some((w) => w.categories.some((c) => c.categoryId === l.categoryId && (c.total == null || c.total !== ZERO || c.entries > 0)));
      if (any) continue;
      const perRun = l.method === "per_truck_run";
      const now = perRun ? `$0 in every week${l.rate?.amount != null ? `. Set at ${priceText(l.rate.amount)} a truck run, but no truck run counts it` : ""}` : "$0 in every week";
      zero.push({ id: `zero:${l.categoryId}`, what: l.name, now, parts: [{ key: `zero:${l.categoryId}${perRun ? `:${rateKey(l)}` : ""}`, inv: "", label: `${l.name} really is $0` }], canCheck: true, href: perRun ? "/truck-runs" : "/pnl/entries", link: perRun ? "Truck runs" : "Add it" });
    }
    if (["fixed_weekly", "percent_category", "freight_weight", "freight_pallet"].includes(l.method) && l.rate && !/fuel/i.test(l.name)) {
      // Truck fuel is checked against the real charges on its own page (/pnl/fuel).
      const now = rateText(l, x.baseOf(l.categoryId).map(x.categoryName).join(", "));
      set.push({ id: `set:${l.categoryId}`, what: l.name, now, parts: [{ key: `set:${l.categoryId}:${rateKey(l)}`.slice(0, 500), inv: "", label: `${l.name}: ${now}` }], canCheck: true, href: "/setup/lamb-cost", link: "P&L Setup" });
    }
  }
  // Pallets nobody is down as delivering: one line per place, with its weeks.
  const places = new Map<string, Part[]>();
  for (const w of rows)
    for (const p of w.pallets) {
      const list = places.get(p.places) ?? [];
      const key = `pallet:${w.t.week}:${p.places}`.slice(0, 500);
      if (!list.some((q) => q.key === key)) list.push({ key, inv: label(w.t), label: `${label(w.t)}: ${p.places}, who delivered it` });
      places.set(p.places, list);
    }
  for (const [name, parts] of places)
    set.push({ id: `pallet:${name}`, what: `Delivery to ${name}`, now: "No truck run or freight carrier recorded. Who delivered it, and was there a cost not listed here?", parts, canCheck: true, href: "/truck-runs", link: "Truck runs" });

  // A week with costs and no sales: they're in no week on the trend.
  for (const w of gaps) {
    const c = expenseLines(w.t).reduce((s, l) => s + l.cents, ZERO);
    if (c !== ZERO) one(questions, w, `gap:${money(c)}`, `No invoices, but ${money(c)} of costs. They're in no week on the trend. Should they be?`, "", true, `/pnl/detail?week=${w.t.week}`, "P&L detail");
  }

  const perLamb = hasLambs ? money(divRound(hasCents, BigInt(hasLambs))) : null;
  return {
    span: rows.length ? (rows.length === 1 ? `INV# ${label(rows[0].t)}` : `INV# ${label(rows[0].t)} to ${label(last.t)}`) : "",
    glance,
    sections: [
      {
        id: "mohawk",
        title: "Mohawk processing cost",
        intro: guessed ? `The estimate uses ${perLamb} a lamb, the average of the ${plural(has.length, "week")} entered. It's only a guide for checking the bill. Together they're about ${about(guessed)}, and net is too high by about that much.` : "",
        blank: "bill",
        items: mohawk,
      },
      { id: "fuel", title: "Truck fuel", intro: "", blank: "amount", items: fuel },
      { id: "prices", title: "Product with no price, counted as $0 now", intro: "", blank: "price", items: prices.sort((a, b) => a.parts[0].inv.localeCompare(b.parts[0].inv)) },
      { id: "zero", title: "Expense lines with $0 in every week", intro: "These may be right, or the bills may never have been entered.", blank: "zero", items: zero },
      { id: "set", title: "Set amounts to check against real bills", intro: "", blank: "answer", items: set },
      { id: "questions", title: "Questions to settle", intro: "", blank: "answer", items: questions },
    ],
  };
}

/** Leave out what's been checked. An item with several weeks keeps the ones not checked yet. */
export function openSections(m: Missing, checked: Pick<CheckedRow, "item_key">[]): Section[] {
  const done = new Set(checked.map((c) => c.item_key));
  return m.sections
    .map((s) => ({ ...s, items: s.items.map((i) => (i.canCheck ? { ...i, parts: i.parts.filter((p) => !done.has(p.key)) } : i)).filter((i) => i.parts.length) }))
    .filter((s) => s.items.length);
}

/** The checks that still apply (what was checked hasn't changed), newest first. */
export function checkedNow(m: Missing, checked: CheckedRow[]): CheckedRow[] {
  const keys = new Set(m.sections.flatMap((s) => s.items.filter((i) => i.canCheck).flatMap((i) => i.parts.map((p) => p.key))));
  return checked.filter((c) => keys.has(c.item_key)).sort((a, b) => b.checked_at.localeCompare(a.checked_at));
}

/** "3005, 3008", with three or more in a row as "3001 to 3009". */
export function weeksText(i: Item): string {
  const runs: string[][] = [];
  for (const inv of new Set(i.parts.map((p) => p.inv).filter(Boolean))) {
    const run = runs[runs.length - 1];
    if (run && Number(inv) === Number(run[run.length - 1]) + 1) run.push(inv);
    else runs.push([inv]);
  }
  return runs.map((r) => (r.length > 2 ? `${r[0]} to ${r[r.length - 1]}` : r.join(", "))).join(", ");
}
