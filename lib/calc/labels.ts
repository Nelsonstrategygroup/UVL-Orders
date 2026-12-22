// The box label list (SPEC 12.5): one label per planned box, so Kathy can
// print every customer label before packing day. Pure: the print page and the
// "Orders changed since you printed labels" check on Packing and This week
// all build the list here, so they always agree.

import { planBoxes, type BoxSetup } from "./boxes";
import { fmt, num } from "./num";
import { packedWith } from "./packTogether";
import { groupProducts } from "./products";
import type { Qty } from "./types";
import { toProductUnit, unitWord } from "./units";
import { freezerPart, freshPart } from "./fromFreezer";
import { pullText, shortText, type LinePull } from "./freezerPull";

export type LabelProduct = {
  id: string;
  name: string;
  /** Printed on the label; blank means the name. */
  label_name?: string | null;
  unit: string;
  lb_per_unit?: number | null;
  /** A remainder up to this many lb goes in the last full box (Le Trim). */
  fold_in_lb?: number | null;
  group_name: string;
  sort: number;
  /** Packed in one box with the products of the same name (Organs); blank: on its own. */
  packed_with?: string | null;
};

export type LabelOrder = {
  /** Report line 1: "PCC #02 Kirkland". */
  customer: string;
  /** For printed labels: the customer (keeps label numbers stable), its name ("PCC"), and location ("#02 Kirkland", or ""). */
  customerId?: string;
  name?: string;
  location?: string;
  /** Pallet group order, then name: customers sort by this. */
  sortKey: string;
  lines: Qty;
  units?: Record<string, string>;
  /** From freezer parts of the lines, in the same units (12/11/26): their boxes print on their own "From freezer" labels. */
  freezer?: Qty;
  /**
   * The freezer boxes each freezer part comes from, by product (12/13/26; lib/calc/freezerPull.ts):
   * one label per box, oldest first, saying which box to pull. Missing: the freezer part is boxed like fresh.
   */
  freezerPulls?: Record<string, LinePull>;
  /** The store's planned pallet ("P3"; Pallets > Plan pallets), printed on its labels; null: none planned. Left out where the labels aren't printed (This week's check). */
  pallet?: string | null;
};

export type LabelRow = {
  customer: string;
  /** Label line 2: "10 Single Pack Rack (Cap ON)", "45 lb Le Trim", "6 packs Front Shanks". */
  line2: string;
  /** The same, in parts for the printed label: "6", "packs" (or "lb", or ""), and the product's label name. */
  qty: string;
  unit: string;
  product: string;
  /** A piece product taken in pounds: what was ordered, after the count and smaller, on box 1 only ("120 lb ordered"; Lucas, 11/7/26). */
  ordered?: string;
  boxType: string;
  /** The box type id (box_types.id); null when no box size is worked out. */
  boxTypeId: string | null;
  /** "1 of 2" when the customer gets more than one box of this product; "" for one. */
  ofN: string;
  /** No box size worked out (no usable box limit): one label for the customer, box "?". */
  noBox?: boolean;
  /** Which box of this customer's order of this product, and how many boxes ("Box 1 of 2"). */
  boxNo: number;
  boxCount: number;
  /** customer|product|box: what a label number belongs to, so numbers survive order changes. */
  key: string;
  /** The printed label's customer name and location ("PCC" / "#02 Kirkland"). */
  name: string;
  location: string;
  /** Fingerprint of what the label says, to tell when it changed after printing (its pallet included: a store moved to another pallet needs its labels again). */
  print: string;
  /** The planned pallet printed top left ("P3"), or null for "P___". */
  pallet: string | null;
  /**
   * Packed together (Heart, Liver, Kidney): the label has a line for each of
   * them, ordered or not: its name, what was ordered, and "Sent: ____" for
   * Kathy to write what she sends once she knows how many came off the lambs
   * (Kathy, 11/11/26), and "Box ___ of ___".
   */
  writeIn?: WriteIn[];
  /** A box filled from the freezer (12/11/26): marked FROM FREEZER, printed on its own sheet at the end. */
  fromFreezer?: boolean;
  /** Which freezer box to pull: "Pull 2629210156 · packed 10/19/26 · lot 111326" (12/13/26). */
  pull?: string;
  /** The freezer box (freezer_boxes.id) the label says to pull. */
  boxId?: string;
  /** Not enough in the freezer: "Short: 4 racks not in freezer". */
  short?: string;
};

/** One line on a packed-together label: "Heart  ordered 4 pk  Sent: ____". */
export type WriteIn = { name: string; ordered: string };

export type LabelTable = {
  product: LabelProduct;
  group: string;
  rows: LabelRow[];
  /** Pieces or packs with no weight per piece: the 45 lb limit can't be checked. */
  weightUnknown: boolean;
  /** Some rows have no box size yet (shown with "?" and a note under the heading). */
  noBox: boolean;
  /** Packed together (Organs): one write-in label per store; these tables come last. */
  together?: boolean;
  /** The box label category it prints in ("Legs"; lib/calc/labelCategories.ts); "" or missing: none set up. */
  category?: string;
  /** Boxes filled from the freezer (12/11/26): these tables come after every other. */
  fromFreezer?: boolean;
  /** A freezer table's own category ("Legs"), while `category` is "Freezer pull": its sheets start by it (12/13/26). */
  subCategory?: string;
};

export type LabelList = {
  tables: LabelTable[];
  /** Products with at least one line that has no box size yet, in table order. */
  noBoxProducts: string[];
  /** Every label, including one per customer for lines with no box size. */
  total: number;
  /** Any table where the 45 lb limit can't be checked (no weight per piece). */
  weightUnknown: boolean;
  /** Fingerprint of every label, to tell when orders change after printing. */
  hash: string;
};

/** Line 1 for a chain store: the chain and the store, store number kept ("PCC #02 Kirkland"; Lucas, 10/21/26). */
export function labelCustomer(name: string, parentName: string | null | undefined): string {
  if (!parentName) return name.trim();
  return `${parentName.trim()} ${name.trim()}`;
}

/** "45 lb Le Trim", "6 packs Front Shanks" (shanks count in packs), "10 Single Pack Rack". */
const amountText = (n: number, unit: string, name: string) =>
  unit === "lb" ? `${fmt(n)} lb ${name}` : unit === "pack" ? `${fmt(n)} ${unitWord("pack", n)} ${name}` : `${fmt(n)} ${name}`;

function hash(t: string): string {
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  return String(h >>> 0);
}

export function labelList(orders: LabelOrder[], products: Map<string, LabelProduct>, boxes: BoxSetup): LabelList {
  const sorted = [...orders].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  const ordered = new Set(sorted.flatMap((o) => Object.keys(o.lines).filter((k) => num(o.lines[k]) > 0)));
  const tables: LabelTable[] = [];
  const frozenTables: LabelTable[] = [];

  for (const g of groupProducts([...products.values()].filter((p) => ordered.has(p.id)))) {
    for (const p of g.products) {
      // Packed together (Organs, Lucas 10/29/26): one box per store, one label, no box size.
      const members = packedWith(p.id, products);
      if (members.length > 1) {
        if (p.id !== members.find((id) => ordered.has(id))) continue;
        const lead = members[0];
        const groupLabel = members.map((id) => products.get(id)?.name ?? id).join(", ");
        const table: LabelTable = { product: { ...p, id: lead, name: groupLabel }, group: g.group, rows: [], weightUnknown: false, noBox: false, together: true };
        for (const o of sorted) {
          const parts = members
            .filter((id) => num(o.lines[id]) > 0)
            .map((id) => {
              const q = num(o.lines[id]);
              const pr = products.get(id);
              return (o.units?.[id] ?? pr?.unit) === "lb" ? `${fmt(q)} lb ${pr?.name ?? id}` : `${fmt(q)} ${pr?.name ?? id}`;
            });
          if (!parts.length) continue;
          // A line for every one of them, in the group's order (Heart, Liver, Kidney), ordered or not:
          // Kathy sends what came off the lambs, which may include one the store didn't order (11/11/26).
          const writeIn = members.map((id) => {
            const pr = products.get(id);
            const word = ((pr?.label_name ?? "").trim() || pr?.name || id).trim();
            const u = o.units?.[id] ?? pr?.unit;
            const q = fmt(num(o.lines[id]));
            return { name: word, ordered: u === "pack" ? `${q} pk` : u === "lb" ? `${q} lb` : q };
          });
          const name = o.name ?? o.customer;
          const location = o.location ?? "";
          const line2 = parts.join(", ");
          table.rows.push({
            customer: o.customer,
            line2,
            qty: "",
            unit: "",
            product: groupLabel,
            boxType: "",
            boxTypeId: null,
            ofN: "",
            boxNo: 1,
            boxCount: 1,
            key: `${o.customerId ?? o.customer}|${lead}|1`,
            name,
            location,
            print: hash([name, location, line2, "", 1, 1, o.pallet ?? ""].join("|")),
            pallet: o.pallet ?? null,
            writeIn,
          });
        }
        if (table.rows.length) tables.push(table);
        continue;
      }
      const fresh = plainTable(p, g.group, (o) => freshPart(num(o.lines[p.id]), o.freezer?.[p.id]), false);
      if (fresh.rows.length) tables.push(fresh);
      // From freezer (12/11/26): the freezer part's boxes, on their own table, printed last.
      if (sorted.some((o) => freezerPart(num(o.lines[p.id]), o.freezer?.[p.id]) > 0)) {
        const fz = plainTable(p, g.group, (o) => freezerPart(num(o.lines[p.id]), o.freezer?.[p.id]), true);
        if (fz.rows.length) frozenTables.push(fz);
      }
    }
  }

  /** One product's boxes: `qOf` is how much of each customer's line (in the line's unit) goes in them. */
  function plainTable(p: LabelProduct, group: string, qOf: (o: LabelOrder) => number, fromFreezer: boolean): LabelTable {
      const label = (p.label_name ?? "").trim() || p.name;
      const table: LabelTable = { product: p, group, rows: [], weightUnknown: false, noBox: false, ...(fromFreezer ? { fromFreezer: true } : {}) };
      const keyId = fromFreezer ? `${p.id}~freezer` : p.id;
      const row = (
        o: LabelOrder,
        n: number,
        unit: string,
        boxType: string,
        boxNo: number,
        boxCount: number,
        noBox?: boolean,
        boxTypeId: string | null = null,
        extra: Pick<LabelRow, "pull" | "boxId" | "short"> = {},
      ): LabelRow => {
        const name = o.name ?? o.customer;
        const location = o.location ?? "";
        const ofN = boxCount > 1 ? `${boxNo} of ${boxCount}` : "";
        // Taken in pounds, counted in pieces: the pounds ordered, on box 1 only.
        const taken = o.units?.[p.id];
        const ordered = boxNo === 1 && taken === "lb" && p.unit !== "lb" ? `${fmt(qOf(o))} lb ordered` : undefined;
        const line2 = amountText(n, unit, label) + (ordered ? ` (${ordered})` : "");
        return {
          customer: o.customer,
          line2,
          qty: fmt(n),
          unit: unit === "each" ? "" : unitWord(unit, n),
          product: label,
          ...(ordered ? { ordered } : {}),
          boxType,
          boxTypeId,
          ofN,
          ...(noBox ? { noBox: true } : {}),
          boxNo,
          boxCount,
          key: `${o.customerId ?? o.customer}|${keyId}|${boxNo}`,
          name,
          location,
          print: hash([name, location, line2, boxType, boxNo, boxCount, o.pallet ?? "", ...(fromFreezer ? ["FROM FREEZER", extra.pull ?? "", extra.short ?? ""] : [])].join("|")),
          pallet: o.pallet ?? null,
          ...(fromFreezer ? { fromFreezer: true } : {}),
          ...extra,
        };
      };
      // A line no box can be worked out for still gets one label, with box "?" (Lucas, 10/21/26).
      const noBoxRow = (o: LabelOrder, n: number, unit: string) => {
        table.rows.push(row(o, n, unit, "?", 1, 1, true));
        table.noBox = true;
      };
      for (const o of sorted) {
        const q = qOf(o);
        if (!(q > 0)) continue;
        // From freezer with its boxes worked out (12/13/26): a label per freezer box, oldest first.
        const lp = fromFreezer ? o.freezerPulls?.[p.id] : undefined;
        if (lp) {
          const labels: { n: number; type: string; typeId: string | null; extra: Pick<LabelRow, "pull" | "boxId" | "short"> }[] = [];
          for (const pl of lp.pulls) {
            const extra = { pull: pullText(pl.box), boxId: pl.box.id };
            // A box with its own barcode goes as it is; a record with none (several boxes typed in as one) is boxed like fresh.
            const plan = pl.box.serial ? null : planBoxes(pl.covers, p, boxes.limits.get(p.id) ?? [], boxes.types, boxes.capLb);
            if (!plan || plan.notBoxed || plan.problem || !plan.boxes.length) labels.push({ n: pl.covers, type: "", typeId: null, extra });
            else for (const b of plan.boxes) labels.push({ n: b.amount, type: b.typeName, typeId: b.typeId, extra });
          }
          if (lp.short > 0) labels.push({ n: lp.short, type: "", typeId: null, extra: { short: shortText(lp.short, p.unit === "each" ? "" : unitWord(p.unit, lp.short)) } });
          labels.forEach((l, i) => table.rows.push(row(o, l.n, p.unit, l.type, i + 1, labels.length, false, l.typeId, l.extra)));
          continue;
        }
        const taken = o.units?.[p.id];
        const amount = toProductUnit(q, taken, { unit: p.unit, lb_per_unit: p.lb_per_unit ?? null });
        if (!(amount > 0)) {
          noBoxRow(o, q, taken ?? p.unit);
          continue;
        }
        const plan = planBoxes(amount, p, boxes.limits.get(p.id) ?? [], boxes.types, boxes.capLb);
        if (plan.notBoxed) continue; // never boxed (Carcass Lamb): no labels
        if (plan.problem) {
          noBoxRow(o, amount, p.unit);
          continue;
        }
        if (plan.weightUnknown) table.weightUnknown = true;
        plan.boxes.forEach((b, i) => table.rows.push(row(o, b.amount, p.unit, b.typeName, i + 1, plan.boxes.length, false, b.typeId)));
      }
      return table;
  }

  tables.push(...frozenTables);

  // Packed-together labels last, so they print as one batch (Lucas, 10/31/26).
  // From freezer after everything (12/11/26): they go to the freezer, not the cutting floor.
  tables.sort((a, b) => Number(!!a.fromFreezer) - Number(!!b.fromFreezer) || Number(!!a.together) - Number(!!b.together));
  const total = tables.reduce((n, t) => n + t.rows.length, 0);
  // Order-independent: the same labels give the same fingerprint on every screen.
  // Freezer parts by what was ordered, not by their boxes, so every screen agrees whether or not it knows the freezer (12/13/26).
  const canon = [
    ...tables.filter((t) => !t.fromFreezer).flatMap((t) => t.rows.map((r) => `${t.product.id}|${r.customer}|${r.line2}|${r.boxType}|${r.ofN}`)),
    ...sorted.flatMap((o) =>
      Object.keys(o.freezer ?? {})
        .filter((pid) => products.has(pid) && freezerPart(num(o.lines[pid]), o.freezer?.[pid]) > 0)
        .map((pid) => `${pid}~freezer|${o.customer}|${fmt(freezerPart(num(o.lines[pid]), o.freezer?.[pid]))}`),
    ),
  ]
    .sort()
    .join("\n");
  return {
    tables,
    noBoxProducts: tables.filter((t) => t.noBox).map((t) => t.product.name),
    total,
    weightUnknown: tables.some((t) => t.weightUnknown),
    hash: hash(canon),
  };
}

/** A report row's label number and print state, from the database (box_labels). */
export type StoredLabel = { number: number; printed_at: string | null; printed_print: string | null; printed_by_name: string | null };

/** Printed, and not changed since: or changed since printed, so it needs printing again. */
export function labelState(row: Pick<LabelRow, "print">, stored: StoredLabel | undefined): { printed: boolean; changed: boolean } {
  const printed = !!stored?.printed_at;
  return { printed, changed: printed && stored!.printed_print !== row.print };
}

/** Every box row of the report, in report order (grouped by product), as the labels to print. */
export function reportLabels(list: LabelList): (LabelRow & { productId: string; category: string; subCategory?: string })[] {
  return list.tables.flatMap((t) =>
    t.rows.map((r) => ({ ...r, productId: t.product.id, category: t.category ?? "", ...(t.subCategory != null ? { subCategory: t.subCategory } : {}) })),
  );
}
