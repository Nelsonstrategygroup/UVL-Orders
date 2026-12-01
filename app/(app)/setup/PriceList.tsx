"use client";

// The price list for one customer on a date (Lucas, 11/14/26): every product
// with the price they pay and where it comes from. Printable. Used by Setup >
// Prices and by Reports > Prices (One customer).

import { Fragment, useState } from "react";
import PrintHeader from "@/components/PrintHeader";
import {
  chargeFor,
  priceFor,
  priceSource,
  priceText,
  PRICE_UNIT_SHORT,
  toFixedInt,
  type ChargeRow,
  type PriceRow,
} from "@/lib/calc/prices";
import { niceDate, todayISO } from "@/lib/dates";
import type { PriceCheck } from "@/lib/db/invoicing";
import type { CatalogProduct, Customer } from "@/lib/db/types";

/** "Oct 19, 2026" */
const dateText = (d: string) => `${niceDate(d)}, ${d.slice(0, 4)}`;

const SOURCE_LABEL = {
  own: "Their own price",
  chain: "",
  default: "Default",
} as const;

/** Every product with the price one customer pays on a date, and where it comes from. Printable. */
export default function PriceList({
  customer,
  name,
  chainName,
  check,
  groups,
  title,
  prices,
  charges,
  onBack,
}: {
  customer: Customer;
  name: string;
  /** The chain it's a store of ("PCC"), or "". */
  chainName: string;
  check: PriceCheck | undefined;
  groups: { group: string; products: CatalogProduct[] }[];
  title: (p: CatalogProduct) => string;
  prices: PriceRow[];
  charges: ChargeRow[];
  /** "All prices" back button; none when the page has its own. */
  onBack?: () => void;
}) {
  const [on, setOn] = useState(todayISO());
  const chainId = customer.parent_customer_id;
  const label = (r: PriceRow) => {
    const s = priceSource(r, customer.id);
    return s === "chain" ? `${chainName} price` : SOURCE_LABEL[s];
  };
  return (
    <>
      <div className="noprint flex flex-wrap items-end gap-3">
        {onBack && (
          <button type="button" className="btn ghost" onClick={onBack}>
            &larr; All prices
          </button>
        )}
        <label className="grid gap-1">
          <span className="lbl m-0">Prices on</span>
          <input
            type="date"
            className="field"
            value={on}
            onChange={(e) => setOn(e.target.value || todayISO())}
          />
        </label>
        <button
          type="button"
          className="btn ml-auto"
          onClick={() => window.print()}
        >
          Print
        </button>
      </div>
      <PrintHeader
        className="print-only"
        label=""
        title={`Price list: ${name}`}
        when={`Prices on ${dateText(on)}`}
      />
      <p className="mt-2">
        <b>{name}</b> · prices on {dateText(on)}
        <span className="small block">
          {check?.confirmed ? "Prices confirmed." : "Prices not confirmed yet."}{" "}
          Per lb unless it says per case or per each.
        </span>
      </p>
      <table className="simple mt-1">
        <thead>
          <tr>
            <th>Product</th>
            <th className="text-right">Price</th>
            <th>From</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <PriceListGroup key={g.group} group={g.group}>
              {g.products.map((p) => {
                const r = priceFor(prices, p.id, customer.id, on, chainId);
                const ch = chargeFor(charges, p.id, customer.id, on, chainId);
                return (
                  <Fragment key={p.id}>
                    <tr>
                      <td>{title(p)}</td>
                      <td className="num whitespace-nowrap text-right">
                        {r ? (
                          <>
                            {priceText(r.price)}
                            {PRICE_UNIT_SHORT[p.price_unit]}
                          </>
                        ) : (
                          <span className="tag extra">Price needed</span>
                        )}
                      </td>
                      <td className="small">
                        {r ? (
                          priceSource(r, customer.id) === "default" ? (
                            label(r)
                          ) : (
                            <b>{label(r)}</b>
                          )
                        ) : (
                          ""
                        )}
                      </td>
                    </tr>
                    {ch && toFixedInt(ch.price, 4) > BigInt(0) && (
                      <tr>
                        <td className="small">plus {ch.name}</td>
                        <td className="num whitespace-nowrap text-right">
                          {priceText(ch.price)} each
                        </td>
                        <td className="small">
                          {priceSource(ch, customer.id) === "default" ? (
                            label(ch)
                          ) : (
                            <b>{label(ch)}</b>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </PriceListGroup>
          ))}
        </tbody>
      </table>
    </>
  );
}

function PriceListGroup({
  group,
  children,
}: {
  group: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <tr className="price-group">
        <th colSpan={3} className="text-left">
          {group}
        </th>
      </tr>
      {children}
    </>
  );
}
