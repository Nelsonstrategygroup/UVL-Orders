import { lineUnit } from "@/lib/calc/units";
import type { CatalogProduct, Qty, Units } from "@/lib/db/types";
import { qtyText } from "@/lib/orders";

/** "all from freezer", or "2 cases from freezer" (12/11/26). */
export function fromFreezerText(qty: number, freezer: number, unit: string): string {
  return freezer >= qty ? "all from freezer" : `${qtyText(freezer, unit)} from freezer`;
}

/** The order in large type, to read back to the customer (prototype readback). "Only if extra" lines say "if available" (11/8/26). */
export default function ReadBack({
  lines,
  units,
  products,
  extra,
  freezer,
}: {
  lines: Qty;
  units?: Units;
  products: CatalogProduct[];
  extra?: Record<string, unknown>;
  /** From freezer parts (12/11/26), in the line's unit. */
  freezer?: Qty;
}) {
  const items = products.filter((p) => (lines[p.id] ?? 0) > 0);
  if (!items.length) return <div className="readback muted">Nothing ordered yet.</div>;
  return (
    <div className="readback">
      {items.map((p) => (
        <div key={p.id}>
          <span className="q num">{qtyText(lines[p.id], lineUnit(p.id, p, units))}</span>
          <span>
            {p.name}
            {extra?.[p.id] ? <span className="muted"> if available</span> : null}
            {(freezer?.[p.id] ?? 0) > 0 ? <span className="muted"> ({fromFreezerText(lines[p.id], freezer![p.id], lineUnit(p.id, p, units))})</span> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

/** "16 lb Chops, 3 Short Loin" for list summaries ("if available" on "Only if extra" lines). */
export function orderSummary(lines: Qty, products: CatalogProduct[], units?: Units, extra?: Record<string, unknown>, freezer?: Qty): string {
  return products
    .filter((p) => (lines[p.id] ?? 0) > 0)
    .map(
      (p) =>
        `${qtyText(lines[p.id], lineUnit(p.id, p, units))} ${p.short_name || p.name}${extra?.[p.id] ? " if available" : ""}` +
        ((freezer?.[p.id] ?? 0) > 0 ? ` (${fromFreezerText(lines[p.id], freezer![p.id], lineUnit(p.id, p, units))})` : ""),
    )
    .join(", ");
}
