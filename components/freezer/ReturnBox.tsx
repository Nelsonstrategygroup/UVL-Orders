"use client";

// Return to inventory (Lucas, 12/21/26): the card for a box that shipped and
// came back, on Scan boxes and Add to freezer.

import { useState } from "react";
import { asksCount, returnQty, type ReturnableBox } from "@/lib/calc/boxReturn";
import { fmt } from "@/lib/calc/num";
import { niceDate, weekName } from "@/lib/dates";
import type { Action } from "@/lib/offline/outbox";

type Product = { name: string; unit: string; case_of?: string | null } | undefined;

export default function ReturnBox({
  b,
  product,
  onReturn,
  onCancel,
}: {
  b: ReturnableBox;
  product: Product;
  onReturn: (count: number | null) => void;
  onCancel: () => void;
}) {
  const [count, setCount] = useState("");
  const [sent, setSent] = useState(false);
  const n = Number(count);
  const ask = asksCount(product);
  const send = (c: number | null) => {
    if (sent) return;
    setSent(true);
    onReturn(c);
  };
  return (
    <div className="route-card" role="alertdialog" aria-label="Return to inventory">
      <h3 className="m-0 text-[1.4rem]">Return to inventory</h3>
      <dl className="dup-facts">
        <dt>Product</dt>
        <dd>{product?.name ?? "Box"}</dd>
        <dt>Weight</dt>
        <dd>{fmt(b.weight)} lb</dd>
        <dt>Serial</dt>
        <dd>{b.serial}</dd>
        <dt>Lot</dt>
        <dd>{b.lot ?? ""}</dd>
        {b.packDate && (
          <>
            <dt>Packed</dt>
            <dd>{niceDate(b.packDate)}</dd>
          </>
        )}
        <dt>From</dt>
        <dd>
          <b>{b.customer}</b>, packing {weekName(b.week)}
        </dd>
      </dl>
      <p className="mt-3 mb-0 text-[1.05rem]">
        Did this box ship and come back? It goes in the freezer with the same lot, date and weight. {b.customer}&apos;s order and invoice don&apos;t change.
      </p>
      {ask && (
        <>
          <label className="lbl big" htmlFor="ret-count">
            How many {product!.unit === "pack" ? "packs" : product!.unit === "case" ? "cases" : "pieces"} in this box? <span className="font-normal">(if you know)</span>
          </label>
          <input id="ret-count" className="field big" inputMode="decimal" value={count} onChange={(e) => setCount(e.target.value.replace(/[^0-9.]/g, ""))} />
        </>
      )}
      <div className="mt-3 grid gap-2">
        <button type="button" className="bigbtn mt-0!" disabled={sent || (count !== "" && !(n > 0))} onClick={() => send(ask && n > 0 ? n : null)}>
          Return to inventory
        </button>
        <button type="button" className="bigbtn alt mt-0!" disabled={sent} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Save a return on the phone. Gives its client_id (the freezer box's too). */
export async function sendReturn(enqueue: (a: Action) => Promise<unknown>, b: ReturnableBox, product: Product, count: number | null, via: string): Promise<string> {
  const client_id = crypto.randomUUID();
  await enqueue({
    type: "box-return",
    client_id,
    count_in_box: count,
    qty: returnQty(product, b.weight, count),
    at: new Date().toISOString(),
    box: b,
    via: `returned to inventory (${via})`,
  });
  return client_id;
}
