"use client";

// The order editor (SPEC 5.2), opened from Calls, Orders, or a customer.
// Saves automatically about half a second after typing stops.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDays, ago, niceDate, weekName } from "@/lib/dates";
import { fmt, num } from "@/lib/calc/num";
import { logContact, setOrder } from "@/lib/db/save";
import { lineUnit, unitWord } from "@/lib/calc/units";
import { aliasFor, findProducts, groupProducts } from "@/lib/calc/products";
import { orderBoxes, orderBoxesText } from "@/lib/calc/boxes";
import type { CatalogProduct, Customer, Order, OrderStatus, OrderUnit, Qty, Units } from "@/lib/db/types";
import type { LastOrder } from "@/lib/calc/lastOrder";
import type { OrderRequest } from "@/lib/db/types";
import { moveLineToNextWeek, requestLine, setLineOnlyIfExtra, setOrderDonation, setOrderFreezer, undoMoveLine } from "@/lib/db/save";
import { useFreezerStock } from "./freezer/useFreezerStock";
import { orderable, stockOf, withCaseItems } from "@/lib/calc/caseItems";
import FreezerPanel from "./freezer/FreezerPanel";
import { fromFreezerText } from "./ReadBack";
import { amountText } from "@/lib/calc/extras";
import { toProductUnit } from "@/lib/calc/units";
import RequestedLines, { requestText } from "./RequestedLines";
import {
  cleanLines,
  cleanQtyInput,
  cleanUnits,
  hasLines,
  qtyText,
  snapshot,
  STATUSES,
  stepIn,
  stepNote,
  STATUS_LABEL,
  statusAfterLines,
} from "@/lib/orders";
import { useCan, useMe } from "./CurrentUser";
import { getDb, useStaffData } from "./data/StaffData";
import ViewOnly from "./ViewOnly";
import ReadBack, { orderSummary } from "./ReadBack";
import Sheet from "./Sheet";
import { useToast } from "./Toast";

const SAVE_DELAY_MS = 500;

export type OrderEditorProps = {
  week: string;
  customer: Customer;
  displayName: string;
  order: Order | undefined;
  lastWeek: Order | undefined;
  /** Their most recent order before this week ("Last order"); undefined if they never ordered. */
  lastOrder?: LastOrder;
  /** Lines requested for this week, not confirmed yet; and lines moved from this week to the next. */
  requests?: OrderRequest[];
  movedOut?: OrderRequest[];
  /** Show a change right away, before the database confirms it. */
  patchOrder: (customerId: string, order: Order | null) => void;
  refresh: () => void;
  onClose: () => void;
};

export default function OrderEditor(props: OrderEditorProps) {
  const { week, customer, order, lastWeek, lastOrder, requests, movedOut, patchOrder, refresh, onClose } = props;
  const { catalog, customers, reloadCustomers, reloadCatalog } = useStaffData();
  // Changing an order needs Change on Orders or Calls; logging a call needs Call notes.
  const ordersCan = useCan("orders");
  const callsCan = useCan("calls");
  const notesCan = useCan("callnotes");
  const canChange = ordersCan.change || callsCan.change;
  const canLog = notesCan.change;
  const seeNotes = notesCan.view;
  const toast = useToast();
  const db = getDb();

  // Unsaved quantities, shown over the saved order until the save lands.
  const [draft, setDraft] = useState<{ lines: Qty; units: Units } | null>(null);
  // Raw text of a quantity box while typing (so "1." stays "1.").
  const [typing, setTyping] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const [logging, setLogging] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Which product's info note is open.
  const [info, setInfo] = useState<string | null>(null);
  // Which line's From freezer panel is open (12/11/26).
  const [fzOpen, setFzOpen] = useState<string | null>(null);
  // What's in the freezer and free: the From freezer link shows only for products with stock.
  const stock = useFreezerStock();
  // The "Add a product" search box, and products added from it this time.
  const [search, setSearch] = useState("");
  const [added, setAdded] = useState<string[]>([]);

  // Fetch the product list fresh when the editor opens, so a product just
  // added in Setup (on this device or another) is there.
  useEffect(() => {
    void reloadCatalog();
  }, [reloadCatalog]);

  const lines = useMemo(() => draft?.lines ?? order?.lines ?? {}, [draft, order]);
  const units = useMemo(() => draft?.units ?? order?.units ?? {}, [draft, order]);
  const status: OrderStatus = order?.status ?? "todo";

  const pending = useRef<{ lines: Qty; units: Units } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Keep the latest order for the save callback without re-creating it.
  const orderRef = useRef(order);
  useEffect(() => {
    orderRef.current = order;
  }, [order]);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const toSave = pending.current;
    if (!toSave) return;
    pending.current = null;
    const cur = orderRef.current;
    const next: Order = {
      id: cur?.id ?? "",
      customer_id: customer.id,
      notes: cur?.notes ?? "",
      status: statusAfterLines(cur?.status ?? "todo", toSave.lines),
      lines: toSave.lines,
      units: toSave.units,
      // Keeps the "Only if extra" lines and the From freezer parts marked while the save lands.
      ...(cur?.extra ? { extra: cur.extra } : {}),
      ...(cur?.freezer ? { freezer: cur.freezer } : {}),
      ...(cur?.donation ? { donation: true, donationNote: cur.donationNote } : {}),
    };
    patchOrder(customer.id, next);
    const err = await setOrder(db, { week, customerId: customer.id, lines: toSave.lines, units: toSave.units });
    setSaveError(err ? "Couldn't save. Check the internet connection." : null);
    // Clear the draft only if nothing newer was typed meanwhile.
    if (!pending.current) setDraft((d) => (d === toSave ? null : d));
    refresh();
  }, [db, week, customer.id, patchOrder, refresh]);

  // Save anything still waiting when the editor closes.
  useEffect(() => () => void flush(), [flush]);

  function queue(next: { lines: Qty; units: Units }) {
    setDraft(next);
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  /** Set a quantity, or change it from the latest count (so quick taps of + all count). */
  function setQty(productId: string, qty: number | ((current: number) => number)) {
    const base = pending.current ?? { lines, units };
    const value = typeof qty === "function" ? qty(base.lines[productId] ?? 0) : qty;
    const nextLines = cleanLines({ ...base.lines, [productId]: Math.max(0, value) });
    queue({ lines: nextLines, units: cleanUnits(base.units, nextLines) });
  }

  /** Plus and minus: change the amount and show it, even if the box still has focus. */
  function stepBy(productId: string, by: number) {
    setTyping((t) => {
      const n = { ...t };
      delete n[productId];
      return n;
    });
    setQty(productId, (n) => n + by);
  }

  /** "Move to next week": off this week's order, requested for the next, with Undo. */
  async function moveToNextWeek(p: CatalogProduct) {
    await flush();
    const before = snapshot(orderRef.current);
    const nextLines = { ...before.lines };
    delete nextLines[p.id];
    patchOrder(customer.id, { ...(orderRef.current as Order), lines: nextLines, units: cleanUnits(before.units, nextLines) });
    const { id, error } = await moveLineToNextWeek(db, week, customer.id, p.id);
    refresh();
    if (error || !id) {
      setSaveError(`Couldn't move it: ${error ?? "try again"}`);
      return;
    }
    toast(`${p.name} moved to next week`, async () => {
      const err = await undoMoveLine(db, id);
      refresh();
      if (err) toast(`Couldn't undo: ${err}`);
    });
  }

  /** "Only if extra" on or off for a saved line (11/8/26): filled only from extras, not counted. */
  async function toggleExtra(p: CatalogProduct) {
    await flush();
    const cur = orderRef.current;
    if (!cur?.id || !(cur.lines[p.id] > 0)) {
      toast("Save the line first, then try again.");
      refresh();
      return;
    }
    const on = !cur.extra?.[p.id];
    const extra = { ...(cur.extra ?? {}) };
    if (on) extra[p.id] = { fill: null, chosen: null, locked: false };
    else delete extra[p.id];
    patchOrder(customer.id, { ...cur, extra });
    const err = await setLineOnlyIfExtra(db, cur.id, p.id, on);
    refresh();
    toast(err ? `Couldn't change it: ${err}` : on ? `${p.name}: only if extra` : `${p.name}: a firm order again`);
  }

  /**
   * From freezer (12/11/26): how much of a saved line comes out of the
   * freezer (in the line's unit); 0 or null puts it back to all fresh.
   */
  async function saveFreezer(p: CatalogProduct, amount: number | null) {
    await flush();
    const cur = orderRef.current;
    if (!cur?.id || !(cur.lines[p.id] > 0)) {
      toast("Save the line first, then try again.");
      refresh();
      return;
    }
    const keep = amount && amount > 0 ? Math.min(amount, cur.lines[p.id]) : null;
    const freezer = { ...(cur.freezer ?? {}) };
    if (keep) freezer[p.id] = keep;
    else delete freezer[p.id];
    patchOrder(customer.id, { ...cur, freezer });
    setFzOpen(null);
    const err = await setOrderFreezer(db, week, customer.id, { [p.id]: keep });
    refresh();
    const unit = lineUnit(p.id, p, cur.units);
    toast(
      err
        ? `Couldn't change it: ${err}`
        : keep
          ? `${p.name}: ${fromFreezerText(cur.lines[p.id], keep, unit)}`
          : `${p.name}: all fresh`,
    );
  }

  /** Pieces or pounds for one line. The quantity stays; Kathy types the new amount. */
  function setUnit(p: CatalogProduct, unit: OrderUnit) {
    const base = pending.current ?? { lines, units };
    const nextUnits = { ...base.units };
    if (unit === p.unit) delete nextUnits[p.id];
    else nextUnits[p.id] = unit;
    queue({ lines: base.lines, units: nextUnits });
  }

  async function save(
    change: { status?: OrderStatus; notes?: string; lines?: Qty; units?: Units },
    message?: string,
    /** "Same as last week" carries last week's From freezer amounts (12/11/26). */
    freezer?: Qty,
  ) {
    await flush();
    const before = snapshot(orderRef.current);
    const beforeFreezer = orderRef.current?.freezer ?? {};
    const next: Order = {
      id: orderRef.current?.id ?? "",
      customer_id: customer.id,
      status: change.status ?? statusAfterLines(before.status, change.lines ?? before.lines),
      notes: change.notes ?? before.notes,
      lines: change.lines ?? before.lines,
      units: change.units ?? (change.lines ? {} : before.units),
      ...(orderRef.current?.extra ? { extra: orderRef.current.extra } : {}),
      ...(freezer ? (Object.keys(freezer).length ? { freezer } : {}) : orderRef.current?.freezer ? { freezer: orderRef.current.freezer } : {}),
      ...(orderRef.current?.donation ? { donation: true, donationNote: orderRef.current.donationNote } : {}),
    };
    patchOrder(customer.id, next);
    const err =
      (await setOrder(db, { week, customerId: customer.id, ...change })) ??
      (freezer ? await setOrderFreezer(db, week, customer.id, freezer, true) : null);
    if (err) {
      setSaveError("Couldn't save. Check the internet connection.");
      refresh();
      return;
    }
    setSaveError(null);
    refresh();
    if (message)
      toast(message, async () => {
        patchOrder(customer.id, { ...next, ...before, freezer: beforeFreezer });
        await setOrder(db, { week, customerId: customer.id, ...before });
        if (freezer) await setOrderFreezer(db, week, customer.id, beforeFreezer, true);
        refresh();
      });
  }

  const products = catalog?.products ?? [];
  const productById = catalog?.productById ?? new Map<string, CatalogProduct>();
  // "What they usually buy" is fixed when the editor opens, so a row doesn't
  // jump to the top of the list while someone is tapping + on it.
  const [usual] = useState(() => {
    const s = new Set(customers?.usual.get(customer.id) ?? []);
    for (const k in order?.lines ?? {}) if ((order?.lines[k] ?? 0) > 0) s.add(k);
    // Someone who buys ground lamb by the pack sees its cases on top too.
    return withCaseItems(s, catalog?.products ?? []);
  });

  const visible = products.filter((p) => orderable(p) || (lines[p.id] ?? 0) > 0);
  const onTop = (p: CatalogProduct) => usual.has(p.id) || added.includes(p.id);
  const first = visible.filter(onTop);
  const rest = visible.filter((p) => !onTop(p));
  const found = findProducts(products.filter(orderable), search);

  /** Picked from "Add a product": put it with their usual cuts and start it at one step. */
  function pick(p: CatalogProduct) {
    setAdded((a) => (a.includes(p.id) ? a : [...a, p.id]));
    if (!(lines[p.id] ?? 0)) setQty(p.id, stepIn(p, lineUnit(p.id, p, units)));
    setSearch("");
    // Bring the new line into view so they can change the amount.
    setTimeout(() => document.getElementById(`qty-${p.id}`)?.focus(), 50);
  }
  const phone = customer.contacts.find((k) => k.phone)?.phone;
  const last = customers?.lastContact.get(customer.id);
  const lastWeekHasLines = hasLines(lastWeek?.lines);

  const extraOf = (id: string) => order?.extra?.[id];
  const freezerOf = (id: string) => num(order?.freezer?.[id] ?? 0);
  // Only products with something in the freezer get the link, so most lines look as before (Lucas, 12/11/26).
  const inFreezer = (id: string) => {
    const r = stock.view?.byProduct.get(stockOf(id, products).id);
    return !!r && (r.boxes.length > 0 || r.notInBox > 0);
  };
  const row = (p: CatalogProduct) => {
    const shown = typing[p.id] ?? (lines[p.id] ? fmt(lines[p.id]) : "");
    const unit = lineUnit(p.id, p, units);
    const step = stepIn(p, unit);
    return (
      <div key={p.id}>
        <div className="step">
          <div className="min-w-0">
            {p.name}{" "}
            {extraOf(p.id) && <span className="tag extra">only if extra</span>}{" "}
            {freezerOf(p.id) > 0 && (lines[p.id] ?? 0) > 0 && (
              <button
                type="button"
                className="tag freezer"
                disabled={!canChange}
                aria-expanded={fzOpen === p.id}
                onClick={() => setFzOpen((v) => (v === p.id ? null : p.id))}
              >
                {fromFreezerText(lines[p.id], freezerOf(p.id), unit)}
              </button>
            )}{" "}
            {p.alt_unit ? (
              <span className="unitswitch" role="group" aria-label={`${p.name}: pieces or pounds`}>
                {[p.unit, p.alt_unit].map((u) => (
                  <button
                    key={u}
                    type="button"
                    aria-pressed={unit === u}
                    onClick={() => setUnit(p, u as OrderUnit)}
                  >
                    {unitWord(u)}
                  </button>
                ))}
              </span>
            ) : (
              <span className="small muted">{unitWord(unit)}</span>
            )}
            {step !== 1 && <span className="small muted"> by {fmt(step)}</span>}
            {(lastOrder?.lines[p.id] ?? 0) > 0 && (
              <span className="lastq">Last: {qtyText(lastOrder!.lines[p.id], lineUnit(p.id, p, lastOrder!.units))}</span>
            )}
            {p.note && (
              <button
                type="button"
                className="infobtn"
                aria-expanded={info === p.id}
                aria-label={`About ${p.name}`}
                onClick={() => setInfo((v) => (v === p.id ? null : p.id))}
              >
                i
              </button>
            )}
          </div>
          <div className="stepper">
            <button type="button" onClick={() => stepBy(p.id, -step)} aria-label={`${fmt(step)} less ${p.name}`}>
              &minus;
            </button>
            <input
              id={`qty-${p.id}`}
              inputMode="decimal"
              value={shown}
              aria-label={p.name}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                const raw = cleanQtyInput(e.target.value);
                setTyping((t) => ({ ...t, [p.id]: raw }));
                setQty(p.id, num(raw));
              }}
              onBlur={() =>
                setTyping((t) => {
                  const n = { ...t };
                  delete n[p.id];
                  return n;
                })
              }
            />
            <button type="button" onClick={() => stepBy(p.id, step)} aria-label={`${fmt(step)} more ${p.name}`}>
              +
            </button>
          </div>
        </div>
        {info === p.id && <p className="note small mt-1 mb-2">{p.note}</p>}
        {extraOf(p.id) && (lines[p.id] ?? 0) > 0 && (
          <p className="small mt-0 mb-1">
            {(() => {
              const x = extraOf(p.id)!;
              const asked = toProductUnit(lines[p.id], units[p.id], p);
              if (x.fill == null) return "Filled from extras after the firm orders.";
              return x.fill >= asked ? `Gets ${amountText(x.fill, p)} from extras.` : `Wants ${amountText(asked, p)}, ${x.fill} available.`;
            })()}
          </p>
        )}
        {canChange && (lines[p.id] ?? 0) > 0 && (
          <div className="flex flex-wrap items-center gap-x-4">
            <button type="button" className="copy movenext" onClick={() => void moveToNextWeek(p)}>
              Move to next week
            </button>
            {/* Le Trim is always a firm order (11/8/26). */}
            {(!(p.fill_note ?? "").trim() || extraOf(p.id)) && (
            <button
              type="button"
              className="copy movenext"
              aria-pressed={!!extraOf(p.id)}
              onClick={() => void toggleExtra(p)}
            >
              {extraOf(p.id) ? "☑" : "☐"} Only if extra
            </button>
            )}
            {!freezerOf(p.id) && inFreezer(p.id) && (
              <button type="button" className="copy movenext" aria-expanded={fzOpen === p.id} onClick={() => setFzOpen((v) => (v === p.id ? null : p.id))}>
                From freezer
              </button>
            )}
          </div>
        )}
        {canChange && fzOpen === p.id && (lines[p.id] ?? 0) > 0 && (
          <FreezerPanel
            product={p}
            qty={lines[p.id]}
            unit={unit}
            current={freezerOf(p.id)}
            row={stock.view?.byProduct.get(stockOf(p.id, products).id)}
            stockPer={stockOf(p.id, products).per}
            ownHold={(stock.view?.holds ?? []).filter((h) => h.orderId === order?.id && h.productId === stockOf(p.id, products).id).reduce((s, h) => s + h.qty, 0)}
            onlyIfExtra={!!extraOf(p.id)}
            onSave={(n) => void saveFreezer(p, n)}
            onClose={() => setFzOpen(null)}
          />
        )}
        {/* Ground lamb by the pack is no longer offered (12/22/26); an order that has it stays as it was. */}
        {p.hide_from_orders && (lines[p.id] ?? 0) > 0 && products.some((x) => x.case_of === p.id && x.active) && (
          <p className="small muted mt-0 mb-1">New orders use cases: {products.filter((x) => x.case_of === p.id && x.active).map((x) => `${fmt(num(x.lb_per_unit ?? 0))} lb case`).join(" or ")}.</p>
        )}
        {/* Not in the product's steps (Le Trim, 10 lb): a gentle note once typing stops, never a change to what was typed. */}
        {typing[p.id] === undefined && stepNote(p.name, lines[p.id] ?? 0, step, unit) && (
          <p className="small muted mt-0 mb-1">{stepNote(p.name, lines[p.id] ?? 0, step, unit)}</p>
        )}
      </div>
    );
  };

  const grouped = (list: CatalogProduct[]) =>
    groupProducts(list).flatMap((g) => [
      <h4 className="grouphead" key={`g-${g.group}`}>
        {g.group}
      </h4>,
      ...g.products.map(row),
    ]);

  const close = async () => {
    await flush();
    onClose();
  };

  // The phone or browser Back button closes the order and stays on this
  // screen: opening it adds a step to the history ("#order"), and Back takes
  // that step away. Closing it any other way takes the step away too.
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    let backed = false;
    if (window.location.hash !== "#order") window.history.pushState(null, "", `${window.location.pathname}${window.location.search}#order`);
    const onPop = () => {
      backed = true;
      void closeRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      alive.current = false;
      window.removeEventListener("popstate", onPop);
      // Wait a moment: in development React mounts twice, and the editor
      // may be opening again rather than closing.
      setTimeout(() => {
        if (!alive.current && !backed && window.location.hash === "#order") window.history.back();
      }, 0);
    };
  }, []);

  const box = catalog ? orderBoxes(lines, units, catalog.productById, catalog.boxes) : { boxes: 0, problems: [] };

  return (
    <Sheet title={props.displayName} onClose={() => void close()}>
      <p className="small muted -mt-2 mb-1">
        Packing {weekName(week)}
        {phone && (
          <>
            {" · "}
            <a href={`tel:${phone}`} className="text-forest">
              {phone}
            </a>
          </>
        )}
      </p>
      {customer.notes && <div className="pin small">{customer.notes}</div>}
      {order?.donation && (
        <p className="note mt-1 mb-1" role="status">
          <b>Donation to {props.displayName}</b>
          {order.donationNote ? ` · ${order.donationNote}` : ""}. No charge: not a sale and not income. Packs and ships like any order.
        </p>
      )}
      {!canChange && <ViewOnly what="this order" />}
      {last && seeNotes && (
        <div className="lastc">
          Last contact {ago(last.created_at)}: {last.summary}
        </div>
      )}

      <div className="my-1 flex flex-wrap items-center gap-3">
        {canLog && (
          <button type="button" className="btn ghost" onClick={() => setLogging((v) => !v)}>
            Log this call
          </button>
        )}
        <Link href={`/customers/${customer.id}`} className="copy text-[.9rem]" onClick={() => void flush()}>
          Customer page
        </Link>
      </div>
      {logging && (
        <LogCall
          customerId={customer.id}
          onSaved={async () => {
            setLogging(false);
            toast("Saved to history");
            await reloadCustomers();
          }}
        />
      )}

      <fieldset disabled={!canChange} className="m-0 min-w-0 border-0 p-0">
      <RequestedLines requests={requests} products={productById} canChange={canChange} onChanged={refresh} />

      {lastOrder && (
        <p className="lastorder">
          <b>Last order ({weekName(lastOrder.week)}):</b> {orderSummary(lastOrder.lines, products, lastOrder.units)}
        </p>
      )}

      <div className="seg my-2" role="group" aria-label="Status">
        {STATUSES.map((s) => (
          <button key={s} type="button" aria-pressed={s === status} onClick={() => void save({ status: s })}>
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>

      {lastWeekHasLines && (
        <div>
          <button
            type="button"
            className="btn ghost mb-2"
            onClick={() =>
              void save(
                { status: "ordered", lines: { ...lastWeek!.lines }, units: { ...lastWeek!.units } },
                "Copied last week's order",
                { ...(lastWeek!.freezer ?? {}) },
              )
            }
          >
            Same as last week
          </button>
        </div>
      )}

      {usual.size > 0 && <p className="small muted mt-2 mb-0">What they usually buy</p>}
      {grouped(first)}
      {rest.length > 0 &&
        (showAll || usual.size === 0 ? (
          <>
            {usual.size > 0 && <p className="small muted mt-3 mb-0">Other products</p>}
            {grouped(rest)}
          </>
        ) : (
          <button type="button" className="more-cuts" onClick={() => setShowAll(true)}>
            Show {rest.length} other products
          </button>
        ))}

      <div className="addprod mt-4">
        <label className="lbl" htmlFor="add-product">
          Add a product
        </label>
        <input
          id="add-product"
          type="search"
          className="field"
          autoComplete="off"
          placeholder="Type part of the name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search.trim() && (
          <ul className="picklist" aria-label="Matching products">
            {found.length === 0 && <li className="small muted p-2">No product by that name. Add it in Setup first.</li>}
            {found.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => pick(p)}>
                  <span>
                    {p.name}
                    {p.short_name ? <span className="small muted"> ({p.short_name})</span> : null}
                    {aliasFor(p, search) ? <span className="small muted"> (you may know it as {aliasFor(p, search)})</span> : null}
                  </span>
                  <span className="small muted">{(lines[p.id] ?? 0) > 0 ? "on this order" : unitWord(p.unit)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canChange && <RequestLater week={week} customerId={customer.id} products={products} onDone={refresh} />}

      <p className="small muted mt-4 mb-0">Read back to the customer</p>
      <ReadBack lines={lines} units={units} products={products} extra={order?.extra} freezer={order?.freezer} />
      {(movedOut?.length ?? 0) > 0 && (
        <p className="small muted mt-1 mb-0">Moved to next week: {movedOut!.map((r) => requestText(r, productById)).join(", ")}.</p>
      )}
      {(box.boxes > 0 || box.problems.length > 0) && (
        <p className="small muted mt-1 mb-0">
          {box.boxes > 0 && <>About {orderBoxesText(box)}. </>}
          {box.problems.length > 0 && (
            <>Can&apos;t box yet: {box.problems.map((x) => `${x.name} (${x.problem.toLowerCase()})`).join("; ")}.</>
          )}
        </p>
      )}

      <label className="lbl" htmlFor="order-notes">
        Notes
      </label>
      <input
        id="order-notes"
        className="field"
        defaultValue={order?.notes ?? ""}
        placeholder="Call back time, delivery changes"
        onBlur={(e) => {
          if (e.target.value !== (order?.notes ?? "")) void save({ notes: e.target.value });
        }}
      />

      </fieldset>

      <Donation week={week} customerId={customer.id} name={props.displayName} order={order} onSaved={refresh} />

      {saveError && (
        <p className="note bad mt-3" role="alert">
          {saveError}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        <button type="button" className="btn" onClick={() => void close()}>
          Done
        </button>
      </div>
    </Sheet>
  );
}

/**
 * Donation (Lucas, 12/14/26): admins mark the order as a donation, with an
 * optional note. Its customer is who it was donated to. Every change is in
 * the change log. Refused while the week's invoice is finalized.
 */
function Donation({ week, customerId, name, order, onSaved }: { week: string; customerId: string; name: string; order: Order | null | undefined; onSaved: () => void }) {
  const isAdmin = useMe().role === "admin";
  const db = getDb();
  const toast = useToast();
  const on = !!order?.donation;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(order?.donationNote ?? "");
  const [busy, setBusy] = useState(false);
  if (!isAdmin) return null;
  const save = async (donation: boolean) => {
    setBusy(true);
    const err = await setOrderDonation(db, week, customerId, donation, donation ? note : "");
    setBusy(false);
    if (err) return toast(err);
    toast(donation ? (on ? "Saved" : "Marked a donation") : "Marked a sale again");
    setOpen(false);
    onSaved();
  };
  return (
    <section className="mt-4 pt-3" style={{ borderTop: "1px solid var(--wool)" }} aria-label="Donation">
      {!open ? (
        <button type="button" className="copy p-0 text-left" onClick={() => (setNote(order?.donationNote ?? ""), setOpen(true))}>
          {on ? "Change the donation (admins)" : "Mark as a donation (admins)"}
        </button>
      ) : (
        <div className="grid gap-2">
          <p className="small m-0">
            A donation goes out like any order: packed, scanned, out of inventory and the freezer. Its receipt shows every line at the
            normal price, then &ldquo;Donated, no charge&rdquo;. It isn&apos;t income and nothing is owed. Donated to: <b>{name}</b>.
          </p>
          <label className="grid gap-1">
            <span className="lbl m-0">Note (optional)</span>
            <input className="field" value={note} placeholder="OSGA convention 2026" onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={busy} onClick={() => void save(true)}>
              {on ? "Save" : "Mark as a donation"}
            </button>
            {on && (
              <button type="button" className="btn ghost" disabled={busy} onClick={() => void save(false)}>
                Make it a sale again
              </button>
            )}
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function LogCall({ customerId, onSaved }: { customerId: string; onSaved: () => void }) {
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="panel my-2 p-3!">
      <label className="lbl mt-0!" htmlFor="log-summary">
        What was said
      </label>
      <textarea
        id="log-summary"
        className="field"
        rows={2}
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        autoFocus
      />
      {error && <p className="note bad mt-2">{error}</p>}
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={async () => {
            if (!summary.trim()) {
              setError("Write what was said.");
              return;
            }
            setBusy(true);
            const err = await logContact(getDb(), {
              customerId,
              kind: "call",
              summary: summary.trim(),
              followUpDate: null,
              followUpNote: "",
            });
            setBusy(false);
            if (err) setError("Couldn't save. Check the internet connection.");
            else onSaved();
          }}
        >
          Save to history
        </button>
      </div>
    </div>
  );
}

/** Request a line for a later week (change request 10/22/26): product, amount, and which week. */
function RequestLater({
  week,
  customerId,
  products,
  onDone,
}: {
  week: string;
  customerId: string;
  products: CatalogProduct[];
  onDone: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("");
  const [forWeek, setForWeek] = useState(() => addDays(week, 7));
  const [busy, setBusy] = useState(false);
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(week, 7 * (i + 1)));
  const active = products.filter(orderable);
  const p = active.find((x) => x.id === productId);

  if (!open)
    return (
      <button type="button" className="copy mt-3 block text-[.95rem]" onClick={() => setOpen(true)}>
        Request for a later week
      </button>
    );
  return (
    <div className="panel mt-3 p-3!">
      <b>Request for a later week</b>
      <p className="small muted mt-0 mb-1">It shows at the top of their order that week, to confirm on the call.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-[170px] flex-1 gap-1">
          <span className="lbl m-0">Product</span>
          <select className="field" value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">Pick a product</option>
            {active.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="lbl m-0">How many{p ? ` (${unitWord(p.unit)})` : ""}</span>
          <input className="field num w-24!" inputMode="decimal" value={qty} onChange={(e) => setQty(cleanQtyInput(e.target.value))} />
        </label>
        <label className="grid gap-1">
          <span className="lbl m-0">For</span>
          <select className="field" value={forWeek} onChange={(e) => setForWeek(e.target.value)}>
            {weeks.map((w) => (
              <option key={w} value={w}>
                Week of {niceDate(w)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="btn"
          disabled={busy || !productId || !(num(qty) > 0)}
          onClick={async () => {
            setBusy(true);
            const err = await requestLine(getDb(), { week: forWeek, customerId, productId, qty: num(qty) });
            setBusy(false);
            onDone();
            if (err) return toast(`Couldn't save: ${err}`);
            toast(`Requested for the week of ${niceDate(forWeek)}`);
            setOpen(false);
            setProductId("");
            setQty("");
          }}
        >
          Request
        </button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
