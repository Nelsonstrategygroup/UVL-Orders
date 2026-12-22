"use client";

// Reports > Prices (Lucas, 11/30/26): what every product costs, what it cost
// before, and when each change happened. Kathy is moving everyone to one
// price list, so this keeps a clear record of what each customer paid
// before the switch, and from when. Read-only: prices are changed in Setup >
// Prices. For anyone who can see Prices (Admin, Billing, Office).
//
// Four views: the price list on a date (3a), one product's history (3b), every
// change (3c), and one customer's prices over time (3d). The logic is in
// lib/calc/priceHistory.ts.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import PrintHeader from "@/components/PrintHeader";
import { downloadTable } from "@/components/download";
import { useStaffData } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";
import { displayName, sortByDisplayName } from "@/lib/calc/customers";
import { FREIGHT_LABEL, freightRateFor, type FreightChargeRow } from "@/lib/calc/invoice";
import { groupLead, packedWith } from "@/lib/calc/packTogether";
import {
  changeGroups,
  customerPeriods,
  customersWithOwnPrices,
  eventReason,
  linesByPrice,
  mismatchedLines,
  ownPriceOn,
  priceEvents,
  priceValue,
  type HistoryRow,
  type PriceEvent,
  type PricePeriod,
  type ReportLine,
} from "@/lib/calc/priceHistory";
import { chargeFor, priceFor, priceSource, priceText, PRICE_UNIT_SHORT, type ChargeRow, type PriceRow } from "@/lib/calc/prices";
import { groupProducts } from "@/lib/calc/products";
import { addDays, niceDate, todayISO } from "@/lib/dates";
import { loadCharges, loadFreight, loadPriceChecks, loadPrices, loadReportLines } from "@/lib/db/invoicing";
import type { CatalogProduct, Customer } from "@/lib/db/types";
import PriceList from "../../setup/PriceList";

export type PricingView = "list" | "changes" | "customer";

const WHOLE = "Whole lambs";

/** "Oct 19, 2026" */
const dateText = (d: string | null | undefined) => (d ? `${niceDate(d)}, ${d.slice(0, 4)}` : "");

/** The Pacific date a timestamp falls on: "2026-11-30". */
const pacificDay = (ts: string | undefined) =>
  ts ? new Date(ts).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }) : "";

const TABS: [PricingView, string][] = [
  ["list", "Price list"],
  ["changes", "Changes"],
  ["customer", "One customer"],
];

export default function PricingScreen({ view, product, customer }: { view: PricingView; product: string; customer: string }) {
  const { catalog, customers } = useStaffData();
  const router = useRouter();
  const loadP = useCallback((d: SupabaseClient) => loadPrices(d), []);
  const { data: prices, error: pErr } = useLive("prices", loadP, ["prices"]);
  const loadC = useCallback((d: SupabaseClient) => loadCharges(d), []);
  const { data: charges, error: cErr } = useLive("carcass-charges", loadC, ["carcass_charges"]);
  const loadF = useCallback((d: SupabaseClient) => loadFreight(d), []);
  const { data: freight, error: fErr } = useLive("freight-charges", loadF, ["freight_charges"]);
  const loadK = useCallback((d: SupabaseClient) => loadPriceChecks(d), []);
  const { data: checks } = useLive("price-checks", loadK, ["customer_price_checks"]);
  const loadL = useCallback((d: SupabaseClient) => loadReportLines(d), []);
  const { data: lines, error: lErr } = useLive("price-report-lines", loadL, ["invoice_lines", "invoices", "prices"]);

  const err = pErr ?? cErr ?? fErr;
  if (err) return <p className="note bad">Couldn&apos;t load prices: {err}</p>;
  if (!prices || !charges || !freight || !catalog || !customers) return <p className="small muted">Loading...</p>;

  const today = todayISO();
  const hasLocations = new Set(customers.list.map((c) => c.parent_customer_id).filter(Boolean));
  const storeCount = (chainId: string) => customers.list.filter((c) => c.parent_customer_id === chainId && c.active).length;
  /** "Default", "PCC (all 16 stores)", "PCC: Bellevue", "Newport Ave". */
  const whoName = (id: string | null) => {
    if (!id) return "Default";
    const c = customers.byId.get(id);
    if (!c) return "Unknown customer";
    if (hasLocations.has(id)) return `${c.name} (all ${storeCount(id)} stores)`;
    return displayName(c, customers.byId);
  };
  const chainOf = (id: string | null) => (id ? (customers.byId.get(id)?.parent_customer_id ?? null) : null);

  // Products as on Setup > Prices: one row per group packed together (Organs), whole lambs first.
  const groups = groupProducts(catalog.products.filter((p) => p.active && !p.case_of && groupLead(p.id, catalog.products) === p.id));
  groups.sort((a, b) => Number(b.group === WHOLE) - Number(a.group === WHOLE));
  const title = (p: CatalogProduct) => {
    const ids = packedWith(p.id, catalog.products);
    return ids.length > 1 ? ids.map((id) => catalog.productById.get(id)?.name ?? id).join(", ") : p.name;
  };
  const productName = (id: string) => {
    const p = catalog.productById.get(id);
    return p ? title(p) : id;
  };
  const unitOf = (id: string) => PRICE_UNIT_SHORT[catalog.productById.get(id)?.price_unit ?? "lb"];

  // Every dated price as one list: products, Mohawk charges, freight.
  const shown = new Map<string, string>();
  const rows: HistoryRow[] = [
    ...prices.map((r) => {
      shown.set(r.id, `${priceText(r.price)}${unitOf(r.product_id)}`);
      return { ...r, key: r.product_id, value: priceValue(r.price) };
    }),
    ...charges.map((r) => {
      shown.set(r.id, `${priceText(r.price)} each`);
      return { ...r, key: `charge:${r.product_id}`, value: `${r.name}|${priceValue(r.price)}` };
    }),
    ...freight.map((r) => {
      shown.set(r.id, r.method === "none" ? "No freight" : `${priceText(r.amount)} ${FREIGHT_LABEL[r.method].toLowerCase()}`);
      return { id: r.id, key: "freight", customer_id: r.customer_id, value: `${r.method} ${priceValue(r.amount)}`, effective_from: r.effective_from, note: r.note };
    }),
  ];
  const chargeName = new Map(charges.map((c) => [`charge:${c.product_id}`, c.name]));
  const keyName = (key: string) =>
    key === "freight" ? "Freight" : key.startsWith("charge:") ? (chargeName.get(key) ?? "Mohawk charge") : productName(key);

  /** The price on a history line: the price, or for an ended one what they pay next. */
  const eventPrice = (e: PriceEvent) => {
    if (e.kind !== "ended") return shown.get(e.row.id) ?? "";
    const cust = e.row.customer_id;
    const isCharge = e.row.key.startsWith("charge:");
    const pid = isCharge ? e.row.key.slice(7) : e.row.key;
    const next = isCharge
      ? chargeFor(charges, pid, cust, e.effective, chainOf(cust))
      : priceFor(prices, pid, cust, e.effective, chainOf(cust));
    if (!next) return "Customer price ended, now Price needed";
    const src = next.customer_id ? `${whoName(next.customer_id)} price` : "default";
    return `Customer price ended, now pays ${src} (${priceText(next.price)})`;
  };

  const ctx: Ctx = {
    today,
    prices,
    charges,
    freight,
    lines: lines ?? null,
    linesError: lErr,
    rows,
    groups,
    title,
    productName,
    pricedAs: (id) => catalog.productById.get(id)?.case_of ?? id,
    unitOf,
    keyName,
    whoName,
    chainOf,
    eventPrice,
    customers: customers.list,
    byId: customers.byId,
    hasLocations,
  };

  return (
    <div className="max-w-[1100px]">
      <div className="noprint">
        <h2 className="mb-1">Prices</h2>
        <p className="small muted mt-0">
          What each product costs, what it cost before, and from when. To change a price, use{" "}
          <Link href="/setup/prices" className="copy">
            Setup &gt; Prices
          </Link>
          .
        </p>
        {!product && (
          <div className="seg mb-3" role="tablist" aria-label="Prices">
            {TABS.map(([v, label]) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => router.push(`/print/pricing?view=${v}`)}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      {product ? (
        <ProductHistory ctx={ctx} productId={product} />
      ) : view === "changes" ? (
        <ChangeLog ctx={ctx} />
      ) : view === "customer" ? (
        <CustomerView ctx={ctx} customerId={customer} checks={checks ?? null} />
      ) : (
        <CurrentList ctx={ctx} />
      )}
    </div>
  );
}

type Ctx = {
  today: string;
  prices: PriceRow[];
  charges: ChargeRow[];
  freight: FreightChargeRow[];
  lines: ReportLine[] | null;
  linesError: string | null | undefined;
  rows: HistoryRow[];
  groups: { group: string; products: CatalogProduct[] }[];
  title: (p: CatalogProduct) => string;
  productName: (id: string) => string;
  /** The product a line's price is kept on: a ground lamb case uses its pack item's. */
  pricedAs: (id: string) => string;
  unitOf: (id: string) => string;
  keyName: (key: string) => string;
  whoName: (id: string | null) => string;
  chainOf: (id: string | null) => string | null;
  eventPrice: (e: PriceEvent) => string;
  customers: Customer[];
  byId: Map<string, Customer>;
  hasLocations: Set<string | null>;
};

/** Print, with the date it was printed on the page. */
function PrintButton() {
  return (
    <button type="button" className="btn" onClick={() => window.print()}>
      Print
    </button>
  );
}

// ---------------------------------------------------------------------------
// 3a. The price list on a date
// ---------------------------------------------------------------------------

function CurrentList({ ctx }: { ctx: Ctx }) {
  const [on, setOn] = useState(ctx.today);
  const { prices, charges, freight, groups, title, whoName } = ctx;
  const productIds = groups.flatMap((g) => g.products.map((p) => p.id));
  // One column for each customer or chain with a price of its own that day: chains first, then by name.
  const cols = customersWithOwnPrices(prices, productIds, on).sort(
    (a, b) => Number(ctx.hasLocations.has(b)) - Number(ctx.hasLocations.has(a)) || whoName(a).localeCompare(whoName(b)),
  );
  const chargeProducts = [...new Set(charges.map((c) => c.product_id))];
  const freightCustomers = sortByDisplayName(
    [...new Set(freight.map((f) => f.customer_id))].map((id) => ctx.byId.get(id)).filter((c): c is Customer => !!c),
    ctx.byId,
  );

  return (
    <>
      <div className="noprint mb-2 flex flex-wrap items-end gap-3">
        <label className="grid gap-1">
          <span className="lbl m-0">As of</span>
          <input type="date" className="field" value={on} onChange={(e) => setOn(e.target.value || ctx.today)} />
        </label>
        <div className="ml-auto">
          <PrintButton />
        </div>
      </div>
      <PrintHeader className="print-only" label="" title="UVL Price List" when={`As of ${dateText(on)} · Printed ${dateText(ctx.today)}`} />
      <p className="small mt-0">
        <b>As of {dateText(on)}</b> · printed {dateText(ctx.today)}. Blank means they pay the default. <span className="text-black/35">Grey</span> is their own price, the
        same as the default now: it stays if the default changes. Tap a product to see its history.
      </p>
      <div className="overflow-x-auto">
        <table className="simple">
          <thead>
            <tr>
              <th>Product</th>
              <th>Unit</th>
              <th className="text-right">Default</th>
              {cols.map((c) => (
                <th key={c} className="text-right">
                  {whoName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g.group}>
                <tr className="price-group">
                  <th colSpan={3 + cols.length} className="text-left">
                    {g.group}
                  </th>
                </tr>
                {g.products.map((p) => {
                  const d = priceFor(prices, p.id, null, on);
                  return (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">
                        <Link href={`/print/pricing?product=${encodeURIComponent(p.id)}`} className="copy">
                          {title(p)}
                        </Link>
                      </td>
                      <td className="small">{p.price_unit}</td>
                      <td className="num whitespace-nowrap text-right">
                        {d ? priceText(d.price) : <span className="tag extra">Price needed</span>}
                      </td>
                      {cols.map((c) => {
                        const own = ownPriceOn(prices, p.id, c, on);
                        // Their own price, the same as the default today: grey (Lucas, 11/30/26).
                        const same = !!own && !!d && priceValue(own.price) === priceValue(d.price);
                        return (
                          <td
                            key={c}
                            className={`num whitespace-nowrap text-right ${same ? "text-black/35" : ""}`}
                            title={same ? "Their own price, the same as the default" : undefined}
                          >
                            {own ? priceText(own.price) : ""}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="mt-4">Mohawk charges and freight</h3>
      <p className="small muted mt-0">As of {dateText(on)}. Mohawk charges are per carcass, on top of the price per lb.</p>
      <table className="simple">
        <thead>
          <tr>
            <th>Charge</th>
            <th>Who</th>
            <th className="text-right">Amount</th>
            <th>Since</th>
          </tr>
        </thead>
        <tbody>
          {chargeProducts.map((pid) => {
            const who = [null, ...new Set(charges.filter((c) => c.product_id === pid && c.customer_id).map((c) => c.customer_id!))];
            return who.map((cust) => {
              const r = cust ? ownPriceOn(charges, pid, cust, on) : chargeFor(charges.filter((c) => !c.customer_id), pid, null, on);
              if (!r) return null;
              return (
                <tr key={`${pid}|${cust}`}>
                  <td>{(r as ChargeRow).name}</td>
                  <td>{cust ? whoName(cust) : "Everyone"}</td>
                  <td className="num whitespace-nowrap text-right">{priceText(r.price)} each</td>
                  <td className="small">{dateText(r.effective_from)}</td>
                </tr>
              );
            });
          })}
          {freightCustomers.map((c) => {
            const r = freightRateFor(freight, c.id, on, null);
            if (!r) return null;
            return (
              <tr key={`freight|${c.id}`}>
                <td>Freight</td>
                <td>{whoName(c.id)}</td>
                <td className="num whitespace-nowrap text-right">
                  {r.method === "none" ? "None" : `${priceText(r.amount)} ${FREIGHT_LABEL[r.method].toLowerCase()}`}
                </td>
                <td className="small">{dateText(r.effective_from)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

// ---------------------------------------------------------------------------
// 3b. One product's history
// ---------------------------------------------------------------------------

/** Effective | Customer | Price | Entered | By | Reason, and Product when asked. */
function EventRows({ ctx, events, withProduct }: { ctx: Ctx; events: PriceEvent[]; withProduct?: boolean }) {
  return (
    <>
      {events.map((e) => (
        <tr key={`${e.kind}|${e.row.id}`}>
          <td className="whitespace-nowrap">{dateText(e.effective)}</td>
          {withProduct && <td>{ctx.keyName(e.row.key)}</td>}
          <td>{ctx.whoName(e.row.customer_id)}</td>
          <td className={e.kind === "ended" ? "small" : "num whitespace-nowrap"}>{ctx.eventPrice(e)}</td>
          <td className="small whitespace-nowrap">{e.kind === "ended" ? "" : dateText(pacificDay(e.row.entered_at))}</td>
          <td className="small">{e.kind === "ended" ? "" : e.row.entered_by_name || ""}</td>
          <td className="small">
            {eventReason(e)}
            {e.kind !== "ended" && e.row.note && e.row.note !== e.row.reason && <span className="muted block">{e.row.note}</span>}
          </td>
        </tr>
      ))}
    </>
  );
}

/** On a phone: one block per change instead of a wide table. */
function EventCards({ ctx, events, withProduct }: { ctx: Ctx; events: PriceEvent[]; withProduct?: boolean }) {
  return (
    <ul className="m-0 grid list-none gap-0 p-0 sm:hidden print:hidden">
      {events.map((e) => {
        const entered = e.kind === "ended" ? "" : dateText(pacificDay(e.row.entered_at));
        const by = e.kind === "ended" ? "" : (e.row.entered_by_name ?? "");
        return (
          <li key={`${e.kind}|${e.row.id}`} className="border-b border-black/10 py-2">
            <div className="small">
              <b>{dateText(e.effective)}</b>
              {withProduct && <> · {ctx.keyName(e.row.key)}</>} · {ctx.whoName(e.row.customer_id)}
            </div>
            <div className={e.kind === "ended" ? "" : "num text-lg font-bold"}>{ctx.eventPrice(e)}</div>
            <div className="small muted">
              {eventReason(e)}
              {e.kind !== "ended" && e.row.note && e.row.note !== e.row.reason ? ` · ${e.row.note}` : ""}
              {entered ? ` · entered ${entered}` : ""}
              {by ? ` by ${by}` : ""}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function EventHead({ withProduct }: { withProduct?: boolean }) {
  return (
    <thead>
      <tr>
        <th>Effective</th>
        {withProduct && <th>Product</th>}
        <th>Customer</th>
        <th>Price</th>
        <th>Entered</th>
        <th>By</th>
        <th>Reason</th>
      </tr>
    </thead>
  );
}

function ProductHistory({ ctx, productId }: { ctx: Ctx; productId: string }) {
  const router = useRouter();
  const events = priceEvents(ctx.rows.filter((r) => r.key === productId));
  const counts = ctx.lines ? linesByPrice(ctx.lines.map((l) => ({ ...l, product_id: ctx.pricedAs(l.product_id) })), productId) : null;
  const name = ctx.productName(productId);
  const unit = ctx.unitOf(productId);
  return (
    <>
      <div className="noprint mb-2 flex flex-wrap items-end gap-3">
        <button type="button" className="btn ghost" onClick={() => router.back()}>
          &larr; Back
        </button>
        <div className="ml-auto">
          <PrintButton />
        </div>
      </div>
      <PrintHeader className="print-only" label="" title={`Price history: ${name}`} when={`Printed ${dateText(ctx.today)}`} />
      <h3 className="mt-1">{name}</h3>
      <p className="small muted mt-0">Newest first. Price {unit.replace("/", "per ")}.</p>
      {events.length ? (
        <>
          <EventCards ctx={ctx} events={events} />
          <div className="hidden overflow-x-auto sm:block print:block">
            <table className="simple">
              <EventHead />
              <tbody>
                <EventRows ctx={ctx} events={events} />
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p>No prices yet.</p>
      )}

      <h3 className="mt-4">Invoice lines at each price</h3>
      {ctx.linesError ? (
        <p className="note small">Couldn&apos;t load the invoice lines: {ctx.linesError}</p>
      ) : !counts ? (
        <p className="small muted">Loading...</p>
      ) : !counts.length ? (
        <p className="small">No invoice lines for this product yet.</p>
      ) : (
        <>
          <p className="small muted mt-0">Drafts count at the price list&apos;s price for their invoice date. Void invoices aren&apos;t counted.</p>
          <table className="simple">
            <thead>
              <tr>
                <th className="text-right">Price</th>
                <th className="text-right">Finalized</th>
                <th className="text-right">Drafts</th>
              </tr>
            </thead>
            <tbody>
              {counts.map((c) => (
                <tr key={c.price == null ? "none" : priceValue(c.price)}>
                  <td className="num text-right">{c.price == null ? <span className="tag extra">Price needed</span> : `${priceText(c.price)}${unit}`}</td>
                  <td className="num text-right">{c.finalized}</td>
                  <td className="num text-right">{c.draft}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// 3c. Every change
// ---------------------------------------------------------------------------

function ChangeLog({ ctx }: { ctx: Ctx }) {
  const toast = useToast();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [key, setKey] = useState("");
  const [cust, setCust] = useState("");
  const [defaultOnly, setDefaultOnly] = useState(false);

  const all = useMemo(() => priceEvents(ctx.rows), [ctx.rows]);
  const keys = [...new Set(ctx.rows.map((r) => r.key))].sort((a, b) => ctx.keyName(a).localeCompare(ctx.keyName(b)));
  const custIds = [...new Set(ctx.rows.map((r) => r.customer_id).filter((c): c is string => !!c))].sort((a, b) =>
    ctx.whoName(a).localeCompare(ctx.whoName(b)),
  );
  const events = all.filter(
    (e) =>
      (!from || e.effective >= from) &&
      (!to || e.effective <= to) &&
      (!key || e.row.key === key) &&
      (!cust || e.row.customer_id === cust) &&
      (!defaultOnly || e.row.customer_id === null),
  );
  const groups = changeGroups(events);
  const mismatch = ctx.lines ? mismatchedLines(ctx.lines) : null;

  const download = async () => {
    try {
      await downloadTable(
        `UVL price changes ${ctx.today}`,
        {
          header: ["Effective", "Product", "Customer", "Price", "Entered", "By", "Reason"],
          rows: events.map((e) => [
            e.effective,
            ctx.keyName(e.row.key),
            ctx.whoName(e.row.customer_id),
            ctx.eventPrice(e),
            e.kind === "ended" ? "" : pacificDay(e.row.entered_at),
            e.kind === "ended" ? "" : (e.row.entered_by_name ?? ""),
            eventReason(e),
          ]),
        },
        "Price changes",
        "csv",
      );
    } catch {
      toast("Couldn't download. Check the internet connection.");
    }
  };

  return (
    <>
      <div className="noprint mb-2 flex flex-wrap items-end gap-3">
        <label className="grid gap-1">
          <span className="lbl m-0">From</span>
          <input type="date" className="field" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="grid gap-1">
          <span className="lbl m-0">To</span>
          <input type="date" className="field" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="grid gap-1">
          <span className="lbl m-0">Product</span>
          <select className="field" value={key} onChange={(e) => setKey(e.target.value)}>
            <option value="">All products</option>
            {keys.map((k) => (
              <option key={k} value={k}>
                {ctx.keyName(k)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="lbl m-0">Customer</span>
          <select className="field" value={cust} disabled={defaultOnly} onChange={(e) => setCust(e.target.value)}>
            <option value="">Everyone</option>
            {custIds.map((c) => (
              <option key={c} value={c}>
                {ctx.whoName(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-[44px] items-center gap-2">
          <input type="checkbox" checked={defaultOnly} onChange={(e) => setDefaultOnly(e.target.checked)} />
          Default only
        </label>
        <div className="ml-auto flex gap-2">
          <PrintButton />
          <button type="button" className="btn ghost" onClick={() => void download()} disabled={!events.length}>
            Download CSV
          </button>
        </div>
      </div>
      <PrintHeader
        className="print-only"
        label=""
        title="Price changes"
        when={`${from || to ? `${from ? dateText(from) : "Start"} to ${to ? dateText(to) : "today"} · ` : ""}Printed ${dateText(ctx.today)}`}
      />
      <p className="small muted mt-0 noprint">Newest first. Tap a date to see its changes.</p>

      {!groups.length && <p>No changes match.</p>}
      <div className="noprint grid gap-2">
        {groups.map((g) => (
          <details key={`${g.effective}|${g.reason}`} className="panel">
            <summary className="copy">
              <b>{dateText(g.effective)}</b> · {g.reason} · {g.events.length} {g.events.length === 1 ? "change" : "changes"}
            </summary>
            <EventCards ctx={ctx} events={g.events} withProduct />
            <div className="mt-2 hidden overflow-x-auto sm:block">
              <table className="simple">
                <EventHead withProduct />
                <tbody>
                  <EventRows ctx={ctx} events={g.events} withProduct />
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </div>
      {/* On paper: every change, with the date headings. */}
      <table className="simple print-only">
        <EventHead withProduct />
        <tbody>
          {groups.map((g) => (
            <Fragment key={`${g.effective}|${g.reason}`}>
              <tr className="price-group">
                <th colSpan={7} className="text-left">
                  {dateText(g.effective)} · {g.reason} · {g.events.length} {g.events.length === 1 ? "change" : "changes"}
                </th>
              </tr>
              <EventRows ctx={ctx} events={g.events} withProduct />
            </Fragment>
          ))}
        </tbody>
      </table>

      <h3 className="mt-4">Doesn&apos;t match</h3>
      {ctx.linesError ? (
        <p className="note small">Couldn&apos;t load the invoice lines: {ctx.linesError}</p>
      ) : !mismatch ? (
        <p className="small muted">Loading...</p>
      ) : !mismatch.length ? (
        <p className="small">Every invoice line with a price matches the price list for its date and customer.</p>
      ) : (
        <>
          <p className="small muted mt-0">
            Invoice lines whose price isn&apos;t the price list&apos;s for their date and customer. Listed only; nothing is changed.
          </p>
          <div className="overflow-x-auto">
            <table className="simple">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Product</th>
                  <th className="text-right">On the invoice</th>
                  <th className="text-right">Price list</th>
                </tr>
              </thead>
              <tbody>
                {mismatch.map((l, i) => (
                  <tr key={`${l.invoice_id}|${l.product_id}|${i}`}>
                    <td>
                      <Link href={`/invoices/${l.invoice_id}`} className="copy">
                        {l.number ?? "No number"}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap">{dateText(l.invoice_date)}</td>
                    <td>{ctx.whoName(l.customer_id)}</td>
                    <td>{ctx.productName(l.product_id)}</td>
                    <td className="num text-right">{l.line_price == null ? "" : priceText(l.line_price)}</td>
                    <td className="num text-right">{l.list_price == null ? "Price needed" : priceText(l.list_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// 3d. One customer's prices over time
// ---------------------------------------------------------------------------

function CustomerView({
  ctx,
  customerId,
  checks,
}: {
  ctx: Ctx;
  customerId: string;
  checks: Awaited<ReturnType<typeof loadPriceChecks>> | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"history" | "list">("history");
  // Locations that are billed (not a chain's own row).
  const billable = sortByDisplayName(
    ctx.customers.filter((c) => (c.active || c.id === customerId) && !ctx.hasLocations.has(c.id)),
    ctx.byId,
  );
  const c = customerId ? ctx.byId.get(customerId) : undefined;
  const picker = (
    <label className="noprint grid max-w-[22rem] gap-1">
      <span className="lbl m-0">Customer</span>
      <select
        className="field"
        value={customerId}
        onChange={(e) => router.replace(`/print/pricing?view=customer&customer=${encodeURIComponent(e.target.value)}`)}
      >
        <option value="">Pick a customer</option>
        {billable.map((b) => (
          <option key={b.id} value={b.id}>
            {ctx.whoName(b.id)}
          </option>
        ))}
      </select>
    </label>
  );
  if (!c) return picker;

  const chainId = c.parent_customer_id;
  const chainName = chainId ? (ctx.byId.get(chainId)?.name ?? "") : "";
  const name = ctx.whoName(c.id);
  const fromText = (r: PriceRow | null) => {
    if (!r) return "";
    const s = priceSource(r, c.id);
    return s === "own" ? "Their own price" : s === "chain" ? `${chainName} price` : "Default";
  };
  /** "Oct 8, 2026 to Nov 25, 2026", "Nov 26, 2026 to today". */
  const when = (p: { from: string; to: string | null }) => (
    <>
      <span className="whitespace-nowrap">{dateText(p.from)}</span> to{" "}
      <span className="whitespace-nowrap">{p.to ? dateText(p.to) : "today"}</span>
    </>
  );
  const periodRows = (label: string, periods: PricePeriod[], unit: string) =>
    periods.map((p, i) => (
      <tr key={`${label}|${p.from}`}>
        <td>{i === 0 ? <b>{label}</b> : ""}</td>
        <td className="small">{when(p)}</td>
        <td className="whitespace-nowrap">
          <span className="num">{p.row ? `${priceText(p.row.price)}${unit}` : <span className="tag extra">Price needed</span>}</span>
          <span className="small muted block">{fromText(p.row)}</span>
        </td>
      </tr>
    ));
  // Freight: their own setting, else their chain's, over time.
  const freightPeriods = (() => {
    const mine = ctx.freight.filter((f) => f.customer_id === c.id || f.customer_id === chainId);
    const dates = [...new Set(mine.map((f) => f.effective_from))].filter((d) => d <= ctx.today).sort();
    const out: { from: string; to: string | null; row: FreightChargeRow | null }[] = [];
    for (const d of dates) {
      const row = freightRateFor(mine, c.id, d, chainId);
      const last = out[out.length - 1];
      if (last && last.row?.method === row?.method && String(last.row?.amount) === String(row?.amount)) continue;
      if (last) last.to = addDays(d, -1);
      out.push({ from: d, to: null, row });
    }
    return out.reverse();
  })();

  return (
    <>
      <div className="noprint mb-2 flex flex-wrap items-end gap-3">
        {picker}
        <div className="seg" role="group" aria-label="Show">
          <button type="button" aria-pressed={mode === "history"} onClick={() => setMode("history")}>
            Every price paid
          </button>
          <button type="button" aria-pressed={mode === "list"} onClick={() => setMode("list")}>
            Price list on one date
          </button>
        </div>
        {mode === "history" && (
          <div className="ml-auto">
            <PrintButton />
          </div>
        )}
      </div>
      {mode === "list" ? (
        <PriceList
          key={c.id}
          customer={c}
          name={name}
          chainName={chainName}
          check={checks?.get(c.id)}
          groups={ctx.groups}
          title={ctx.title}
          prices={ctx.prices}
          charges={ctx.charges}
        />
      ) : (
        <>
          <PrintHeader className="print-only" label="" title={`Prices paid: ${name}`} when={`Printed ${dateText(ctx.today)}`} />
          <p className="mt-2">
            <b>{name}</b> · every price they&apos;ve paid, newest first, through today.
          </p>
          <div className="overflow-x-auto">
            <table className="simple">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>When</th>
                  <th>Price</th>
                </tr>
              </thead>
              <tbody>
                {ctx.groups.map((g) => {
                  const body = g.products.flatMap((p) =>
                    periodRows(ctx.title(p), customerPeriods(ctx.prices, p.id, c.id, chainId, ctx.today), ctx.unitOf(p.id)),
                  );
                  if (!body.length) return null;
                  return (
                    <Fragment key={g.group}>
                      <tr className="price-group">
                        <th colSpan={3} className="text-left">
                          {g.group}
                        </th>
                      </tr>
                      {body}
                    </Fragment>
                  );
                })}
                <tr className="price-group">
                  <th colSpan={3} className="text-left">
                    Mohawk charges and freight
                  </th>
                </tr>
                {[...new Set(ctx.charges.map((x) => x.product_id))].flatMap((pid) =>
                  periodRows(ctx.keyName(`charge:${pid}`), customerPeriods(ctx.charges, pid, c.id, chainId, ctx.today), " each"),
                )}
                {freightPeriods.map((p, i) => (
                  <tr key={`freight|${p.from}`}>
                    <td>{i === 0 ? <b>Freight</b> : ""}</td>
                    <td className="small">{when(p)}</td>
                    <td>
                      <span className="num">
                        {!p.row || p.row.method === "none"
                          ? "None"
                          : `${priceText(p.row.amount)} ${FREIGHT_LABEL[p.row.method].toLowerCase()}`}
                      </span>
                      <span className="small muted block">
                        {p.row?.customer_id === c.id ? "Their own" : p.row ? `${chainName} freight` : ""}
                      </span>
                    </td>
                  </tr>
                ))}
                {!freightPeriods.length && (
                  <tr>
                    <td>Freight</td>
                    <td colSpan={2} className="small">
                      None set
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
