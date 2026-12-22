// The pallet paperwork (Lucas, 11/2/26), drawn from lib/calc/paperwork.ts:
// - CrossDockSheet: one Letter page per distributor per ship date, a band in
//   the distributor's color with its name large in white (never its short code alone: 11/10/26),
//   the pallets (Plymouth 1, 2, 3) with cases and weight, big totals, and
//   Received by / Date. Dark colors only, so it reads in black and white.
// - PalletLabel: Letter landscape for the outside of a pallet: the carrier
//   "to" the distributor, the stores on it, "Pallet 1 of 3" and the cases,
//   and the pallet numbered among all the distributor's pallets that week.
// - CustomerPages: the manifest, one customer per page: a row per product
//   with its boxes (shaded when there are 2 or more), the customer's total,
//   Received by / Date. A long customer carries on to a second page with the
//   header repeated ("page 2 of 2").
// Counts and weights all come from the scanned box records. Warnings (a box
// ID used twice, a box with no weight) never print: they're on screen only,
// above the preview, and asked about before printing (components/PrintGuard).
// A box with no weight prints a blank weight.

import type { CSSProperties } from "react";
import { lbWords, manifestPages, type CrossDockGroup, type CrossDockPallet, type CustomerManifest, type PwDistributor } from "@/lib/calc/paperwork";
import type { Contact } from "@/lib/db/packing";
import { longDate, shipDay, weekName } from "@/lib/dates";
import { invLabel } from "@/lib/weekInv";

export type PaperworkContext = {
  company: string;
  inv: string | null;
  week: string;
  shipFrom: string;
  contacts: Contact[];
};

const contactLine = (c: Contact) => [c.name, c.phone, c.email].filter(Boolean).join(" · ");
/** "Monday, Nov 2", or a line to write the date on. */
const colorVars = (color: string) => ({ "--pw-color": color }) as CSSProperties;

// ---------------------------------------------------------------------------
// Cross dock sheet
// ---------------------------------------------------------------------------

export function CrossDockSheet({ group, ctx }: { group: CrossDockGroup; ctx: PaperworkContext }) {
  const p = group.point;
  return (
    <section className="pw-page cd" style={colorVars(p.color)}>
      <div className="cd-band">
        {/* The full name; the code ("PP") isn't printed: a new employee won't know it (Lucas, 11/10/26). */}
        <span className="cd-name">{p.name}</span>
      </div>
      <div className="cd-meta">
        <div className="cd-meta-left">
          <div>
            <b>Carrier:</b> {p.carrier ? <span className="cd-who">{p.carrier}</span> : <span className="pw-line" />}
          </div>
          <div>
            <b>Cross dock:</b> {p.crossDock ? <span className="cd-who">{p.crossDock}</span> : <span className="pw-line" />}
          </div>
          <div>
            <b>Ship date:</b> {longDate(group.shipDate ?? shipDay(ctx.week))}
          </div>
        </div>
        <div className="cd-inv">{invLabel(ctx.inv)}</div>
      </div>
      <div className="cd-from">
        <b>{ctx.company}</b>
        {ctx.contacts.map((c, i) => (
          <span key={i}>
            {" "}
            · {i === 0 ? "Contact" : "Also"}: {contactLine(c)}
          </span>
        ))}
        <span> · Packing {weekName(ctx.week)}</span>
      </div>
      <table className="cd-table">
        <thead>
          <tr>
            <th>Pallet</th>
            <th>No.</th>
            <th className="num">Cases</th>
            <th className="num">Weight (lb)</th>
            <th className="cd-notes">Notes</th>
          </tr>
        </thead>
        <tbody>
          {group.pallets.map((r) => (
            <tr key={r.pallet.id}>
              <td>
                <b>{r.name}</b>
                <div className="cd-custs">{r.customers}</div>
              </td>
              <td>{r.pallet.tag}</td>
              <td className="num">{r.cases}</td>
              <td className="num">
                {lbWords(r.lb).replace(" lb", "")}
              </td>
              <td className="cd-notes">
                <span className="pw-line wide" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="cd-totals">
        <div>
          <span>Pallets</span>
          <b>{group.pallets.length}</b>
        </div>
        <div>
          <span>Cases</span>
          <b>{group.cases}</b>
        </div>
        <div>
          <span>Weight</span>
          <b>{lbWords(group.lb)}</b>
        </div>
      </div>
      <div className="cd-bottom">
        <div className="cd-bar">{p.name}</div>
        <div className="mf-sign">
          <span>
            Received by <span className="mf-line wide" />
          </span>
          <span>
            Date <span className="mf-line" />
          </span>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Pallet label
// ---------------------------------------------------------------------------

export function PalletLabel({ row, group, ctx }: { row: CrossDockPallet; group: CrossDockGroup; ctx: PaperworkContext }) {
  const p = group.point;
  const contact = ctx.contacts[0];
  return (
    <section className="pw-page plab" style={colorVars(p.color)}>
      <div className="plab-top">
        <b>{ctx.company}</b>
        <span>
          Cross dock {longDate(group.shipDate ?? shipDay(ctx.week))} · {invLabel(ctx.inv)}
        </span>
      </div>
      <div className="plab-center">
        {p.carrier && <div className="plab-carrier">{p.carrier}</div>}
        {p.carrier && <div className="plab-to">to</div>}
        <div className="plab-dist">{p.name}</div>
        <div className="plab-custs">{row.customers}</div>
      </div>
      <div className="plab-boxes">
        <div>
          <span>Pallet</span>
          <b>
            {row.n} of {row.of}
          </b>
        </div>
        <div>
          <span>Cases</span>
          <b>{row.cases}</b>
        </div>
      </div>
      <div className="plab-foot">
        <span>
          {row.pallet.tag} · {lbWords(row.lb)}
        </span>
        {contact && <span>{[contact.name, contact.phone].filter(Boolean).join(" · ")}</span>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The manifest: a cover page per pallet, then one page per customer
// ---------------------------------------------------------------------------

/** Lines on a customer page: fixed heights (in), so a long customer splits into pages the app can number. */
export const CM = { rowH: 0.24, pageH: 10.2, head: 2.3, colHead: 0.3, pageOf: 0.25, foot: 1.35 } as const;

/**
 * A pallet's cover page, before its customers (Lucas, 11/2/26): the pallet
 * large in the distributor's color with its short code, each customer's boxes
 * and weight, and the pallet's total.
 */
export function PalletCover({
  tag,
  palletName,
  point,
  customers,
  shipDate,
  ctx,
}: {
  tag: string;
  /** "Plymouth 1 of 3", or "" when the pallet has no distributor. */
  palletName: string;
  point: PwDistributor | null;
  customers: CustomerManifest[];
  shipDate: string | null;
  ctx: PaperworkContext;
}) {
  const boxes = customers.reduce((s, c) => s + c.boxes, 0);
  const lb = Math.round(customers.reduce((s, c) => s + c.lb, 0) * 100) / 100;
  return (
    <section className="pw-page cmc" style={colorVars(point?.color ?? "#333333")}>
      <div className="cd-band">
        <span className="cd-name">
          {tag}
          {palletName ? ` · ${palletName}` : ""}
        </span>
        {point && <span className="cd-code cd-code-name">{point.name}</span>}
      </div>
      <div className="cd-meta">
        <div className="cd-meta-left">
          <div>
            <b>{ctx.company}</b> · Pallet manifest
          </div>
          {point && (
            <div>
              <b>Via:</b> {point.name}
              {point.carrier ? ` · Carrier: ${point.carrier}` : ""}
            </div>
          )}
          <div>
            <b>Packing</b> {weekName(ctx.week)} · <b>Ship date</b> {longDate(shipDate ?? shipDay(ctx.week))}
          </div>
        </div>
        <div className="cd-inv">{invLabel(ctx.inv)}</div>
      </div>
      <table className="cmc-table">
        <thead>
          <tr>
            <th>Customer</th>
            <th className="num">Boxes</th>
            <th className="num">Net weight</th>
          </tr>
        </thead>
        <tbody>
          {customers.map((c) => (
            <tr key={c.customer}>
              <td>{c.customer}</td>
              <td className="num">{c.boxes}</td>
              <td className="num">{lbWords(c.lb)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mf-total">
        <span>
          {tag}: {customers.length} customer{customers.length === 1 ? "" : "s"}, {boxes} box{boxes === 1 ? "" : "es"}
        </span>
        <span>{lbWords(lb)}</span>
      </div>
    </section>
  );
}

/** One customer's pages. */
export function CustomerPages({
  cm,
  point,
  palletTag,
  palletName,
  storeN,
  storeOf,
  shipDate,
  ctx,
}: {
  cm: CustomerManifest;
  point: PwDistributor | null;
  palletTag: string;
  /** "Plymouth 1 of 3", or "" when the pallet has no distributor. */
  palletName: string;
  /** "Store 2 of 5 on P1". */
  storeN: number;
  storeOf: number;
  shipDate: string | null;
  ctx: PaperworkContext;
}) {
  const room = CM.pageH - CM.head - (ctx.shipFrom ? 0.6 : 0) - CM.colHead - CM.pageOf;
  const pages = manifestPages(cm.rows, Math.floor(room / CM.rowH), Math.floor((room - CM.foot) / CM.rowH));
  return (
    <>
      {pages.map((rows, i) => {
        return (
          <section key={i} className="pw-page cm" style={colorVars(point?.color ?? "#333333")}>
            <div className="cm-head">
              <div className="cm-head-left">
                <div className="cm-co">{ctx.company}</div>
                <div className="cm-cust">{cm.customer}</div>
                <div className="cm-pallet">
                  {point && <span className="cm-code">{point.name}</span>}
                  <b>
                    {palletTag}
                    {palletName ? ` · ${palletName}` : ""}
                  </b>
                  <span className="cm-store">
                    Store {storeN} of {storeOf} on {palletTag}
                  </span>
                </div>
              </div>
              <div className="cm-inv">{invLabel(ctx.inv)}</div>
            </div>
            <div className="cm-dates">
              <span>
                <b>Packing</b> {weekName(ctx.week)}
              </span>
              <span>
                <b>Ship date</b> {longDate(shipDate ?? shipDay(ctx.week))}
              </span>
              {cm.lot && (
                <span>
                  <b>Lot</b> {cm.lot}
                </span>
              )}
            </div>
            <div className="cm-deliver">
              <div>
                <b>Deliver to:</b> <span className="mf-ship">{cm.customer}</span>
              </div>
              {point && (
                <div>
                  <b>Via:</b> {point.name}
                  {point.carrier ? ` · Carrier: ${point.carrier}` : ""}
                </div>
              )}
              {ctx.shipFrom && (
                <div className="cm-from">
                  <b>Ship from:</b> <span className="whitespace-pre-line">{ctx.shipFrom}</span>
                </div>
              )}
            </div>
            {pages.length > 1 && (
              <p className="cm-pageof">
                {cm.customer}, page {i + 1} of {pages.length}
              </p>
            )}
            <table className="cm-table">
              <thead>
                <tr>
                  <th className="cm-col-product">Product</th>
                  <th className="cm-col-count">Boxes</th>
                  <th className="cm-col-boxes">Box ID (last 6) - net weight</th>
                  <th className="cm-col-lb num">Net weight</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.product} className={r.boxes > 1 ? "cm-multi" : undefined} style={{ height: `${CM.rowH}in` }}>
                    <td>
                      {r.product}
                      {r.lot && <span className="cm-lot"> · Lot {r.lot}</span>}
                    </td>
                    <td className="cm-count">{r.boxes}</td>
                    <td>
                      <div className={r.entries.some((e) => e.lot) ? "cm-boxes cm-boxes-lots" : "cm-boxes"}>
                        {r.entries.map((e, n) => {
                          const comma = n < r.entries.length - 1 ? "," : "";
                          return (
                            <span key={e.id}>
                              <span className="cm-nowrap">
                                {e.text}
                                {!e.lot && comma}
                              </span>
                              {e.lot && (
                                <>
                                  {" "}
                                  <span className="cm-nowrap cm-box-lot">
                                    ({e.lot}){comma}
                                  </span>
                                </>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="cm-lb num">{r.lb == null ? "" : lbWords(r.lb)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {i === pages.length - 1 && (
              <>
                <div className="mf-total">
                  <span>
                    {cm.customer}: {cm.boxes} box{cm.boxes === 1 ? "" : "es"}
                  </span>
                  <span>{lbWords(cm.lb)}</span>
                </div>
                <div className="mf-sign">
                  <span>
                    Received by <span className="mf-line wide" />
                  </span>
                  <span>
                    Date <span className="mf-line" />
                  </span>
                </div>
                <p className="mf-foot">Copy 1 ships with pallet / Copy 2 retained.</p>
              </>
            )}
          </section>
        );
      })}
    </>
  );
}
