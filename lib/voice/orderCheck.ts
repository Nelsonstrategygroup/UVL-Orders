// check_order: turn an order as it was said into real products, units and
// amounts, with one sentence to read back and the questions to ask first.
// Saves nothing. Pure, so it can be tested; the route passes in the catalog,
// the spoken names (product_aliases) and the location's recent orders.
//
// Problems (block saving): a product that can't be matched, a unit it isn't
// sold in, an amount that isn't a positive number, or a part pack or piece.
// Questions (ask first, don't block): several products fit, an amount off the
// product's step (Le Trim: 10 lb steps; since 12/21/26), an amount far from
// what they usually order (more than 3 times, or under a third), an amount
// that could be misheard (fifteen / fifty), single pieces of a pack product,
// the same product twice, a location with no orders before, a customer whose
// voice orders are checked with Kathy (customers.voice_check).

import { orderable } from "../calc/caseItems";
import { stepIn } from "../orders";
import { numberWords } from "./words";

export type CatalogProduct = {
  id: string;
  name: string;
  short_name: string | null;
  /** How it's said out loud (Setup > Products); blank: the name. */
  spoken_name?: string | null;
  unit: string;
  alt_unit: string | null;
  order_step: number | null;
  pieces_per_pack: number | null;
  lb_per_unit: number | null;
  packed_with: string | null;
  active: boolean;
  /** A case of that product (ground lamb, 12/22/26). */
  case_of?: string | null;
  /** Not offered on new orders: never matched. */
  hide_from_orders?: boolean;
};
export type Alias = { product_id: string; alias: string };
export type SpokenLine = { product?: unknown; quantity?: unknown; unit?: unknown };
export type CleanLine = { product_id: string; product: string; qty: number; unit: string };
export type CheckContext = {
  /** "PCC #23 Kirkland" */
  location: string;
  /** "week of INV 3006" */
  weekLabel: string;
  voiceCheck: boolean;
  hasHistory: boolean;
  /** What this location usually orders of a product, in the product's own unit. */
  usual: Map<string, number>;
};
export type CheckResult = {
  ok: boolean;
  lines: CleanLine[];
  problems: string[];
  questions: string[];
  readback: string;
};

const UNIT_WORDS: Record<string, string> = {
  pack: "pack", packs: "pack", package: "pack", packages: "pack", pk: "pack", pkg: "pack",
  lb: "lb", lbs: "lb", pound: "lb", pounds: "lb", "#": "lb",
  each: "each", piece: "each", pieces: "each", pc: "each", pcs: "each", whole: "each", single: "each", singles: "each",
  case: "case", cases: "case",
};

/** A spoken unit as the app's ("pounds" -> "lb"); "" when none was said; null when it isn't one. */
export function spokenUnit(raw: unknown): string | null {
  if (raw === undefined || raw === null) return "";
  const t = String(raw).trim().toLowerCase();
  if (!t) return "";
  return UNIT_WORDS[t] ?? null;
}

const SYNONYMS: [RegExp, string][] = [
  [/\bbone[\s-]*in\b/g, "bi"],
  [/\b(boneless|bls|bnls)\b/g, "bnls"],
  [/\bcap[\s-]*on\b/g, "capon"],
  // Case sizes said as words ("thirty-six pound case of one pound ground lamb").
  [/\bthirty[\s-]*six\b/g, "36"],
  [/\beighteen\b/g, "18"],
  [/\bthirty\b/g, "30"],
  [/\bfive\b/g, "5"],
  [/\bone\b/g, "1"],
  [/\bof\b/g, " "],
  [/\b(pk|pkg|packs?|pounds?|lbs?|pieces?|each)\b/g, " "],
];

function normProduct(s: string): string[] {
  let t = s.toLowerCase().replace(/[^a-z0-9\s-]/g, " ");
  for (const [re, to] of SYNONYMS) t = t.replace(re, to);
  return t
    .replace(/-/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}
const key = (s: string) => normProduct(s).join(" ");

export type ProductMatch = { product: CatalogProduct } | { choices: CatalogProduct[] } | { none: true };

/** Match a spoken product name: exact name or spoken name first, then the closest whole-word fit. */
export function matchProduct(said: string, catalog: CatalogProduct[], aliases: Alias[]): ProductMatch {
  const active = catalog.filter(orderable);
  const k = key(said);
  if (!k) return { none: true };

  const exact = new Map<string, CatalogProduct>();
  for (const p of active) {
    for (const n of [p.name, p.short_name ?? "", p.spoken_name ?? ""]) if (n && key(n) === k) exact.set(p.id, p);
  }
  for (const a of aliases) {
    const p = active.find((x) => x.id === a.product_id);
    if (p && key(a.alias) === k) exact.set(p.id, p);
  }
  if (exact.size === 1) return { product: [...exact.values()][0] };
  if (exact.size > 1) return { choices: [...exact.values()] };

  const q = k.split(" ");
  // A pack group said on its own ("HLK"): one of its products.
  const group = active.filter((p) => p.packed_with && q.length === 1 && p.packed_with.toLowerCase() === q[0]);
  if (group.length) return group.length === 1 ? { product: group[0] } : { choices: group };

  const fits: { p: CatalogProduct; extra: number }[] = [];
  for (const p of active) {
    const names = [p.name, p.short_name ?? "", p.spoken_name ?? "", ...aliases.filter((a) => a.product_id === p.id).map((a) => a.alias)].filter(Boolean);
    let best: number | null = null;
    for (const n of names) {
      const t = normProduct(n);
      if (q.every((w) => t.includes(w))) best = Math.min(best ?? Infinity, t.length - q.length);
    }
    if (best !== null) fits.push({ p, extra: best });
  }
  if (!fits.length) return { none: true };
  const least = Math.min(...fits.map((f) => f.extra));
  const top = fits.filter((f) => f.extra === least).map((f) => f.p);
  return top.length === 1 && fits.length === 1 ? { product: top[0] } : { choices: fits.map((f) => f.p) };
}

/** How a product's name is said ("BNLS Legs" -> "boneless legs"). */
export function spokenProduct(name: string): string {
  return name
    .replace(/\bBNLS\b/g, "boneless")
    .replace(/\bBLS\b/g, "boneless")
    .replace(/\bBI\b/g, "bone-in")
    .replace(/\bAO\b/g, "H-out")
    .replace(/\b(\d+) pk\b/g, "$1-pack");
}

/** How a product is said: its spoken name, or else its name with the abbreviations in full. */
export function sayProduct(p: Pick<CatalogProduct, "name" | "spoken_name">): string {
  return (p.spoken_name ?? "").trim() || spokenProduct(p.name);
}

const UNIT_SAY: Record<string, [string, string]> = { pack: ["pack", "packs"], lb: ["pound", "pounds"], case: ["case", "cases"] };

/** "twelve packs Front Shanks", "twenty pounds Le Trim", "six Racks". `said` is the product as said (sayProduct). */
export function lineWords(qty: number, unit: string, said: string): string {
  const u = UNIT_SAY[unit];
  const n = numberWords(qty);
  return u ? `${n} ${qty === 1 ? u[0] : u[1]} ${said}` : `${n} ${said}`;
}

/** An amount in the product's own unit, or null when it can't be worked out. */
export function inProductUnit(qty: number, unit: string, p: CatalogProduct): number | null {
  if (unit === p.unit) return qty;
  if (unit === "lb" && p.lb_per_unit) return qty / p.lb_per_unit;
  if (p.unit === "lb" && p.lb_per_unit) return qty * p.lb_per_unit;
  if (unit === "each" && p.unit === "pack" && p.pieces_per_pack) return qty / p.pieces_per_pack;
  if (unit === "pack" && p.unit === "each" && p.pieces_per_pack) return qty * p.pieces_per_pack;
  return null;
}

/** How many pounds, or packs, one case holds. */
function casePer(p: CatalogProduct, unit: string, catalog: CatalogProduct[]): number {
  const lb = p.lb_per_unit ?? 0;
  if (unit === "lb") return lb;
  return lb / (catalog.find((x) => x.id === p.case_of)?.lb_per_unit || lb);
}

/** Fifteen and fifty, and the other teen / tens pairs. */
export function misheardPair(n: number): number | null {
  if (n >= 13 && n <= 19) return (n - 10) * 10;
  if (n >= 30 && n <= 90 && n % 10 === 0) return n / 10 + 10;
  return null;
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function checkOrder(spoken: SpokenLine[], catalog: CatalogProduct[], aliases: Alias[], ctx: CheckContext): CheckResult {
  const problems: string[] = [];
  const questions: string[] = [];
  const lines: CleanLine[] = [];
  const sayById = new Map<string, string>(); // product id -> as said, for the read-back

  if (!Array.isArray(spoken) || spoken.length === 0) {
    return { ok: false, lines, problems: ["No products were given."], questions, readback: "" };
  }

  for (const s of spoken) {
    const said = typeof s?.product === "string" ? s.product.trim() : "";
    let qty = typeof s?.quantity === "number" ? s.quantity : typeof s?.quantity === "string" ? Number(s.quantity) : NaN;
    const unitSaid = spokenUnit(s?.unit);
    if (!said) {
      problems.push("A line has no product.");
      continue;
    }
    const m = matchProduct(said, catalog, aliases);
    if ("none" in m) {
      problems.push(`I don't know the product "${said}". Ask what it is, or leave it out.`);
      continue;
    }
    if ("choices" in m) {
      const names = m.choices.slice(0, 5).map(sayProduct);
      problems.push(`"${said}" could be ${names.slice(0, -1).join(", ")} or ${names.at(-1)}. Ask which.`);
      continue;
    }
    const p = m.product;
    const name = sayProduct(p);
    if (unitSaid === null) {
      problems.push(`"${String(s.unit)}" isn't a unit ${name} is sold in.`);
      continue;
    }
    let unit = unitSaid || p.unit;
    // A case item said in pounds or packs: whole cases, or ask (12/22/26). 90 lb of 30 lb cases is 3.
    if (p.case_of && (unit === "lb" || unit === "pack") && Number.isFinite(qty) && qty > 0) {
      const cases = qty / casePer(p, unit, catalog);
      const say = `${numberWords(qty)} ${UNIT_SAY[unit][qty === 1 ? 0 : 1]}`;
      if (Math.abs(cases - Math.round(cases)) > 1e-9) {
        const lo = Math.floor(cases);
        problems.push(`${name} comes in whole cases. ${cap(say)} isn't a whole number of cases. Ask: ${lo > 0 ? `${numberWords(lo)} or ` : ""}${numberWords(lo + 1)} ${lo + 1 === 1 ? "case" : "cases"}?`);
        continue;
      }
      qty = Math.round(cases);
      unit = p.unit;
    }
    if (unit !== p.unit && unit !== p.alt_unit) {
      const allowed = [p.unit, p.alt_unit].filter(Boolean).map((u) => (u === "each" ? "pieces" : (UNIT_SAY[u!]?.[1] ?? u)));
      problems.push(`${name} comes in ${allowed.join(" or ")}, not ${unit === "each" ? "pieces" : (UNIT_SAY[unit]?.[1] ?? unit)}.`);
      continue;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      problems.push(`How much ${name}? The amount wasn't a number.`);
      continue;
    }
    if (unit !== "lb" && !Number.isInteger(qty)) {
      problems.push(`${name}: whole ${unit === "each" ? "pieces" : (UNIT_SAY[unit]?.[1] ?? unit)} only, not ${qty}.`);
      continue;
    }
    // Off the product's step: asked about, never refused (Lucas, 12/21/26: other weights aren't blocked; 45 lb of Le Trim is one box).
    const step = stepIn(p, unit);
    if (step > 1 && Math.abs(qty / step - Math.round(qty / step)) > 1e-9) {
      const lo = Math.floor(qty / step) * step;
      const hi = lo + step;
      const plural = UNIT_SAY[unit]?.[1] ?? "";
      questions.push(
        `${name} usually comes in ${numberWords(step)}-${UNIT_SAY[unit]?.[0] ?? unit} steps. ${cap(`${lo > 0 ? `${numberWords(lo)} or ` : ""}${numberWords(hi)} ${plural}`.trim())}, or is ${numberWords(qty)} right?`,
      );
    }

    const dup = lines.find((l) => l.product_id === p.id);
    if (dup) {
      if (dup.unit === unit) {
        dup.qty += qty;
        questions.push(`${name} was said twice. I added them: ${lineWords(dup.qty, unit, name)}. Is that right?`);
      } else {
        problems.push(`${name} was said twice in different units. Ask for one amount.`);
      }
      continue;
    }
    lines.push({ product_id: p.id, product: p.name, qty, unit });
    sayById.set(p.id, name);

    if (unit === "each" && p.unit === "pack") {
      questions.push(`Is that ${numberWords(qty)} single ${name}, or ${numberWords(qty)} packs?`);
    }
    const usual = ctx.usual.get(p.id);
    const inOwn = inProductUnit(qty, unit, p);
    const other = misheardPair(qty);
    let misheard = false;
    if (other !== null) {
      misheard = usual !== undefined && inOwn !== null ? Math.abs(other - usual) < Math.abs(inOwn - usual) : usual === undefined;
      if (misheard) questions.push(`${name}: did they say ${numberWords(qty)} or ${numberWords(other)}?`);
    }
    if (usual !== undefined && usual > 0 && inOwn !== null && !misheard) {
      if (inOwn > usual * 3) {
        questions.push(`${name}: ${numberWords(qty)} is a lot more than they usually order (about ${numberWords(Math.round(usual))}). Is that right?`);
      } else if (inOwn < usual / 3) {
        questions.push(`${name}: ${numberWords(qty)} is a lot less than they usually order (about ${numberWords(Math.round(usual))}). Is that right?`);
      }
    }
  }

  if (!ctx.hasHistory) questions.push(`${ctx.location} hasn't ordered before. Make sure it's the right store.`);
  if (ctx.voiceCheck) {
    questions.push(`Kathy checks ${ctx.location}'s orders herself. Tell the caller, and leave her a note with flag_for_kathy.`);
  }

  const readback = lines.length
    ? `For ${ctx.location}, ${ctx.weekLabel}: ${lines.map((l) => lineWords(l.qty, l.unit, sayById.get(l.product_id) ?? spokenProduct(l.product))).join(", ")}.`
    : "";
  return { ok: problems.length === 0 && lines.length > 0, lines, problems, questions, readback };
}

/** What a location usually orders of each product: the median of its last orders (in the product's own unit). */
export function usualAmounts(history: { product_id: string; qty: number; unit: string | null }[], catalog: CatalogProduct[]): Map<string, number> {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const amounts = new Map<string, number[]>();
  for (const h of history) {
    const p = byId.get(h.product_id);
    if (!p) continue;
    const q = inProductUnit(Number(h.qty), h.unit ?? p.unit, p);
    if (q === null) continue;
    amounts.set(h.product_id, [...(amounts.get(h.product_id) ?? []), q]);
  }
  const out = new Map<string, number>();
  for (const [id, list] of amounts) {
    const s = [...list].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    out.set(id, s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
  }
  return out;
}
