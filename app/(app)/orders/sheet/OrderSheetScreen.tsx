"use client";

// Paper order sheets: every product in its group, with room to write the
// amount and a note, for taking orders by phone away from the screen. One
// sheet per customer location, or a blank one. For a customer: what they
// usually buy first (the same rule as the order screen), their last order's
// amounts, the scheduled delivery, and the week's invoice batch
// (change request 10/22/26).

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStaffData } from "@/components/data/StaffData";
import { useWeekData } from "@/components/data/useWeekData";
import PrintHeader, { PageFooter } from "@/components/PrintHeader";
import { useWeek } from "@/components/Week";
import { downloadTable } from "@/components/download";
import { orderGridTable } from "@/lib/reports";
import { displayName, orderingCustomers, sortByDisplayName } from "@/lib/calc/customers";
import { deliveryDate, deliveryDayOf, type LastOrder } from "@/lib/calc/lastOrder";
import { fmt } from "@/lib/calc/num";
import { orderable, withCaseItems } from "@/lib/calc/caseItems";
import { groupProducts } from "@/lib/calc/products";
import { blankLines, orderSheetWeeks, recentProducts } from "@/lib/calc/kathySheet";
import { lineUnit, unitWord } from "@/lib/calc/units";
import { DAYS, niceDate, todayISO, weekName } from "@/lib/dates";
import { invFileName, invLabel } from "@/lib/weekInv";
import type { CatalogProduct, Customer, OrderRequest } from "@/lib/db/types";
import { askedOn, requestText } from "@/components/RequestedLines";
import { qtyText } from "@/lib/orders";

const BLANK = "";
const EVERYONE = "__all";

/** How it's ordered, for the "Comes in" column: "pcs", "packs of 2", "pcs or lb (circle)". */
function comesIn(p: CatalogProduct): string {
  const one = (u: string) =>
    u === "pack" && p.pieces_per_pack
      ? `packs of ${fmt(p.pieces_per_pack)}`
      : u === "pack" && p.lb_per_unit
        ? `${fmt(p.lb_per_unit)} lb packs`
        : u === "case" && p.lb_per_unit
          ? p.case_of ? "cases" : `cases (~${fmt(p.lb_per_unit)} lb)`
          : u === "each" && p.lb_per_unit && p.lb_per_unit >= 10
            ? `pcs (~${fmt(p.lb_per_unit)} lb)`
            : unitWord(u);
  const base = p.alt_unit ? `${one(p.unit)} or ${unitWord(p.alt_unit)}` : one(p.unit);
  return p.order_step && p.order_step !== 1 ? `${base}, by ${fmt(p.order_step)}` : base;
}

/** "Sat Oct 31" */
const dayAndDate = (iso: string) => `${DAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()].slice(0, 3)} ${niceDate(iso)}`;

/**
 * A part of the sheet. writeIn: empty rows at its end to write in something
 * else by hand (only after "What they usually buy"); "fill" on Kathy's Order
 * Sheets: as many as finish the page.
 */
type Section = { title: string | null; groups: { group: string; products: CatalogProduct[] }[]; writeIn?: number | "fill" };

/**
 * One printed Letter page inside the 0.4in margins, in CSS pixels (96 per
 * inch), less a little so rounding never spills a line onto a blank page.
 * The sheet is the same width on screen (8.5in less 0.4in padding each side),
 * so its height on screen is its height on paper.
 */
const PAGE_PX = (11 - 0.8) * 96 - 10;

/**
 * Empty rows to write in by hand, right after what the customer usually buys
 * (Kathy, 10/28/26: a customer asks for something else on the call, and
 * she writes it here instead of hunting through the sheet). Paper only:
 * never entered or saved.
 */
const WRITE_IN_ROWS = 4;

function Sheet({
  customer,
  name,
  sections,
  lastOrder,
  delivery,
  invoice,
  week,
  requests,
  movedOut,
  products,
  kathy = false,
}: {
  customer: Customer | null;
  name: string;
  sections: Section[];
  lastOrder: LastOrder | undefined;
  /** "Sat Oct 31", or "" to write in. */
  delivery: string;
  /** The week's invoice number, or "" to write in. */
  invoice: string;
  /** "Packing Mon Nov 2", or "" on a sheet for no particular week. */
  week: string;
  /** Requested for this week, to confirm on the call (listed first, not again below). */
  requests: OrderRequest[];
  /** "Moved to next week: 12 packs Front Shanks" at the bottom. */
  movedOut: string;
  products: Map<string, CatalogProduct>;
  /** Kathy's Order Sheets: no page footer of its own (the page sets one that says "Kathy's"). */
  kathy?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  const fill = sections.some((s) => s.writeIn === "fill");
  // Blank lines to the bottom of the page: drawn with one, measured, then set (Kathy's Order Sheets).
  const [fillRows, setFillRows] = useState(1);
  // Measured after every render (the list or the week can change); it only sets a new count, so it settles at once.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = ref.current;
    if (!fill || !el) return;
    const blanks = el.querySelectorAll<HTMLElement>("tr.os-blank");
    if (!blanks.length) return;
    const style = getComputedStyle(el);
    const height = el.getBoundingClientRect().height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const row = blanks[0].getBoundingClientRect().height;
    const heads = el.querySelector<HTMLElement>("table.os-part thead")?.getBoundingClientRect().height ?? 0;
    const { lines } = blankLines({ used: height - blanks.length * row, page: PAGE_PX, row, perExtraPage: heads + row });
    if (lines !== fillRows) setFillRows(lines);
  });
  const phone = customer?.contacts.find((k) => k.phone)?.phone ?? "";
  const contact = customer?.contacts.find((k) => k.name)?.name ?? "";
  return (
    <section ref={ref} className={kathy ? "ordersheet os-kathy" : "ordersheet"}>
      <PrintHeader inv={invoice || null} title={<h1>Umpqua Valley Lamb · Order</h1>} when={week} footer={!kathy} />
      <div className="os-head">
        <div>
          <b>Customer</b>
          {name}
        </div>
        <div>
          <b>Scheduled delivery</b>
          {delivery}
        </div>
        <div>
          <b>Contact</b>
          {contact}
          {contact && phone ? " · " : ""}
          {phone}
        </div>
        <div>
          <b>Called</b>
        </div>
        <div>
          <b>Call day</b>
          {customer?.call_day ?? ""}
        </div>
        {customer && (
          <div className="os-last">
            <b>Last order</b>
            {lastOrder ? weekName(lastOrder.week) : "None yet"}
          </div>
        )}
      </div>
      {requests.length > 0 && (
        <table className="os-requested">
          <colgroup>
            <col className="os-prod" />
            <col className="os-unit" />
            <col className="os-lastq" />
            <col className="os-qty" />
            <col className="os-note" />
          </colgroup>
          <thead>
            <tr className="os-section">
              <th colSpan={5}>Requested, confirm on the call</th>
            </tr>
            <tr>
              <th>Product</th>
              <th>Comes in</th>
              <th>Requested</th>
              <th>How many</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((r) => {
              const p = products.get(r.product_id);
              return (
                <tr key={r.id}>
                  <td>{p?.name ?? r.product_id}</td>
                  <td className="os-unit">{p ? comesIn(p) : ""}</td>
                  <td className="os-lastq">
                    {qtyText(r.qty, r.unit ?? p?.unit ?? "each")}, asked {askedOn(r)}
                  </td>
                  <td />
                  <td />
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {/* One table per section, with a gap between, so what they usually buy
          (and the write-in lines) stands apart from the other products
          (Lucas, 10/28/26). Each has its own headings, repeated on a new page. */}
      {sections.map((s) => (
        <table key={s.title ?? "all"} className="os-part">
          <colgroup>
            <col className="os-prod" />
            <col className="os-unit" />
            <col className="os-lastq" />
            <col className="os-qty" />
            <col className="os-note" />
          </colgroup>
          <thead>
            {s.title && (
              <tr className="os-section">
                <th colSpan={5}>{s.title}</th>
              </tr>
            )}
            <tr>
              <th>Product</th>
              <th>Comes in</th>
              <th>Last order</th>
              <th>How many</th>
              <th>Note</th>
            </tr>
          </thead>
          <SectionRows section={s} lastOrder={lastOrder} fillRows={fillRows} />
        </table>
      ))}
      {movedOut && <p className="os-moved">Moved to next week: {movedOut}</p>}
      <div className="os-foot">
        Other notes, call back, delivery changes
        {/* One line (was two) since the sections were split into two tables (Lucas, 10/28/26). */}
        <div />
      </div>
    </section>
  );
}

function SectionRows({ section, lastOrder, fillRows }: { section: Section; lastOrder: LastOrder | undefined; fillRows: number }) {
  const writeIn = section.writeIn === "fill" ? fillRows : (section.writeIn ?? 0);
  return (
    <>
      {section.groups.map((g) => (
        <tbody key={g.group}>
          <tr className="os-group">
            <th colSpan={5}>{g.group}</th>
          </tr>
          {g.products.map((p, i) => {
            const last = lastOrder?.lines[p.id] ?? 0;
            return (
              <tr key={p.id} className={i % 2 ? "zebra" : undefined}>
                <td>{p.name}</td>
                <td className="os-unit">{comesIn(p)}</td>
                <td className="os-lastq">{last > 0 ? qtyText(last, lineUnit(p.id, p, lastOrder?.units)) : ""}</td>
                <td />
                <td />
              </tr>
            );
          })}
        </tbody>
      ))}
      {writeIn ? (
        <tbody className="os-writein">
          <tr className="os-group">
            <th colSpan={5}>Something else</th>
          </tr>
          {Array.from({ length: writeIn }, (_, i) => (
            <tr key={i} className="os-blank">
              <td />
              <td />
              <td />
              <td />
              <td />
            </tr>
          ))}
        </tbody>
      ) : null}
    </>
  );
}

/**
 * The order sheets, or with kathy Kathy's Order Sheets (12/15/26): the same
 * sheet listing only what the location ordered in the last few weeks (Setup >
 * Order sheets), then blank lines to the bottom of the page.
 */
export default function OrderSheetScreen({ kathy = false }: { kathy?: boolean }) {
  const { catalog, customers, error } = useStaffData();
  const { week } = useWeek();
  const { data } = useWeekData(week);
  const [who, setWho] = useState<string>(kathy ? EVERYONE : BLANK);
  const [withWeek, setWithWeek] = useState(true);
  const [printAll, setPrintAll] = useState(false);

  // "Print all customers": show every sheet, then print once they're on the page.
  useEffect(() => {
    if (!printAll || who !== EVERYONE) return;
    const t = setTimeout(() => {
      setPrintAll(false);
      window.print();
    }, 300);
    return () => clearTimeout(t);
  }, [printAll, who]);

  if (error) return <p className="note bad">Couldn&apos;t load: {error}</p>;
  if (!catalog || !customers || (kathy && !data)) return <div className="empty">Loading...</div>;

  const active = catalog.products.filter(orderable);
  const everything = groupProducts(active);
  const list = sortByDisplayName(orderingCustomers(customers.list), customers.byId);
  // The week's invoice number (Setup > Invoicing), the same as on the cut sheet and invoices.
  const invoice = withWeek && data?.weekRow?.invoice_number != null ? String(data.weekRow.invoice_number) : "";

  /** What they usually buy first (the order screen's rule: anything they've ever ordered, or have on this week's order), then the rest. */
  const weeks = orderSheetWeeks(catalog.settings?.order_sheet_weeks);
  const sectionsFor = (c: Customer | null): Section[] => {
    if (!c) return kathy ? [{ title: null, groups: [], writeIn: "fill" }] : [{ title: null, groups: everything }];
    // Products requested this week are in their own box at the top, not again below.
    const asked = new Set((data?.requests.get(c.id) ?? []).map((r) => r.product_id));
    const withoutAsked = (s: Section[]): Section[] =>
      s.map((x) => ({ ...x, groups: x.groups.map((g) => ({ ...g, products: g.products.filter((p) => !asked.has(p.id)) })).filter((g) => g.products.length) }));
    return withoutAsked(kathy ? sectionsForKathy(c) : sectionsForAll(c));
  };
  /** Kathy's: what they ordered in the last `weeks` weeks or have on this week's order, then blank lines to the bottom of the page. */
  const sectionsForKathy = (c: Customer): Section[] => {
    const show = recentProducts(data?.recent ?? [], c.id, week, weeks, data?.orders.get(c.id)?.lines ?? {});
    return [{ title: null, groups: groupProducts(active.filter((p) => show.has(p.id))), writeIn: "fill" }];
  };
  const sectionsForAll = (c: Customer): Section[] => {
    const usual = new Set(customers.usual.get(c.id) ?? []);
    const now = data?.orders.get(c.id)?.lines ?? {};
    for (const k in now) if ((now[k] ?? 0) > 0) usual.add(k);
    for (const id of withCaseItems(usual, catalog.products)) usual.add(id);
    const first = active.filter((p) => usual.has(p.id));
    if (!first.length) return [{ title: null, groups: everything }];
    return [
      { title: "What they usually buy", groups: groupProducts(first), writeIn: WRITE_IN_ROWS },
      { title: "Other products", groups: groupProducts(active.filter((p) => !usual.has(p.id))) },
    ];
  };
  const sheetFor = (c: Customer | null, i = 0) => {
    const day = c ? deliveryDayOf(c, customers.byId) : null;
    const date = withWeek ? deliveryDate(week, day) : null;
    return (
      <Sheet
        key={c?.id ?? `blank-${i}`}
        customer={c}
        name={c ? displayName(c, customers.byId) : ""}
        sections={sectionsFor(c)}
        lastOrder={c ? data?.lastOrder.get(c.id) : undefined}
        delivery={date ? dayAndDate(date) : ""}
        invoice={c ? invoice : ""}
        week={c && withWeek ? `Packing ${weekName(week)}` : ""}
        requests={c ? (data?.requests.get(c.id) ?? []) : []}
        movedOut={c ? (data?.movedOut.get(c.id) ?? []).map((r) => requestText(r, catalog.productById)).join(", ") : ""}
        products={catalog.productById}
        kathy={kathy}
      />
    );
  };
  const chosen = who !== BLANK && who !== EVERYONE ? (customers.byId.get(who) ?? null) : null;

  return (
    <>
      <div className="screen-only mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto">{kathy ? "Kathy's Order Sheets" : "Order sheets"}</h2>
          <Link href="/print" className="btn ghost">
            &larr; Reports
          </Link>
        </div>
        {kathy ? (
          <p className="small muted mt-1">
            Like the order sheets, but each customer&apos;s sheet lists only what they ordered in the last {weeks}{" "}
            {weeks === 1 ? "week" : "weeks"}, or have on this week&apos;s order. The rest of the page is lines to write in anything
            else. Change the number of weeks in Setup &gt; Order sheets.
          </p>
        ) : (
          <p className="small muted mt-1">
            Every product we sell, in the same groups as the order form, with room to write how many. A customer&apos;s sheet
            lists what they usually buy first, with their last order. Print one for each customer, or a blank one.
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="grid gap-1">
            <span className="lbl m-0">Who it&apos;s for</span>
            <select className="field" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value={BLANK}>Blank sheet (write the name in)</option>
              <option value={EVERYONE}>Every customer, one sheet each ({list.length})</option>
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {displayName(c, customers.byId)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setWho(EVERYONE);
              setPrintAll(true);
            }}
          >
            Print all customers ({list.length})
          </button>
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" className="h-6 w-6 accent-forest" checked={withWeek} onChange={(e) => setWithWeek(e.target.checked)} />
            Fill in delivery and invoice batch for {weekName(week)}
          </label>
          <button type="button" className="btn" onClick={() => window.print()}>
            Print
          </button>
          {!kathy && (
            <button
              type="button"
              className="btn ghost"
              onClick={() =>
                void downloadTable(
                  // A blank grid for any week: the INV# to write in.
                  invFileName(null, "Blank Order Grid", todayISO()),
                  { ...orderGridTable(list, customers.byId, null, everything.flatMap((g) => g.products)), title: `${invLabel(null)} · Order grid · Packing Monday ______` },
                  "Orders",
                  "xlsx",
                )
              }
            >
              Blank grid for Excel
            </button>
          )}
        </div>
      </div>
      {/* Kathy's: "INV# 3007 · Kathy's, page 1 of 1" at the foot of each page, so the two printouts can be told apart. */}
      {kathy && <PageFooter label={`${invLabel(invoice || null)} · Kathy's`} />}
      {who === EVERYONE ? list.map((c, i) => sheetFor(c, i)) : sheetFor(chosen)}
    </>
  );
}
