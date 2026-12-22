"use client";

// Small pieces shared by Add to freezer and the freezer counts.

import { useState } from "react";
import { num } from "@/lib/calc/num";
import { unitWord } from "@/lib/calc/units";
import { LOT_PATTERN } from "@/lib/scan/flow";
import type { FreezerProduct } from "@/lib/db/freezer";

/** "pieces", "packs", "lb": what a product is counted in. */
export function countWord(p: Pick<FreezerProduct, "unit"> | undefined): string {
  if (!p) return "";
  if (p.unit === "each") return "pieces";
  return unitWord(p.unit);
}

/** Products that can be in the freezer: active and not fresh only (plus any already there). Cases of ground lamb are kept as their pack item. */
export function freezerProducts(all: FreezerProduct[], keep: Set<string> = new Set()): FreezerProduct[] {
  return all.filter((p) => (p.active && !p.fresh_only && !p.case_of) || keep.has(p.id));
}

export function ProductSelect({
  id,
  products,
  value,
  onChange,
}: {
  id: string;
  products: FreezerProduct[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <select id={id} className="field" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a product</option>
      {products.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

/** A big minus / number / plus. */
export function Stepper({ id, value, onChange, step = 1 }: { id: string; value: string; onChange: (v: string) => void; step?: number }) {
  const n = Math.max(0, num(value));
  return (
    <div className="stepper">
      <button type="button" aria-label="One less" onClick={() => onChange(String(Math.max(0, Math.round((n - step) * 100) / 100)))}>
        &minus;
      </button>
      <input
        id={id}
        inputMode="decimal"
        value={value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
      />
      <button type="button" aria-label="One more" onClick={() => onChange(String(Math.round((n + step) * 100) / 100))}>
        +
      </button>
    </div>
  );
}

/**
 * A label the app doesn't know (no alert, 11/20/26). An admin says which
 * product it is and the app learns it. Anyone else picks the product for
 * this box only; it's saved as not confirmed for an admin to check.
 */
export function UnknownLabel({
  products,
  isAdmin,
  onPick,
  onSkip,
}: {
  products: FreezerProduct[];
  isAdmin: boolean;
  onPick: (productId: string) => void;
  onSkip: () => void;
}) {
  const [pid, setPid] = useState("");
  return (
    <div className="scanq" role="dialog" aria-label="A label the app doesn't know">
      <b className="block text-lg">This product isn&apos;t known.</b>
      <p className="mt-1 mb-2">Check the label belongs on this box. Scan it again, or choose the product.</p>
      <label className="lbl" htmlFor="unk-product">
        What product is it?
      </label>
      <ProductSelect id="unk-product" products={products} value={pid} onChange={setPid} />
      <p className="small muted mt-2 mb-0">
        {isAdmin
          ? "The app will know this label from now on."
          : "This box is saved with your choice. An admin checks the product later."}
      </p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn ghost" onClick={onSkip}>
          Skip this box
        </button>
        <button type="button" className="btn" disabled={!pid} onClick={() => onPick(pid)}>
          Use this product
        </button>
      </div>
    </div>
  );
}

/**
 * One scanned box: how many are in it (optional, Lucas 11/30/26: Skip is as
 * easy as typing), and the lot and weight if the label has none. A box that
 * isn't counted goes in as 1 box; its count stays "not recorded".
 */
export function BoxCard({
  product,
  weightLb,
  lot,
  lastCount,
  qtyIsWeight,
  serial,
  confirmed,
  addLabel,
  onAdd,
  onCancel,
}: {
  product: FreezerProduct | undefined;
  weightLb: number | null;
  lot: string | null;
  /** The count typed for the last box of this product, offered as one tap. */
  lastCount?: number;
  qtyIsWeight: boolean;
  serial: string | null;
  confirmed: boolean;
  addLabel: string;
  onAdd: (v: { qty: number; count: number | null; weightLb: number | null; lot: string | null }) => void;
  onCancel: () => void;
}) {
  const [count, setCount] = useState("");
  const [weight, setWeight] = useState(weightLb ? String(weightLb) : "");
  const [lotText, setLotText] = useState(lot ?? "");
  const w = num(weight) > 0 ? num(weight) : null;
  const c = num(count) > 0 ? num(count) : null;
  const lotOk = !lotText.trim() || LOT_PATTERN.test(lotText.trim());
  const weightOk = !qtyIsWeight || (w ?? 0) > 0;
  const add = (withCount: boolean) => {
    if (!lotOk || !weightOk) return;
    const n = withCount ? c : null;
    onAdd({ qty: qtyIsWeight ? w! : (n ?? 1), count: qtyIsWeight ? null : n, weightLb: w, lot: lotText.trim() || null });
  };
  return (
    <form
      className="scanq"
      aria-label="This box"
      onSubmit={(e) => {
        e.preventDefault();
        add(!!c);
      }}
    >
      <b className="block text-lg">{product?.name ?? "Product"}</b>
      <p className="small mt-1 mb-2">
        {weightLb ? `${weightLb} lb` : "No weight on the label"}
        {serial ? ` · Serial ${serial}` : ""}
        {!confirmed && " · Product not confirmed yet"}
      </p>
      {!weightLb && (
        <>
          <label className="lbl" htmlFor="box-weight">
            Weight (lb)
          </label>
          <input id="box-weight" className="field" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value.replace(/[^0-9.]/g, ""))} />
        </>
      )}
      {!lot && (
        <>
          <label className="lbl" htmlFor="box-lot">
            Lot, if you can read it
          </label>
          <input
            id="box-lot"
            className="field"
            inputMode="numeric"
            maxLength={6}
            placeholder="6 digits"
            value={lotText}
            onChange={(e) => setLotText(e.target.value.replace(/\D/g, ""))}
          />
          {!lotOk && <p className="note bad mt-1">A lot is 6 digits.</p>}
        </>
      )}
      {!qtyIsWeight && (
        <>
          <label className="lbl" htmlFor="box-count">
            How many {countWord(product)} in this box? <span className="font-normal">(if you know)</span>
          </label>
          <Stepper id="box-count" value={count} onChange={setCount} />
          {lastCount && lastCount > 0 && !count && (
            <button type="button" className="btn ghost mt-2" onClick={() => setCount(String(lastCount))}>
              Same as last box: {lastCount}
            </button>
          )}
        </>
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {!qtyIsWeight ? (
          <>
            <button type="button" className="btn ghost min-h-[52px]" disabled={!lotOk || !weightOk} onClick={() => add(false)}>
              Skip count, {addLabel.toLowerCase()}
            </button>
            <button type="submit" className="btn min-h-[52px]" disabled={!c || !lotOk || !weightOk}>
              {addLabel}
            </button>
          </>
        ) : (
          <button type="submit" className="btn col-span-2 min-h-[52px]" disabled={!lotOk || !weightOk}>
            {addLabel}
          </button>
        )}
      </div>
      <div className="mt-2 flex justify-end">
        <button type="button" className="btn ghost" onClick={onCancel}>
          Don&apos;t add
        </button>
      </div>
    </form>
  );
}
