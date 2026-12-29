"use client";

// Freezer (SPEC 5.8, 17): what's in the freezer as boxes, pounds and counts
// (Lucas, 11/30/26), what pending half and whole orders are counting on, and
// what's free. Tap a product to see its boxes, oldest first. A scanned box
// went in as "1" whatever was in it, so the count is only what someone
// counted (count_in_box), never assumed.

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCan, useMe } from "@/components/CurrentUser";
import ViewOnly from "@/components/ViewOnly";
import { getDb, useStaffData } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { CountSheet, SplitSheet } from "@/components/freezer/BoxEdits";
import { halfWholeNeeds } from "@/lib/calc/halfWhole";
import {
  boxCount,
  boxLb,
  countText,
  countWord,
  daysIn,
  freeText,
  freezerRows,
  freezerTotals,
  heldText,
  HOW_WORD,
  type FreezerRow,
  type ViewBox,
} from "@/lib/calc/freezerView";
import { fmt, num } from "@/lib/calc/num";
import { countUnit } from "@/lib/calc/units";
import { currentWeek, niceDate, todayISO } from "@/lib/dates";
import { holdsOf } from "@/components/freezer/useFreezerStock";
import { loadFreezerOrderLines, loadFreezerScreen, loadPackedFor, removeFreezerBox, setFreezerBoxCount, splitFreezerBox, takeFromFreezer, type FreezerScreenData } from "@/lib/db/freezer";
import { addFreezerEntry, loadHalfWhole, removeFreezerEntry, type FreezerRow as LogRow } from "@/lib/db/halfwhole";
import type { CatalogPart, CatalogProduct } from "@/lib/db/types";
import { FreezerExtras, TakeOut } from "./FreezerExtras";
import Grinds from "./Grinds";
import { keepGrind, readGrind } from "@/components/freezer/openGrind";

const RECENT = 5;
type Box = FreezerScreenData["boxes"][number];

export default function FreezerScreen() {
  const { catalog, error: loadError } = useStaffData();
  const toast = useToast();
  const db = getDb();
  const canChange = useCan("freezer").change;
  const canPack = useCan("packing").change;
  const isAdmin = useMe().role === "admin";
  const load = useCallback((d: SupabaseClient) => loadHalfWhole(d), []);
  const { data, error, refresh } = useLive("freezer", load, ["freezer_log", "half_whole_orders"]);
  const loadBoxes = useCallback((d: SupabaseClient) => loadFreezerScreen(d, isAdmin), [isAdmin]);
  const boxes = useLive(`freezer-extras:${isAdmin}`, loadBoxes, ["freezer_boxes", "freezer_takes", "freezer_counts", "freezer_grinds"]);
  // Order lines From freezer (12/11/26) hold stock too.
  const loadOrderLines = useCallback((d: SupabaseClient) => loadFreezerOrderLines(d, currentWeek()), []);
  const fzOrders = useLive("freezer-order-lines", loadOrderLines, ["order_lines", "packing_weights", "freezer_takes"]);
  const { customers } = useStaffData();
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [allRecent, setAllRecent] = useState(false);
  const [counting, setCounting] = useState<Box | null>(null);
  const [taking, setTaking] = useState<Box | null>(null);
  const [splitting, setSplitting] = useState<Box | null>(null);
  const [packedFor, setPackedFor] = useState<Map<string, string>>(new Map());
  const close = useCallback(() => setAdding(false), []);
  // Admin and packing change counts (Lucas, 11/30/26).
  const canCount = canChange || canPack;

  // "Packed for an order: Emerson, INV 3004-EMER" in Recent changes.
  const takes = boxes.data?.takes;
  useEffect(() => {
    const ids = (takes ?? []).filter((t) => t.reason === "packed" && t.packing_weight_id).map((t) => t.packing_weight_id!);
    if (!ids.length) return;
    let live = true;
    void loadPackedFor(db, ids).then((m) => live && setPackedFor(m));
    return () => {
      live = false;
    };
  }, [db, takes]);

  const today = todayISO();
  const view = useMemo(() => {
    if (!catalog || !data || !boxes.data) return null;
    const { onHand, need } = halfWholeNeeds(data.freezer, data.orders, catalog.parts, catalog.products);
    const inNow = boxes.data.boxes.filter((b) => b.qty_left > 0);
    const orderHolds = fzOrders.data ? holdsOf(fzOrders.data, catalog.productById, customers?.byId) : [];
    const rows = freezerRows({ products: catalog.products, boxes: inNow, need, onHand, showAll, orderHolds });
    return { rows, totals: freezerTotals(rows), onHand };
  }, [catalog, data, boxes.data, showAll, fzOrders.data, customers]);

  // The freezer buttons work with no signal (they open pages kept on the phone), so they show even if this can't load.
  const buttons = (
    <>
    <Link className="btn big scanbtn mb-2.5 grid place-items-center" href="/freezer/scan">
      Scan a box
    </Link>
    <div className="fz-actions mb-3">
      {canChange && (
        <Link className="btn" href="/freezer/add">
          Add to freezer
        </Link>
      )}
      {canChange && (
        <Link className="btn" href="/freezer/count">
          Freezer count
        </Link>
      )}
      <Link className="btn ghost" href="/freezer/sheet">
        Print freezer sheet
      </Link>
    </div>
    </>
  );
  if (loadError || error || boxes.error)
    return (
      <>
        <h2>Freezer</h2>
        {buttons}
        <p className="note bad">Couldn&apos;t load the freezer: {loadError || error || boxes.error}</p>
      </>
    );
  if (!catalog || !data || !view || !boxes.data) return <div className="empty">Loading...</div>;

  const products = catalog.products.filter((p) => !p.fresh_only && !p.case_of && (p.active || (view.onHand[p.id] ?? 0) !== 0));
  const recentAll = data.freezer;
  const recent = allRecent ? recentAll : recentAll.slice(0, RECENT);
  const nameOf = (id: string) => catalog.productById.get(id)?.name ?? id;
  const unitOf = (id: string) => catalog.productById.get(id)?.unit ?? "each";
  const takeById = new Map(boxes.data.takes.map((t) => [t.id, t]));
  const refreshAll = () => {
    refresh();
    boxes.refresh();
  };
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  async function run(p: Promise<string | null>, ok: string) {
    const err = await p;
    refreshAll();
    toast(err ? `Couldn't save: ${err}` : ok);
    return err;
  }

  async function remove(e: LogRow) {
    const err = await removeFreezerEntry(db, e.id);
    refresh();
    if (err) return toast("Couldn't remove it. Check the internet connection.");
    toast("Entry removed", async () => {
      await addFreezerEntry(db, { id: e.id, product_id: e.product_id, qty: e.qty, note: e.note, entry_date: e.entry_date });
      refresh();
    });
  }

  /** Recent changes: a box packed out of the freezer says who for. */
  const logNote = (e: LogRow) => {
    const t = e.freezer_take_id ? takeById.get(e.freezer_take_id) : undefined;
    const who = t?.packing_weight_id ? packedFor.get(t.packing_weight_id) : undefined;
    return who ? `${e.note}: ${who}` : e.note;
  };

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto">Freezer</h2>
        {canChange && (
          <button type="button" className="btn ghost" onClick={() => setAdding(true)}>
            Add or take out
          </button>
        )}
      </div>
      {!canChange && <ViewOnly what="the freezer" />}
      {buttons}

      <section className="panel">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="m-0 mr-auto">What&apos;s in the freezer</h3>
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" className="h-5 w-5" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            <span className="small">Show all products</span>
          </label>
        </div>
        {view.rows.length ? (
          <div className="overflow-x-auto">
            <table className="simple fz-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Boxes</th>
                  <th className="num">Total lb</th>
                  <th>Count</th>
                  <th className="fz-held">Held for orders</th>
                  <th>Free</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => {
                  const isOpen = open.has(r.key);
                  const has = r.boxes.length > 0;
                  return (
                    <Fragment key={r.key}>
                      <tr className={has ? "fz-row" : ""} onClick={has ? () => toggle(r.key) : undefined}>
                        <td>
                          {has ? (
                            <button type="button" className="fz-name" aria-expanded={isOpen} onClick={(e) => (e.stopPropagation(), toggle(r.key))}>
                              <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span> {r.name}
                            </button>
                          ) : (
                            r.name
                          )}
                          {r.notInBox !== 0 && (
                            <span className="small muted block">
                              {r.notInBox > 0 ? "+" : ""}
                              {fmt(r.notInBox)} {countWord(r.unit, r.notInBox)} not in a box (Add or take out)
                            </span>
                          )}
                        </td>
                        <td className="num">
                          <b>{r.boxes.length}</b>
                        </td>
                        <td className="num">
                          {r.boxes.length ? fmt(r.totalLb) : ""}
                          {r.noWeight > 0 && <span className="small muted block">+{r.noWeight} not weighed</span>}
                        </td>
                        <td className="small">{countText(r)}</td>
                        <td className="small fz-held">
                          {heldText(r)}
                          {/* Order lines From freezer (12/11/26): whose. */}
                          {r.heldFor?.length ? <span className="block muted">For {r.heldFor.join(", ")}</span> : null}
                        </td>
                        <td className={`small ${r.free != null && r.free < 0 ? "negative" : ""}`}>
                          {/* On a phone, Held is shown here instead of its own column. */}
                          {r.held ? (
                            <span className="fz-held-inline muted">
                              Held {heldText(r)}
                              {r.heldFor?.length ? ` for ${r.heldFor.join(", ")}` : ""}
                            </span>
                          ) : null}
                          {r.boxes.length || r.held || r.notInBox ? freeText(r) : ""}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="fz-open">
                          <td colSpan={6}>
                            <BoxList
                              row={r}
                              boxes={r.boxes as Box[]}
                              nameOf={nameOf}
                              today={today}
                              canChange={canChange}
                              canCount={canCount}
                              isAdmin={isAdmin}
                              hasTakes={(id) => boxes.data!.takes.some((t) => t.box_id === id)}
                              onCount={setCounting}
                              onTake={setTaking}
                              onSplit={setSplitting}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                <tr className="fz-total">
                  <td>
                    <b>Total</b>
                  </td>
                  <td className="num">
                    <b>{view.totals.boxes}</b>
                  </td>
                  <td className="num">
                    <b>{fmt(view.totals.lb)}</b>
                    {view.totals.noWeight > 0 && <span className="small muted block">+{view.totals.noWeight} not weighed</span>}
                  </td>
                  <td colSpan={2} />
                  <td className="fz-held" />
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">Nothing in the freezer. {showAll ? "" : "Tick Show all products to see every product."}</div>
        )}
        <p className="small muted mb-0">
          Tap a product to see its boxes. Count is only what someone counted. Held means pending half and whole orders, and order lines
          marked From freezer, are counting on it; when one is marked filled, what the freezer had comes out, oldest boxes first. An
          order line stops holding it once its freezer box is packed.
        </p>
      </section>

      <Grinds data={boxes.data} nameOf={nameOf} canChange={canChange} refresh={refreshAll} />

      <section className="panel mt-4">
        <h3>Recent changes</h3>
        {recent.length ? (
          <table className="simple">
            <tbody>
              {recent.map((e) => (
                <tr key={e.id}>
                  <td className="small whitespace-nowrap">{niceDate(e.entry_date)}</td>
                  <td>{nameOf(e.product_id)}</td>
                  <td className={`num ${e.qty < 0 ? "negative" : ""}`}>
                    {e.qty > 0 ? "+" : ""}
                    {fmt(e.qty)}
                  </td>
                  <td className="small muted">{logNote(e)}</td>
                  <td>
                    {!canChange ? null : e.freezer_box_id || e.freezer_take_id ? (
                      <span className="small muted" title="Change the box in the table above">
                        Box
                      </span>
                    ) : e.half_whole_order_id ? (
                      <span className="small muted" title="Change the order on Half and whole to put these back">
                        Order
                      </span>
                    ) : (
                      <button type="button" className="copy min-h-[44px]" aria-label={`Remove ${nameOf(e.product_id)} entry`} onClick={() => void remove(e)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty">Nothing logged yet.</div>
        )}
        {recentAll.length > RECENT && (
          <button type="button" className="btn ghost mt-2" onClick={() => setAllRecent((v) => !v)}>
            {allRecent ? "Show the last 5" : `Show all (${recentAll.length})`}
          </button>
        )}
        <p className="small muted mb-0">The + and − are in each product&apos;s amount: a box that wasn&apos;t counted is 1.</p>
      </section>

      <FreezerExtras data={boxes.data} refresh={refreshAll} isAdmin={isAdmin} nameOf={nameOf} unitOf={unitOf} onCount={canCount ? setCounting : undefined} onTake={canChange ? setTaking : undefined} onSplit={isAdmin ? setSplitting : undefined} />

      {adding && (
        <FreezerChange
          products={products}
          parts={catalog.parts}
          onClose={close}
          onSave={async (entry) => {
            const err = await addFreezerEntry(db, entry);
            refresh();
            if (err) return toast("Couldn't save. Check the internet connection.");
            close();
            toast("Freezer updated");
          }}
        />
      )}
      {counting && (
        <CountSheet
          box={counting}
          name={nameOf(counting.product_id)}
          unit={unitOf(counting.product_id)}
          onClose={() => setCounting(null)}
          onSave={async (n) => {
            const err = await run(setFreezerBoxCount(db, counting.id, n), n == null ? "Count cleared" : "Count saved");
            if (!err) setCounting(null);
          }}
        />
      )}
      {splitting && (
        <SplitSheet
          box={splitting}
          name={nameOf(splitting.product_id)}
          unit={unitOf(splitting.product_id)}
          onClose={() => setSplitting(null)}
          onSave={async (pieces, reason) => {
            const err = await run(splitFreezerBox(db, splitting.id, pieces, reason), "Split into boxes");
            if (!err) setSplitting(null);
            return err;
          }}
        />
      )}
      {taking && (
        <TakeOut
          b={taking}
          name={nameOf(taking.product_id)}
          onClose={() => setTaking(null)}
          onRemoveMistake={async () => {
            setTaking(null);
            await run(removeFreezerBox(db, taking.id), "Box removed");
          }}
          onTake={async (qty, reason, note) => {
            setTaking(null);
            await run(takeFromFreezer(db, { box_id: taking.id, qty, reason, note }), "Taken out of the freezer");
          }}
          onGrind={async (into, note) => {
            // The same thing as the grind going on, on this phone: on that record.
            const g = readGrind();
            const same = g && g.into.toLowerCase() === into.toLowerCase() ? g : { id: crypto.randomUUID(), into, note, day: today };
            setTaking(null);
            const err = await run(takeFromFreezer(db, { box_id: taking.id, reason: "combined", note: "", grind: { id: same.id, into, note } }), `Out for ${into}`);
            if (!err) keepGrind(same);
          }}
        />
      )}
    </>
  );
}

/** A product's boxes, oldest first: one card each, big enough to tap with gloves. */
function BoxList({
  row,
  boxes,
  nameOf,
  today,
  canChange,
  canCount,
  isAdmin,
  hasTakes,
  onCount,
  onTake,
  onSplit,
}: {
  row: FreezerRow;
  boxes: Box[];
  nameOf: (id: string) => string;
  today: string;
  canChange: boolean;
  canCount: boolean;
  isAdmin: boolean;
  hasTakes: (id: string) => boolean;
  onCount: (b: Box) => void;
  onTake: (b: Box) => void;
  onSplit: (b: Box) => void;
}) {
  const grouped = row.productIds.length > 1;
  return (
    <ul className="fz-boxes">
      {boxes.map((b: Box & ViewBox) => {
        const lb = boxLb(b, row.unit);
        const c = boxCount(b);
        const days = daysIn(b.added_on, today);
        return (
          <li key={b.id}>
            <div className="fz-boxline">
              <b>{lb != null ? `${fmt(lb)} lb` : "Not weighed"}</b>
              {row.unit !== "lb" && <span>{c != null ? `${fmt(c)} ${countWord(row.unit, c)}` : <span className="muted">Count not recorded</span>}</span>}
              {grouped && <span className="muted">{nameOf(b.product_id)}</span>}
              <span className="muted">{b.serial ? `Serial ${b.serial}` : "No label scanned"}</span>
            </div>
            <div className="small muted">
              {b.lot ? `Lot ${b.lot} · ` : "No lot · "}
              {b.pack_date ? `Packed ${niceDate(b.pack_date)} · ` : ""}In {niceDate(b.added_on)} ({days} {days === 1 ? "day" : "days"}) · {HOW_WORD[b.reason] ?? b.reason}
              {b.qty_left < b.qty ? ` · part taken out` : ""}
            </div>
            {b.note && <div className="small muted">{b.note}</div>}
            {(canCount || canChange) && (
              <div className="mt-1 flex flex-wrap gap-2">
                {canCount && row.unit !== "lb" && (
                  <button type="button" className="btn ghost" onClick={() => onCount(b)}>
                    {c != null ? "Change count" : "How many?"}
                  </button>
                )}
                {canChange && (
                  <button type="button" className="btn ghost" onClick={() => onTake(b)}>
                    Take out
                  </button>
                )}
                {isAdmin && !b.serial && b.qty_left === b.qty && !hasTakes(b.id) && (
                  <button type="button" className="btn ghost" onClick={() => onSplit(b)}>
                    Split into boxes
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function FreezerChange({
  products,
  parts,
  onClose,
  onSave,
}: {
  products: CatalogProduct[];
  parts: CatalogPart[];
  onClose: () => void;
  onSave: (e: { product_id: string; qty: number; note: string }) => Promise<void>;
}) {
  const [dir, setDir] = useState<1 | -1>(1);
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const value = Math.max(0, num(qty));
  const chosen = products.find((p) => p.id === productId);

  return (
    <Sheet title="Freezer change" onClose={onClose}>
      <div className="sizes" role="group" aria-label="Put in or take out">
        <button type="button" aria-pressed={dir === 1} onClick={() => setDir(1)}>
          Put in
        </button>
        <button type="button" aria-pressed={dir === -1} onClick={() => setDir(-1)}>
          Take out
        </button>
      </div>
      <label className="lbl" htmlFor="fz-cut">
        Cut
      </label>
      <select id="fz-cut" className="field" value={productId} onChange={(e) => setProductId(e.target.value)}>
        {products.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <label className="lbl" htmlFor="fz-qty">
        How many{" "}
        {chosen && countUnit(chosen, parts) !== chosen.unit && <span className="font-normal">{countUnit(chosen, parts)}</span>}
      </label>
      <div className="stepper">
        <button type="button" aria-label="One less" onClick={() => setQty(fmt(Math.max(0, value - 1)))}>
          &minus;
        </button>
        <input id="fz-qty" inputMode="decimal" value={qty} onFocus={(e) => e.target.select()} onChange={(e) => setQty(e.target.value.replace(/[^0-9.]/g, ""))} />
        <button type="button" aria-label="One more" onClick={() => setQty(fmt(value + 1))}>
          +
        </button>
      </div>
      <label className="lbl" htmlFor="fz-note">
        Note
      </label>
      <input id="fz-note" className="field" placeholder="Extra from this week, damaged, count correction" value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="small muted mt-2">This changes the amount without a box. For a box, use Add to freezer or Take out on the box.</p>
      {error && <p className="note bad mt-3">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={async () => {
            if (!value) return setError("Enter how many.");
            if (!productId) return setError("Choose a cut.");
            setBusy(true);
            await onSave({ product_id: productId, qty: value * dir, note: note.trim() });
            setBusy(false);
          }}
        >
          Save
        </button>
      </div>
    </Sheet>
  );
}
