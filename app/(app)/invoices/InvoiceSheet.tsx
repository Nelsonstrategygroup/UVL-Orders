// The printed invoice (SPEC 15): one location, Letter, portrait. DRAFT across
// it until it's finalized, VOID once voided; payments and the balance once
// paid; "Price needed" and "Count needed" where a line can't be worked out
// yet, on screen only: warnings and "not ready" messages never print
// (Lucas, 11/2/26). What was ordered against what shipped is for us, not the
// customer (Lucas, 12/1/26): the Ordered amounts, "not on the order", and
// lines not shipped ($0) show on screen only and never print. With box detail on for the location, a second page lists
// every box. Shown as a sheet on screen, printed as is.

import { Fragment } from "react";
import { invoiceTotals, lbText, paidCents, quantityText, type PricedLine } from "@/lib/calc/invoice";
import type { PriceUnit } from "@/lib/db/types";
import { centsText, priceText, toFixedInt } from "@/lib/calc/prices";
import { boxIdOf, boxIdShown } from "@/lib/calc/manifest";
import { niceDate, weekName } from "@/lib/dates";
import type { InvoiceSettings } from "@/lib/db/invoicing";
import type { InvoiceBox, InvoiceRow } from "@/lib/db/invoices";

export type InvoiceSheetProps = {
  invoice: InvoiceRow;
  lines: PricedLine[];
  customerName: string;
  billTo: string;
  terms: number;
  due: string;
  settings: InvoiceSettings | null;
  /** The box detail page: the location's boxes, or null when it's off. */
  boxes: InvoiceBox[] | null;
  /** Each shipped line's box weights, in the order packed, by line id (11/2/26). */
  boxWeights: Map<string, number[]>;
  productName: (id: string) => string;
};

/** "Oct 27, 2026" */
const fullDate = (d: string) => `${niceDate(d)}, ${d.slice(0, 4)}`;

const ordered = (l: PricedLine) => (l.ordered_qty == null ? "" : `Ordered ${Number(l.ordered_qty)} ${l.ordered_unit}`.trim());

/** The unit after a price: "$7.50 / lb", "$45.00 / case" (11/2/26). */
const PER: Record<PriceUnit, string> = { lb: " / lb", case: " / case", each: " / each" };

/** One box's weight in the Net weight column: "41.35 lb". */
const boxLb = (w: number) => `${w.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} lb`;

const discountText = (l: PricedLine) =>
  l.discount_kind === "percent" ? `Discount ${Number(l.discount)}%` : `Discount ${priceText(l.discount ?? 0)}`;

export default function InvoiceSheet({ invoice: inv, lines, customerName, billTo, terms, due, settings, boxes, boxWeights, productName }: InvoiceSheetProps) {
  const t = invoiceTotals(lines);
  const draft = inv.status === "draft";
  const mark = draft ? "DRAFT" : inv.status === "void" ? "VOID" : null;
  const paid = paidCents(inv.payments ?? []);
  const remit = settings?.remit_to?.trim() || [settings?.business_name, settings?.business_address].filter(Boolean).join("\n");
  return (
    <div className="invsheet">
      <section className={`inv-page${draft ? " inv-draft" : ""}`}>
        {mark && (
          <div className="inv-watermark" aria-hidden="true">
            {mark}
          </div>
        )}
        <div className="inv-head">
          <div>
            <div className="inv-co">{settings?.business_name}</div>
            <div className="whitespace-pre-line">{settings?.business_address}</div>
            {settings?.business_phone && <div>{settings.business_phone}</div>}
            {settings?.business_email && <div>{settings.business_email}</div>}
          </div>
          <div className="inv-title">
            <div className="inv-word">{draft ? "DRAFT INVOICE" : "INVOICE"}</div>
            <table className="inv-facts">
              <tbody>
                <tr>
                  <th>Invoice</th>
                  <td>{inv.number ?? <span className="screen-only">Number needed</span>}</td>
                </tr>
                <tr>
                  <th>Date</th>
                  <td>{fullDate(inv.invoice_date)}</td>
                </tr>
                <tr>
                  <th>Terms</th>
                  <td>{terms === 0 ? "Due on receipt" : `Net ${terms}`}</td>
                </tr>
                <tr>
                  <th>Due</th>
                  <td>{fullDate(due)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="inv-addr">
          <div>
            <b>Bill to</b>
            <div className="inv-to">{customerName}</div>
            {billTo && <div className="whitespace-pre-line">{billTo}</div>}
          </div>
          <div>
            <b>Packed</b>
            <div>Week of {fullDate(inv.week_id)}</div>
          </div>
        </div>

        <table className="inv-table">
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Boxes</th>
              <th className="num">Net weight</th>
              <th className="num">Price</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              // Two or more boxes: each box's weight, then the total Price multiplies (11/2/26).
              const boxList = l.kind === "packed" && !l.countNeeded ? (boxWeights.get(l.id) ?? []) : [];
              // Billed by pack size (ground lamb, 12/1/26), the boxes don't add up to what's billed: just the billed lb.
              const sumsUp = Math.abs(boxList.reduce((s, w) => s + w, 0) - Number(l.quantity ?? 0)) < 0.005;
              const list = sumsUp ? boxList : [];
              const many = list.length > 1;
              return (
              <Fragment key={l.id}>
                <tr className={`${l.kind === "shorted" ? "inv-short screen-only" : ""}${many ? " inv-many" : ""}`}>
                  <td>
                    {l.description}
                    {l.not_on_order && <span className="inv-small screen-only"> · not on the order</span>}
                    {l.kind !== "manual" && l.kind !== "charge" && l.kind !== "freight" && ordered(l) && <span className="inv-small block screen-only">{ordered(l)}</span>}
                    {l.detail && <span className="inv-small block">{l.detail}</span>}
                    {l.note && !l.discount && <span className="inv-small block">{l.note}</span>}
                  </td>
                  <td className="num">
                    {l.kind === "manual" || l.kind === "charge" || l.kind === "freight" || (l.kind === "inventory" && !l.boxes) ? "" : l.boxes}
                  </td>
                  <td className="num">
                    {l.kind === "shorted" ? (
                      "Not shipped"
                    ) : l.countNeeded ? (
                      <b className="screen-only">Count needed</b>
                    ) : l.kind === "manual" || l.kind === "charge" || l.kind === "freight" ? (
                      Number(l.quantity)
                    ) : many ? (
                      <span className="inv-boxlist">
                        {list.map((w, i) => (
                          <span key={i} className="inv-box">
                            {boxLb(w)}
                          </span>
                        ))}
                        <span className="inv-boxtotal">
                          <small>Total</small> <b>{quantityText(l.quantity, l.price_unit)}</b>
                        </span>
                      </span>
                    ) : l.price_unit === "case" ? (
                      quantityText(l.quantity, l.price_unit)
                    ) : (
                      <b>{quantityText(l.quantity, l.price_unit)}</b>
                    )}
                  </td>
                  <td className="num">
                    {l.kind === "shorted" ? "" : l.price != null ? `${priceText(l.price)}${l.price_unit ? PER[l.price_unit] : ""}` : <b className="screen-only">Price needed</b>}
                  </td>
                  <td className="num">{l.grossCents != null ? centsText(l.grossCents) : ""}</td>
                </tr>
                {l.discount != null && (
                  <tr className="inv-disc">
                    <td colSpan={4}>
                      {discountText(l)}
                      {l.note ? `: ${l.note}` : ""}
                    </td>
                    <td className="num">{l.grossCents != null ? `-${centsText(l.discountCents)}` : ""}</td>
                  </tr>
                )}
              </Fragment>
              );
            })}
          </tbody>
        </table>

        <div className="inv-total">
          <span>
            {t.boxes} box{t.boxes === 1 ? "" : "es"}
            {t.lbThousandths > BigInt(0) ? ` · ${lbText(t.lbThousandths)} lb` : ""}
          </span>
          <span>
            {t.complete ? "Total" : "Total so far"} {centsText(t.totalCents)}
          </span>
        </div>
        {!t.complete && (
          <p className="inv-warn screen-only">
            Not complete:{" "}
            {[
              t.priceNeeded ? `${t.priceNeeded} price${t.priceNeeded === 1 ? "" : "s"} needed` : "",
              t.countNeeded ? `${t.countNeeded} count${t.countNeeded === 1 ? "" : "s"} needed` : "",
            ]
              .filter(Boolean)
              .join(", ")}
            .
          </p>
        )}
        {paid > BigInt(0) && (
          <div className="inv-paid">
            {(inv.payments ?? []).map((p) => (
              <div key={p.id}>
                Paid {fullDate(p.paid_on)}
                {p.reference ? ` (${p.method === "check" ? "check " : ""}${p.reference})` : ""}: -{centsText(paidCents([p]))}
              </div>
            ))}
            <b>Balance due {centsText(t.totalCents - paid)}</b>
          </div>
        )}
        {inv.status === "void" && <p className="inv-warn">Void{inv.void_reason ? `: ${inv.void_reason}` : ""}. Not to be paid.</p>}
        {inv.memo && <p className="whitespace-pre-line">{inv.memo}</p>}
        <div className="inv-remit">
          <b>Please send payment to</b>
          <div className="whitespace-pre-line">{remit}</div>
          <div>Please write the invoice number on your payment.</div>
        </div>
        {settings?.invoice_note && <p className="inv-foot">{settings.invoice_note}</p>}
      </section>

      {boxes && <BoxDetail invoice={inv} customerName={customerName} boxes={boxes} productName={productName} />}
    </div>
  );
}

function BoxDetail({
  invoice: inv,
  customerName,
  boxes,
  productName,
}: {
  invoice: InvoiceRow;
  customerName: string;
  boxes: InvoiceBox[];
  productName: (id: string) => string;
}) {
  const byProduct = new Map<string, InvoiceBox[]>();
  for (const b of boxes) byProduct.set(b.product_id, [...(byProduct.get(b.product_id) ?? []), b]);
  const groups = [...byProduct.entries()].sort(([a], [b]) => productName(a).localeCompare(productName(b)));
  const lb = (list: InvoiceBox[]) => list.reduce((s, b) => s + toFixedInt(b.weight, 3), BigInt(0));
  return (
    <section className={`inv-page inv-boxes${inv.status === "draft" ? " inv-draft" : ""}`}>
      {inv.status !== "finalized" && inv.status !== "sent" && (
        <div className="inv-watermark" aria-hidden="true">
          {inv.status === "void" ? "VOID" : "DRAFT"}
        </div>
      )}
      <div className="inv-co">Box detail{inv.number ? ` · ${inv.number}` : ""}</div>
      <div className="mb-2">
        {customerName} · {weekName(inv.week_id)}
      </div>
      <table className="inv-table">
        <thead>
          <tr>
            <th>Box</th>
            <th>Lot</th>
            <th>Pack date</th>
            <th className="num">Net weight</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(([pid, list]) => (
            <Fragment key={pid}>
              <tr className="inv-group">
                <th colSpan={4}>{productName(pid)}</th>
              </tr>
              {[...list]
                .sort((a, b) => boxIdOf(a).localeCompare(boxIdOf(b), undefined, { numeric: true }))
                .map((b) => (
                  <tr key={b.id}>
                    <td>{boxIdShown(b)}</td>
                    <td>{b.lot ?? ""}</td>
                    <td>{b.pack_date ? fullDate(b.pack_date) : ""}</td>
                    <td className="num">{lbText(toFixedInt(b.weight, 3))} lb</td>
                  </tr>
                ))}
              <tr className="inv-sub">
                <td colSpan={3}>
                  {list.length} box{list.length === 1 ? "" : "es"}
                </td>
                <td className="num">{lbText(lb(list))} lb</td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      <div className="inv-total">
        <span>
          {boxes.length} box{boxes.length === 1 ? "" : "es"}
        </span>
        <span>{lbText(lb(boxes))} lb</span>
      </div>
    </section>
  );
}
