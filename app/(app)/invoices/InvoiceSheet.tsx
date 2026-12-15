// The printed invoice (SPEC 15): one location, Letter, portrait. One layout
// for every customer, modeled on PCC's invoice (12/9/26): TO, FROM, STORE;
// the origin line and the facts at the top right; Item # when the customer
// uses its own item codes; Total Cases and Total LBS in boxes; TOTAL DUE;
// NOTES, Received by, the footer note and the terms in words. Each extra
// prints only when the customer's setting is on (lib/calc/invoiceRequirements.ts). DRAFT across
// it until it's finalized, VOID once voided; payments and the balance once
// paid; "Price needed" and "Count needed" where a line can't be worked out
// yet, on screen only: warnings and "not ready" messages never print
// (Lucas, 11/2/26). What was ordered against what shipped is for us, not the
// customer (Lucas, 12/1/26): the Ordered amounts, "not on the order", and
// lines not shipped ($0) show on screen only and never print. With box detail on for the location, a second page lists
// every box. Shown as a sheet on screen, printed as is.

import { Fragment } from "react";
import { DONATION_LINE, donationDue, invoiceTotals, lbText, paidCents, quantityText, type PricedLine } from "@/lib/calc/invoice";
import type { PriceUnit } from "@/lib/db/types";
import { centsText, priceText, toFixedInt } from "@/lib/calc/prices";
import { boxIdOf, boxIdShown } from "@/lib/calc/manifest";
import { niceDate, weekName } from "@/lib/dates";
import type { InvoiceSettings } from "@/lib/db/invoicing";
import type { InvoiceBox, InvoiceRow } from "@/lib/db/invoices";
import { lineItem, storeLine, termsLine, type InvoiceRequirements } from "@/lib/calc/invoiceRequirements";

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
  /** The customer's invoice requirements and item codes (12/9/26): today's on a draft, as finalized after. */
  requirements: InvoiceRequirements;
  /** The header lot, and the lots printed on each line (lib/calc/invoiceLots.ts, 12/15/26). */
  lots: { header: string; byLine: Map<string, string[]> };
  /** A donation's note from its order ("OSGA convention 2026"), printed under DONATION. */
  donationNote?: string;
};

/** "12/10/26", as on the invoices customers know (12/9/26). */
const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${d.slice(2, 4)}`;

/** "Oct 27, 2026" */
const fullDate = (d: string) => `${niceDate(d)}, ${d.slice(0, 4)}`;

const ordered = (l: PricedLine) => (l.ordered_qty == null ? "" : `Ordered ${Number(l.ordered_qty)} ${l.ordered_unit}`.trim());

/** The unit after a price: "$7.50 / lb", "$45.00 / case" (11/2/26). */
const PER: Record<PriceUnit, string> = { lb: " / lb", case: " / case", each: " / each" };

/** One box's weight in the Net weight column: "41.35 lb". */
const boxLb = (w: number) => `${w.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} lb`;

const discountText = (l: PricedLine) =>
  l.discount_kind === "percent" ? `Discount ${Number(l.discount)}%` : `Discount ${priceText(l.discount ?? 0)}`;

export default function InvoiceSheet({
  invoice: inv,
  lines,
  customerName,
  billTo,
  terms,
  settings,
  boxes,
  boxWeights,
  productName,
  requirements: req,
  lots,
  donationNote,
}: InvoiceSheetProps) {
  const t = invoiceTotals(lines);
  // A donation (12/14/26): a Donation Receipt, every line at the normal price, then "Donated, no charge".
  const gift = !!inv.donation;
  const due = donationDue(t.totalCents, gift);
  const draft = inv.status === "draft";
  const mark = draft ? "DRAFT" : inv.status === "void" ? "VOID" : null;
  const paid = paidCents(inv.payments ?? []);
  const store = storeLine(req);
  const codes = req.use_item_codes;
  // Remit-to prints only when it's set and isn't just FROM again (12/9/26: PCC's invoice has none).
  const remit = settings?.remit_to?.trim() ?? "";
  const from = [settings?.business_name, ...(settings?.business_address ?? "").split("\n")].map((x) => (x ?? "").trim()).filter(Boolean);
  const cols = 5 + (codes ? 1 : 0);
  return (
    <div className="invsheet">
      <section className={`inv-page${draft ? " inv-draft" : ""}`}>
        {mark && (
          <div className="inv-watermark" aria-hidden="true">
            {mark}
          </div>
        )}
        <div className="inv-word inv-center">{gift ? (draft ? "DRAFT DONATION RECEIPT" : "DONATION RECEIPT") : draft ? "DRAFT INVOICE" : "INVOICE"}</div>
        {gift && (
          <div className="inv-donation">
            DONATION · No charge · Not a sale
            {donationNote ? <span className="block font-normal">{donationNote}</span> : null}
          </div>
        )}
        <div className="inv-top">
          <table className="inv-parties">
            <tbody>
              <tr>
                <th>TO:</th>
                <td>
                  <b>{req.bill_to_name || customerName}</b>
                  {billTo && <div className="whitespace-pre-line">{billTo}</div>}
                </td>
              </tr>
              <tr>
                <th>FROM:</th>
                <td>
                  <b>{from[0]}</b>
                  {from.slice(1).map((l) => (
                    <div key={l}>{l}</div>
                  ))}
                  {settings?.business_phone && <div>Phone: {settings.business_phone}</div>}
                  {settings?.business_email && <div>{settings.business_email}</div>}
                </td>
              </tr>
              {store && (
                <tr>
                  <th>STORE:</th>
                  <td>
                    <b>{store.name}</b>
                    {store.number && <b className="inv-storeno">{store.number}</b>}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="inv-right">
            {req.origin_on && req.origin_text && <div className={`inv-origin${req.origin_highlight ? " inv-hl" : ""}`}>{req.origin_text}</div>}
            <table className="inv-facts">
              <tbody>
                <tr>
                  <th>{gift ? "RECEIPT NO.:" : "INVOICE NO.:"}</th>
                  <td>{inv.number ?? <span className="screen-only">Number needed</span>}</td>
                </tr>
                <tr>
                  <th>DATE:</th>
                  <td>{shortDate(inv.invoice_date)}</td>
                </tr>
                <tr>
                  <th>SUPPLIER:</th>
                  <td>{req.supplier}</td>
                </tr>
                {req.vendor_number && (
                  <tr>
                    <th>VENDOR NO.:</th>
                    <td>{req.vendor_number}</td>
                  </tr>
                )}
                {lots.header && (
                  <tr>
                    <th>LOT NO.:</th>
                    <td>{lots.header}</td>
                  </tr>
                )}
                <tr className="screen-only">
                  <th>Packed:</th>
                  <td>Week of {fullDate(inv.week_id)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <table className="inv-table">
          <thead>
            <tr>
              {codes && <th>Item #</th>}
              <th>Item</th>
              <th className="num">Price</th>
              <th className="num">Shipped</th>
              <th className="num">Total</th>
              <th className="num">{req.show_cases ? "Cases" : "Boxes"}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const it = lineItem(req, l);
              // Each box's weight under the item (11/2/26; under the item since 12/9/26). Billed by pack size, the boxes
              // don't add up to what's billed (ground lamb, 12/1/26): none.
              const boxList = l.kind === "packed" && !l.countNeeded ? (boxWeights.get(l.id) ?? []) : [];
              const sumsUp = Math.abs(boxList.reduce((s, w) => s + w, 0) - Number(l.quantity ?? 0)) < 0.005;
              const list = sumsUp && l.price_unit !== "case" ? boxList : [];
              const lineLots = lots.byLine.get(l.id) ?? [];
              const plain = l.kind === "manual" || l.kind === "charge" || l.kind === "freight";
              return (
                <Fragment key={l.id}>
                  <tr className={l.kind === "shorted" ? "inv-short screen-only" : ""}>
                    {codes && <td className="num">{it.itemNo}</td>}
                    <td>
                      {it.item}
                      {it.missing && <span className="inv-small block screen-only">No customer item code</span>}
                      {l.not_on_order && <span className="inv-small screen-only"> · not on the order</span>}
                      {!plain && ordered(l) && <span className="inv-small block screen-only">{ordered(l)}</span>}
                      {list.length > 0 && <span className="inv-small inv-weights block">{list.map(boxLb).join(", ")}</span>}
                      {lineLots.length > 0 && <span className="inv-small block">Lot {lineLots.join(", ")}</span>}
                      {l.detail && <span className="inv-small block">{l.detail}</span>}
                      {l.note && !l.discount && <span className="inv-small block">{l.note}</span>}
                    </td>
                    <td className="num">
                      {l.kind === "shorted" ? "" : l.price != null ? `${priceText(l.price)}${l.price_unit ? PER[l.price_unit] : ""}` : <b className="screen-only">Price needed</b>}
                    </td>
                    <td className="num">
                      {l.kind === "shorted" ? (
                        "Not shipped"
                      ) : l.countNeeded ? (
                        <b className="screen-only">Count needed</b>
                      ) : plain ? (
                        Number(l.quantity)
                      ) : (
                        quantityText(l.quantity, l.price_unit)
                      )}
                    </td>
                    <td className="num">{l.grossCents != null ? centsText(l.grossCents) : ""}</td>
                    <td className="num">{plain || (l.kind === "inventory" && !l.boxes) ? "" : l.boxes}</td>
                  </tr>
                  {l.discount != null && (
                    <tr className="inv-disc">
                      <td colSpan={cols - 2}>
                        {discountText(l)}
                        {l.note ? `: ${l.note}` : ""}
                      </td>
                      <td className="num">{l.grossCents != null ? `-${centsText(l.discountCents)}` : ""}</td>
                      <td />
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>

        {req.show_cases ? (
          <div className="inv-boxed">
            <span>
              Total Cases <b className="inv-box2">{t.boxes}</b>
            </span>
            <span>
              Total LBS <b className="inv-box2">{lbText(t.lbThousandths)}</b>
            </span>
          </div>
        ) : (
          <div className="inv-count">
            {t.boxes} box{t.boxes === 1 ? "" : "es"}
            {t.lbThousandths > BigInt(0) ? ` · ${lbText(t.lbThousandths)} lb` : ""}
          </div>
        )}
        {gift && (
          <>
            <div className="inv-giftline">
              <span>{t.complete ? "Value at normal prices" : "Value so far at normal prices"}</span>
              <span>{centsText(due.valueCents)}</span>
            </div>
            <div className="inv-giftline">
              <span>{DONATION_LINE}</span>
              <span>-{centsText(due.valueCents)}</span>
            </div>
          </>
        )}
        <div className="inv-due">
          <span>{gift ? "AMOUNT DUE" : t.complete ? "TOTAL DUE" : "TOTAL DUE SO FAR"}</span>
          <span>{centsText(due.dueCents)}</span>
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
        <div className="inv-notes">
          <b>NOTES:</b> {inv.memo && <span className="whitespace-pre-line">{inv.memo}</span>}
        </div>
        {req.received_by && (
          <div className="inv-received">
            <b>Received by:</b> <span className="inv-sign" />
          </div>
        )}
        {remit && !gift && (
          <div className="inv-remit">
            <b>Please send payment to</b>
            <div className="whitespace-pre-line">{remit}</div>
          </div>
        )}
        <div className="inv-foot">
          {settings?.invoice_note && <p className="inv-footnote">{settings.invoice_note}</p>}
          <p>{gift ? "No payment is due. This product was donated." : termsLine(terms)}</p>
        </div>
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
