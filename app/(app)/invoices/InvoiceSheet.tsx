// The printed invoice (SPEC 15): one location, Letter, portrait. One layout
// for every customer. Its look since 12/15/26 (SPEC 28): the clover mark (12/22/26) and our name top left,
// the title and origin line top right, Bill to beside the facts, totals together,
// Notes beside Received by. The PDF (lib/pdf/invoice.ts) draws the same.
// Before that:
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
import { CLOVER_PATH, CLOVER_SIZE, CLOVER_TEAL } from "@/lib/brand/clover";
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
  const title = gift ? (draft ? "DRAFT DONATION RECEIPT" : "DONATION RECEIPT") : draft ? "DRAFT INVOICE" : "INVOICE";
  // Light shading on every other printed line (12/15/26); a discount row shades with its line.
  const shaded = new Set(lines.filter((l) => l.kind !== "shorted").filter((_, n) => n % 2 === 1).map((l) => l.id));
  return (
    <div className="invsheet">
      <section className={`inv-page${draft ? " inv-draft" : ""}`}>
        {mark && (
          <div className="inv-watermark" aria-hidden="true">
            {mark}
          </div>
        )}
        {/* The top (12/15/26): our name and the clover mark on the left, the title and the origin line on the right. */}
        <div className="inv-top2">
          <div className="inv-brand">
            <svg className="inv-logo" viewBox={`0 0 ${CLOVER_SIZE} ${CLOVER_SIZE}`} aria-hidden="true">
              <path d={CLOVER_PATH} fill={CLOVER_TEAL} fillRule="evenodd" />
            </svg>
            <div>
              <div className="inv-brandname">{from[0]}</div>
              <div className="inv-brandaddr">{[from.slice(1).join(", "), settings?.business_phone, settings?.business_email].filter(Boolean).join(" · ")}</div>
            </div>
          </div>
          <div className="inv-titleblock">
            <div className={`inv-bigword${gift || draft ? " inv-bigword-long" : ""}`}>{title}</div>
            {req.origin_on && req.origin_text && <div className={`inv-origin${req.origin_highlight ? " inv-hl" : ""}`}>{req.origin_text}</div>}
          </div>
        </div>
        {gift && (
          <div className="inv-donation">
            DONATION · No charge · Not a sale
            {donationNote ? <span className="block font-normal">{donationNote}</span> : null}
          </div>
        )}
        {/* Bill to and the store on the left, the facts on the right. */}
        <div className="inv-meta">
          <div className="inv-billto">
            <div className="inv-label">Bill to</div>
            <div className="inv-who">{req.bill_to_name || customerName}</div>
            {billTo && <div className="whitespace-pre-line">{billTo}</div>}
            {store && (
              <div className="inv-store">
                <span className="inv-label">Store</span> <b>{store.name}</b>
                {store.number && <b className="inv-storeno">{store.number}</b>}
              </div>
            )}
          </div>
          <table className="inv-facts2">
            <tbody>
              <tr>
                <th>{gift ? "Receipt no." : "Invoice no."}</th>
                <td>{inv.number ?? <span className="screen-only">Number needed</span>}</td>
              </tr>
              <tr>
                <th>Date</th>
                <td>{shortDate(inv.invoice_date)}</td>
              </tr>
              <tr>
                <th>Supplier</th>
                <td>{req.supplier}</td>
              </tr>
              {req.vendor_number && (
                <tr>
                  <th>Vendor no.</th>
                  <td>{req.vendor_number}</td>
                </tr>
              )}
              {lots.header && (
                <tr>
                  <th>Lot no.</th>
                  <td>{lots.header}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <table className="inv-table inv-lines">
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
              const shade = shaded.has(l.id) ? " inv-alt" : "";
              return (
                <Fragment key={l.id}>
                  <tr className={l.kind === "shorted" ? "inv-short screen-only" : shade.trim()}>
                    {codes && <td className="num">{it.itemNo}</td>}
                    <td>
                      <span className="inv-itemname">{it.item}</span>
                      {it.missing && <span className="inv-small block screen-only">No customer item code</span>}
                      {l.not_on_order && <span className="inv-small screen-only"> · not on the order</span>}
                      {!plain && ordered(l) && <span className="inv-small block screen-only">{ordered(l)}</span>}
                      {list.length > 0 && <span className="inv-small inv-weights block">{list.map(boxLb).join(", ")}</span>}
                      {lineLots.length > 0 && <span className="inv-small inv-lot block">Lot {lineLots.join(", ")}</span>}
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
                    <tr className={`inv-disc${shade}`}>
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

        {/* Totals together (12/15/26): cases (or boxes) and pounds on the left, the amount due on the right. */}
        <div className="inv-sum">
          <div className="inv-counts">
            <div>
              {req.show_cases ? "Total cases" : "Total boxes"}
              <b>{t.boxes}</b>
            </div>
            {(req.show_cases || t.lbThousandths > BigInt(0)) && (
              <div>
                Total lbs<b>{lbText(t.lbThousandths)}</b>
              </div>
            )}
          </div>
          <div className="inv-duebox">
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
          </div>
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
        {/* Notes and Received by side by side, then remit-to, the footer note and the terms. */}
        <div className="inv-boxes2">
          <div>
            <div className="inv-label">Notes</div>
            {inv.memo && <div className="whitespace-pre-line">{inv.memo}</div>}
          </div>
          {req.received_by && (
            <div>
              <div className="inv-label">Received by</div>
              <div className="inv-sign2" />
            </div>
          )}
        </div>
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
