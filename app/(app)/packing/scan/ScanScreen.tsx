"use client";

// Scanning boxes (SPEC 11.5), with or without signal (11.7).
//
// Scan-to-pallet routing (change request 10/26/26): boxes come off Mohawk's
// roller grouped by size, not by customer. Chris scans a box; the app
// suggests who it's for (soonest ship date, then furthest behind) and which
// pallet it goes on, shown very large ("→ P3"). One tap confirms. Runner-ups,
// "Pick customer anyway" and "Unassigned" are below; anything but the
// suggestion is logged. Nothing is assigned without a tap. "Lock to this
// customer" is the old customer-first flow: scans go straight to that
// customer and its shipment's open pallet.
//
// Questions come up only when needed: a product the app doesn't know (rescan
// first; then an admin says which product), a product not on the locked
// customer's order, and a lot not seen before (typed from the label).

import Link from "next/link";
import { handOver, takeOver } from "@/lib/scan/handoff";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCan, useMe } from "@/components/CurrentUser";
import { getDb } from "@/components/data/db";
import OfflineStatus from "@/components/offline/OfflineStatus";
import { useOutbox } from "@/components/offline/OutboxProvider";
import {
  usePackingBundle,
  type PackingBundle,
} from "@/components/offline/usePackingBundle";
import CameraScanner from "@/components/scan/CameraScanner";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { useWeek, WeekBar } from "@/components/Week";
import { fmt, num } from "@/lib/calc/num";
import { unitWord } from "@/lib/calc/units";
import { byPullOrder, lineKey, shortDate, type PullBox } from "@/lib/calc/freezerPull";
import {
  freezerPulls,
  sheetLabels,
  type PackOrder,
  type PackProduct,
  type PackWeight,
} from "@/lib/db/packing";
import type { SheetLabel } from "@/lib/calc/packSheet";
import {
  byStoreNumber,
  offeredText,
  overOrder,
  candidates,
  needWords,
  nextTag,
  palletFor,
  shipmentPallets,
  type RouteOrder,
  type RoutePallet,
} from "@/lib/calc/routing";
import { shipToFor } from "@/lib/calc/routes";
import { isLocal } from "@/lib/offline/outbox";
import { hasShipped, type ReturnableBox } from "@/lib/calc/boxReturn";
import ReturnBox, { sendReturn } from "@/components/freezer/ReturnBox";
import { boxLabelProduct, boxName, onOrderAs, productsOnOrder } from "@/lib/calc/packTogether";
import { notAssignedBoxes } from "@/lib/calc/notAssigned";
import { planBoxes, type BoxSetup } from "@/lib/calc/boxes";
import {
  boxFor,
  earlierFound,
  filledText,
  findBox,
  MoveSheet,
  NotAssignedBanner,
  NotSavedBanner,
  orderedText,
  routeOrder,
  routePallets,
  sendBoxMove,
  sendToFreezer,
  type FoundBox,
  type MoveTarget,
} from "../MoveBox";
import { findShippedBox, setBoxLot, type BoxUpload } from "@/lib/db/scanning";
import { freezerBoxFor, maybeFreezerBoxes, needsFreezerAsk, type ScanFreezerBox } from "@/lib/calc/freezerOut";
import { niceDate, todayISO } from "@/lib/dates";
import { badScan, goodScan, unlockSound } from "@/lib/scan/feedback";
import { currentDayLot, dayLotLog, nextDayLot, otherLotToday, type DayLotRow } from "@/lib/scan/dayLot";
import { formatWhen } from "@/lib/format";
import {
  decideScan,
  LOT_PATTERN,
  lotFor,
  lotKey,
  type LotFrom,
  type ScanContext,
  type ScanStep,
} from "@/lib/scan/flow";
import type { Gs1Box } from "@/lib/scan/gs1";
import { lookInTime, needsLookup, notCheckedNote } from "@/lib/scan/lookup";
import { qtyText } from "@/lib/orders";
import { weekName } from "@/lib/dates";
import { useLabelNumbers } from "../useLabelNumbers";

type Shown = {
  ok: boolean;
  title: string;
  big?: string;
  detail?: string;
  warnings?: string[];
};
/** `asked`: the server was asked about this label already; `note`: it couldn't answer, and the box is older than the phone's copy. */
type Answers = { addOffOrder?: boolean; productId?: string; lot?: string; asked?: boolean; note?: string | null };
type Question = {
  step: Exclude<
    ScanStep,
    { kind: "misread" } | { kind: "duplicate" } | { kind: "used-before" } | { kind: "ready" }
  >;
  raw: string;
  answers: Answers;
};
type Route = NonNullable<BoxUpload["route"]>;

/** A box read and ready to save, before the customer and pallet are chosen. */
type Base = {
  productId: string;
  upload: Omit<
    BoxUpload,
    | "order_id"
    | "week_id"
    | "pallet_id"
    | "route"
    | "suggested_order_id"
    | "offered"
    | "slot"
    | "label_no"
    | "box_type_id"
    | "planned_boxes"
    | "off_order"
  >;
  photo?: { path: string; blob: Blob };
  warnings: string[];
  /** Where its lot came from (12/21/26). Missing: typed with the box (Label won't scan). */
  lotFrom?: LotFrom;
  /** The last box of this product packed today had this lot, not the day's: offered with one tap. */
  otherLot?: string | null;
  /** "GTIN:serial", to stop a second scan of the same box before it uploads. */
  serialKey: string | null;
  /**
   * A box from the freezer (Lucas, 11/30/26): saved to a store, it comes out of
   * the freezer. `label`: a box typed in with no label that Chris said is this
   * one; it gets this label first.
   */
  freezer?: { box: ScanFreezerBox; label: boolean };
};

/**
 * The card after a scan: who it's for ("" = not chosen yet, null =
 * Unassigned), how they were chosen, a tag for a new pallet, and the pallet if
 * Chris chose another one ("new" for a new pallet; null for the app's choice).
 * When more than one store needs the product, nobody is chosen: Chris taps
 * the store on the box's label (fix of 10/26/26; three boxes had gone to the
 * app's guess with one tap).
 */
type Pending = {
  base: Base;
  list: RouteOrder[];
  pick: string | null;
  route: Route;
  tag: string;
  palletPick: string | null;
  /** A freezer box going to an order without the product: Chris said yes. */
  freezerYes?: boolean;
  /** Oldest first (12/13/26): the labels named an older freezer box, and Chris said use this one anyway. */
  fifoYes?: boolean;
};

export default function ScanScreen() {
  const { week } = useWeek();
  const me = useMe();
  const isAdmin = me.role === "admin";
  const canPack = useCan("packing").change;
  const toast = useToast();
  const db = getDb();
  const { enqueue, online } = useOutbox();
  // The same copy Packing keeps on the phone (SPEC 11.7).
  const bundle = usePackingBundle(week);
  const { data, error, refresh } = bundle;
  // Boxes get label numbers while there is signal, so each scan can say which label goes on it.
  useLabelNumbers(week, data, refresh, canPack);

  // Lock to this customer: the old customer-first flow.
  const [lockId, setLockId] = useState("");
  // How boxes are scanned, chosen once and kept until "Done scanning" (Lucas, 11/12/26): the Bluetooth
  // scanner (the camera stays off, so it can't read a label by accident) or the phone's camera.
  const [mode, setModeState] = useState<ScanMode>(() => readMode());
  const setMode = (m: ScanMode) => {
    setModeState(m);
    try {
      if (m) sessionStorage.setItem(MODE_KEY, m);
      else sessionStorage.removeItem(MODE_KEY);
    } catch {
      // Private window or storage off: the choice lasts until the page is closed.
    }
  };
  const scanning = mode !== "";
  const scanInput = useRef<HTMLInputElement>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  // A freezer box (11/30/26): "Is this the 39.85 lb Racks box from the freezer?" and "Add it to X's order?"
  const [maybe, setMaybe] = useState<{ base: Base; boxes: ScanFreezerBox[] } | null>(null);
  const [freezerAsk, setFreezerAsk] = useState<{ p: Pending; customer: string } | null>(null);
  // Oldest first (12/13/26): "An older box is in the freezer: ... Use this one anyway?"
  const [fifoAsk, setFifoAsk] = useState<{ p: Pending; box: PullBox } | null>(null);
  // A box scanned again: shown as recorded, with That's right / Wrong store / Wrong pallet / Remove scan.
  const [dup, setDup] = useState<FoundBox | null>(null);
  /** The box on the duplicate card is being returned to inventory (12/22/26). */
  const [returning, setReturning] = useState(false);
  // Move a box: to another store and its pallet, or another pallet (opened with that choice first).
  const [moving, setMoving] = useState<{
    box: FoundBox;
    focus: "store" | "pallet";
  } | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [lastProduct, setLastProduct] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const busy = useRef(false);
  /** Asking the server about a label the phone doesn't know (12/29/26). */
  const [checking, setChecking] = useState(false);
  // Boxes saved this session, before the list reloads: no double scans in between.
  const savedHere = useRef(new Map<string, string>());
  // Boxes filled this session (order|product|slot), before the list reloads: the next scan takes the next box.
  const filledHere = useRef(new Set<string>());
  // The day's lot set on this phone, before the list catches up, and the last lot saved for each barcode + pack date (12/21/26).
  const dayLotsHere = useRef<DayLotRow[]>([]);
  const lastLot = useRef(new Map<string, string>());

  const labels = useMemo(
    () => (data ? sheetLabels(data.packing, data.boxes) : []),
    [data],
  );
  // Which freezer box the labels name for each From freezer line (12/13/26).
  const pulls = useMemo(() => (data ? freezerPulls(data.packing) : null), [data]);
  // Keep the scan area in view: when scanning starts, when a box is read, and after it's saved.
  const areaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!scanning && !pending && !shown) return;
    const t = setTimeout(
      () =>
        areaRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      50,
    );
    return () => clearTimeout(t);
  }, [scanning, pending, shown]);
  // Bluetooth scanner: the box it types into keeps the focus whenever nothing else is open, so the next label goes in.
  const scannerReady = mode === "bluetooth" && !pending && !dup && !moving && !question && !manual && !maybe && !freezerAsk && !fifoAsk;
  useEffect(() => {
    if (!scannerReady) return;
    const t = setTimeout(() => scanInput.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [scannerReady, shown]);
  const locked = data?.packing.orders.find((o) => o.id === lockId);
  const products = data?.packing.products;

  /** Set or change the day's lot, for every phone. False: it couldn't be saved here. */
  async function saveDayLot(lot: string): Promise<boolean> {
    if (!data) return false;
    const { by: _by, ...row } = nextDayLot([...data.dayLots, ...dayLotsHere.current], todayISO(), lot, crypto.randomUUID());
    void _by;
    if (row.old_lot === lot) return true;
    try {
      await enqueue({ type: "day-lot", ...row });
    } catch {
      toast("Couldn't save the lot on this phone. Try again.");
      return false;
    }
    dayLotsHere.current.push({ ...row, by: null });
    return true;
  }

  // Built when a label is read (not during render): it includes boxes saved
  // moments ago that the list hasn't reloaded yet.
  const makeCtx = (): ScanContext | null => {
    if (!data) return null;
    const known = new Map<string, string>(savedHere.current);
    for (const o of data.packing.orders)
      for (const w of o.weights)
        // A box that came back isn't with that store any more: it's a freezer box now (12/22/26).
        if (w.gtin && w.serial && !data.returned.has(w.id))
          known.set(`${w.gtin}:${w.serial}`, o.customerName);
    for (const w of data.packing.unassigned)
      if (w.gtin && w.serial)
        known.set(`${w.gtin}:${w.serial}`, "unassigned boxes");
    return {
      gtinMap: new Map(data.gtins.map((g) => [g.gtin, g.product_id])),
      lots: new Map(data.lots.map((l) => [lotKey(l.gtin, l.pack_date), l.lot])),
      today: todayISO(),
      dayLot: currentDayLot([...data.dayLots, ...dayLotsHere.current], todayISO())?.lot ?? null,
      freezerLots: new Map(data.freezerBoxes.filter((b) => b.gtin && b.serial).map((b) => [`${b.gtin}:${b.serial}`, b.lot])),
      known,
      usedBefore: new Map(
        data.earlierBoxes.map((b) => [
          `${b.gtin}:${b.serial}`,
          `${b.customer ?? "unassigned boxes"}, packing ${weekName(b.week)}`,
        ]),
      ),
      // Includes a Front Shanks box for a store that ordered Mixed Shanks (11/18/26).
      onOrder: locked ? productsOnOrder(locked.lines, data.packing.products) : null,
      products: data.packing.products,
    };
  };

  const show = (s: Shown) => {
    setShown(s);
    if (s.ok) goodScan();
    else badScan();
  };

  /** Save the box: for a customer on a pallet (starting one if needed), or unassigned. */
  async function confirm(p: Pending) {
    if (!data) return;
    const { base } = p;
    const name = products ? boxName(base.productId, products) : "Box";
    // A freezer box with no store stays in the freezer: nothing is saved (11/30/26).
    if (p.pick == null && base.freezer) {
      setPending(null);
      return show({ ok: true, title: `${name} · ${fmt(base.upload.weight)} lb`, big: "In the freezer", detail: "Left in the freezer. Nothing was saved." });
    }
    if (p.pick == null) {
      // Chris tapped this by accident on 11/16/26.
      if (!window.confirm("Unassign this box? It will move to Not assigned at the top of Packing.")) return;
      try {
        if (base.photo)
          await enqueue({
            type: "box",
            box: {
              ...base.upload,
              order_id: null,
              week_id: week,
              route: "unassigned",
            },
            photo: base.photo,
          });
        else
          await enqueue({
            type: "box",
            box: {
              ...base.upload,
              order_id: null,
              week_id: week,
              route: "unassigned",
            },
          });
      } catch {
        return show({
          ok: false,
          title: "Couldn't save on this phone",
          detail: "Scan the box again.",
        });
      }
      if (base.serialKey)
        savedHere.current.set(base.serialKey, "unassigned boxes");
      setPending(null);
      return show({
        ok: true,
        title: `${name} · ${fmt(base.upload.weight)} lb`,
        big: "Unassigned",
        detail: "Kathy will choose who it goes to.",
      });
    }
    if (p.pick === "") return toast("Tap the store on the box's label first.");
    const order = data.packing.orders.find((o) => o.id === p.pick);
    if (!order) return;
    const ro = routeOrder(order, base.productId, data, labels, base.upload.weight);
    let pallet = chosenPallet(p, ro, routePallets(data));
    let tag = pallet?.tag ?? p.tag.trim();
    if (!tag) return toast("Write a tag on the pallet, then type it here.");
    // A freezer box for an order without that product: ask first (Lucas, 11/30/26).
    if (!p.freezerYes && needsFreezerAsk(!!base.freezer, !!onOrderAs(base.productId, order.lines, data.packing.products, base.upload.weight))) {
      setPending(null);
      badScan();
      return setFreezerAsk({ p, customer: order.labelCustomer });
    }
    // Oldest first (12/13/26): the labels named another freezer box for this line. An older one: ask first.
    // Either way the box they named goes back to free stock, so the labels' boxes and the freezer agree.
    let skipBox: string | null = null;
    if (base.freezer && pulls) {
      const lp = pulls.get(lineKey(order.id, onOrderAs(base.productId, order.lines, data.packing.products, base.upload.weight) ?? base.productId));
      const scannedId = base.freezer.box.id;
      if (lp && !lp.pulls.some((x) => x.box.id === scannedId)) {
        const named = lp.pulls.map((x) => x.box).filter((b) => b.qty_left > 0).sort(byPullOrder)[0];
        if (named) {
          const scanned = data.packing.freezerStock?.boxes.find((b) => b.id === scannedId);
          if (!p.fifoYes && (!scanned || byPullOrder(named, scanned) < 0)) {
            setPending(null);
            badScan();
            return setFifoAsk({ p, box: named });
          }
          skipBox = named.id;
        }
      }
    }
    try {
      // A box typed into the freezer with no label: it gets this label first, so packing takes it out of the freezer.
      if (base.freezer?.label && base.upload.gtin && base.upload.serial)
        await enqueue({
          type: "freezer-label",
          box_id: base.freezer.box.id,
          gtin: base.upload.gtin,
          serial: base.upload.serial,
          serial_date: base.upload.serial_date ?? null,
          case_no: base.upload.case_no ?? null,
          pack_date: base.upload.pack_date ?? null,
          lot: base.upload.lot ?? null,
          raw_scan: base.upload.raw_scan ?? null,
        });
      if (!pallet) {
        const id = crypto.randomUUID();
        await enqueue({
          type: "pallet-start",
          id,
          week_id: week,
          tag,
          ...shipToFor(order.shipKey),
          at: new Date().toISOString(),
        });
        pallet = {
          id,
          tag,
          status: "open",
          shipKeys: [order.shipKey],
          createdAt: new Date().toISOString(),
          plan: [],
          boxes: [],
        };
        tag = pallet.tag;
      } else if (pallet.status === "planned") {
        // Its first box: a planned pallet is now open.
        await enqueue({ type: "pallet-status", id: pallet.id, status: "open" });
      }
      // The row it goes in: a Front Shanks box for a store that ordered Mixed Shanks counts there (11/18/26).
      const countsAs = onOrderAs(base.productId, order.lines, data.packing.products, base.upload.weight) ?? base.productId;
      const box = boxFor(
        order,
        countsAs,
        data.packing,
        labels,
        filledHere.current,
      );
      const upload: BoxUpload = {
        ...base.upload,
        order_id: order.id,
        pallet_id: pallet.id,
        route: p.route,
        // The stores on Chris's screen when he chose, as shown (11/10/26):
        // with the box's store, this says how a box got where it is.
        offered:
          (p.route === "other" || p.route === "picked") && p.list.length
            ? offeredText(p.list, data.packing.orders)
            : null,
        slot: box.slot,
        label_no: box.label_no,
        box_type_id: box.boxTypeId,
        planned_boxes: ro.need?.kind === "boxes" ? ro.need.total : null,
        // A box packed together with something ordered (Organs) is on the order.
        off_order: !onOrderAs(base.productId, order.lines, data.packing.products, base.upload.weight),
      };
      await enqueue(
        base.photo
          ? { type: "box", box: upload, photo: base.photo }
          : { type: "box", box: upload },
      );
      if (skipBox) await enqueue({ type: "freezer-skip", client_id: upload.client_id, box_id: skipBox });
      if (base.serialKey)
        savedHere.current.set(base.serialKey, order.customerName);
      filledHere.current.add(`${order.id}|${countsAs}|${box.slot}`);
      if (upload.gtin && !base.freezer) lastLot.current.set(lotKey(upload.gtin, upload.pack_date ?? null), upload.lot);
    } catch {
      return show({
        ok: false,
        title: "Couldn't save on this phone",
        detail: "Scan the box again.",
      });
    }
    setPending(null);
    setLastProduct(base.productId);
    show({
      ok: true,
      title: `${name} · ${fmt(base.upload.weight)} lb`,
      big: `→ ${tag}`,
      detail: `${order.labelCustomer}${order.group ? ` · via ${order.group}` : ""} · Lot ${base.upload.lot}${base.freezer ? " · out of the freezer" : ""}${online ? "" : " · on this phone"}`,
      warnings: base.warnings,
    });
  }

  /** A box read: a freezer box is marked; one that may be a box typed into the freezer asks first. */
  function readBox(base: Base) {
    if (!data) return;
    const fb = base.upload.gtin ? freezerBoxFor(data.freezerBoxes, base.upload.gtin, base.upload.serial ?? null) : null;
    if (fb) return routeBox({ ...base, freezer: { box: fb, label: false } });
    const maybeBoxes = base.upload.serial
      ? maybeFreezerBoxes(data.freezerBoxes, { productId: base.productId, lot: base.upload.lot ?? null, weightLb: base.upload.weight }, data.packing.products)
      : [];
    if (maybeBoxes.length) {
      goodScan();
      return setMaybe({ base, boxes: maybeBoxes });
    }
    routeBox(base);
  }

  /** A box is read: lock mode saves it straight away; otherwise suggest. */
  function routeBox(base: Base) {
    if (!data) return;
    if (locked) {
      const p: Pending = {
        base,
        list: [],
        pick: locked.id,
        route: "locked",
        tag: nextTag(data.pallets),
        palletPick: null,
      };
      const ro = routeOrder(locked, base.productId, data, labels, base.upload.weight);
      // A pallet to start still needs a tag, and going over the order needs
      // a yes: ask with the card. Otherwise straight on.
      if (
        !palletFor(ro, base.productId, routePallets(data)) ||
        base.otherLot ||
        overOrder(ro.need, base.upload.weight)
      )
        return setPending(p);
      return void confirm(p);
    }
    const list = candidates(
      data.packing.orders.map((o) =>
        routeOrder(o, base.productId, data, labels, base.upload.weight),
      ),
    );
    // Only one store needs it: chosen for Chris (still a tap to confirm).
    // More than one: nobody is chosen; he taps the store on the label.
    setPending({
      base,
      list,
      pick: list.length === 1 ? list[0].orderId : list.length ? "" : null,
      route:
        list.length === 1 ? "suggested" : list.length ? "other" : "unassigned",
      tag: nextTag(data.pallets),
      palletPick: null,
    });
    if (list.length) goodScan();
    else badScan();
  }

  async function handle(raw: string, answers: Answers = {}) {
    const ctx = makeCtx();
    if (!ctx) return;
    const step = decideScan(raw, ctx, answers);
    if (step.kind === "misread")
      return show({ ok: false, title: "Scan again", detail: step.message });
    // Locked, and the product isn't on the order: a freezer box gets its own question when it's saved (11/30/26).
    if (step.kind === "off-order" && data) {
      const lot = lotFor(step.box, ctx, answers.lot)?.lot ?? null;
      const fromFreezer =
        !!freezerBoxFor(data.freezerBoxes, step.box.gtin, step.box.serial) ||
        (!!step.box.serial && maybeFreezerBoxes(data.freezerBoxes, { productId: step.productId, lot, weightLb: step.box.weightLb }, data.packing.products).length > 0);
      if (fromFreezer) return handle(raw, { ...answers, addOffOrder: true, productId: step.productId });
    }
    if (step.kind === "duplicate") {
      // Show the box as recorded, with ways to put it right (10/26/26).
      const found = findBox(data!, step.box.gtin, step.box.serial);
      if (found) {
        badScan();
        setShown(null);
        return setDup(found);
      }
      return show({
        ok: false,
        title: "Already scanned",
        detail: step.message,
      });
    }
    // A label from an earlier week: stopped before it looks saved (11/17/26). It may be
    // the same box going to another store, such as one held in the freezer (11/18/26).
    if (step.kind === "used-before") {
      const earlier = data!.earlierBoxes.find((b) => b.gtin === step.box.gtin && b.serial === step.box.serial);
      if (earlier) {
        badScan();
        setShown(null);
        return setDup(earlierFound(earlier));
      }
      return show({ ok: false, title: "Label already used", detail: step.message });
    }
    // It looks new. One not packed today may have shipped before the phone's copy starts, so ask the server (12/29/26).
    if (!answers.asked) {
      let note: string | null = null;
      if (needsLookup(step.box, { today: ctx.today, inFreezer: !!freezerBoxFor(data!.freezerBoxes, step.box.gtin, step.box.serial) })) {
        setChecking(true);
        const r = await lookInTime(online, (signal) => findShippedBox(db, step.box.gtin, step.box.serial!, signal));
        setChecking(false);
        if (!r.checked) note = notCheckedNote(step.box.packDate, ctx.today);
        else if (r.found && !data!.returned.has(r.found.id)) {
          if (r.found.week === week) {
            refresh();
            return show({ ok: false, title: "Already scanned", detail: `This box is already scanned for ${r.found.customer ?? "unassigned boxes"}. Don't pack it twice.` });
          }
          badScan();
          setShown(null);
          return setDup(earlierFound(r.found));
        }
      }
      answers = { ...answers, asked: true, note };
    }
    if (step.kind === "ready") {
      setQuestion(null);
      const b = step.box;
      if (!(b.weightLb && b.weightLb > 0))
        return show({
          ok: false,
          title: "This label has no weight.",
          detail: 'Use "Label won\'t scan" and type the weight.',
        });
      setShown(null);
      return readBox({
        productId: step.productId,
        upload: {
          client_id: crypto.randomUUID(),
          product_id: step.productId,
          source: "scan",
          weight: b.weightLb,
          lot: step.lot,
          gtin: b.gtin,
          serial: b.serial,
          serial_date: b.serialDate,
          case_no: b.caseNo,
          pack_date: b.packDate,
          raw_scan: raw,
          scanned_at: new Date().toISOString(),
        },
        warnings: answers.note ? [...step.warnings, answers.note] : step.warnings,
        lotFrom: step.lotFrom,
        otherLot:
          step.lotFrom === "day"
            ? otherLotToday(b, ctx.today, [...data!.dayLots, ...dayLotsHere.current], ctx.lots, lastLot.current)
            : null,
        serialKey: b.serial ? `${b.gtin}:${b.serial}` : null,
      });
    }
    if (step.kind !== "need-lot" && step.kind !== "need-day-lot") badScan();
    setQuestion({ step, raw, answers });
  }

  /** Move a box to another store (its pallet, box and label follow), or unassign it. */
  async function moveBox(b: FoundBox, to: MoveTarget) {
    if (!data) return;
    const w = b.w;
    let moved;
    try {
      moved = await sendBoxMove(enqueue, data, labels, week, b, to, "Scan boxes");
    } catch {
      return toast("Couldn't save on this phone. Try again.");
    }
    setMoving(null);
    setDup(null);
    show({
      ok: true,
      title: `${products?.get(w.product_id)?.name ?? "Box"} · ${fmt(w.weight)} lb`,
      big: moved.order ? `→ ${moved.tag ?? "no pallet"}` : "Not assigned",
      detail: moved.order
        ? `Now ${moved.order.labelCustomer}${moved.labelNo != null ? ` · label ${moved.labelNo}` : ""}`
        : "It's in Not assigned at the top of Packing and this page.",
    });
  }

  /** A scanned-again box as Return to inventory needs it; null when it hasn't shipped, or has no store. */
  function returnable(b: FoundBox): ReturnableBox | null {
    if (!data || isLocal(b.w) || !b.w.gtin || !b.w.serial || !hasShipped(b.w.at, todayISO())) return null;
    const o = b.orderId ? data.packing.orders.find((x) => x.id === b.orderId) : undefined;
    const customer = b.earlier ? b.earlier.customer : o?.labelCustomer;
    if (!customer) return null;
    return {
      weightId: b.w.id,
      productId: data.packing.products.get(b.w.product_id)?.case_of ? b.w.product_id : boxLabelProduct(b.w),
      gtin: b.w.gtin,
      serial: b.w.serial,
      weight: b.w.weight,
      lot: b.w.lot,
      packDate: b.earlier?.packDate ?? null,
      customer,
      week: b.earlier?.week ?? week,
      at: b.w.at,
    };
  }

  async function returnBox(b: ReturnableBox, count: number | null) {
    const p = data?.packing.products.get(b.productId);
    try {
      await sendReturn(enqueue, b, p, count, "Scan boxes");
    } catch {
      setReturning(false);
      return toast("Couldn't save on this phone. Try again.");
    }
    savedHere.current.delete(`${b.gtin}:${b.serial}`);
    setReturning(false);
    setDup(null);
    goodScan();
    show({
      ok: true,
      title: `${p?.name ?? "Box"} · ${fmt(b.weight)} lb`,
      big: "In the freezer",
      detail: `Returned from ${b.customer}. Lot ${b.lot ?? "not recorded"}. Their order and invoice didn't change.`,
    });
  }

  const onRead = (text: string) => {
    // The last label is still being checked: this one isn't read, so don't let it pass quietly.
    if (busy.current && checking) return badScan();
    if (busy.current || question || manual || pending || dup || moving) return;
    busy.current = true;
    void handle(text).finally(() => {
      busy.current = false;
    });
  };

  // Opened from Scan a box (Pack for an order, 12/29/26): that label, already read, as if scanned here.
  const ready = !!data;
  const opened = useRef((h: { raw: string; mode: ScanMode }) => void h);
  useEffect(() => {
    opened.current = (h) => {
      if (h.mode) setMode(h.mode);
      onRead(h.raw);
    };
  });
  useEffect(() => {
    if (!ready) return;
    const h = takeOver("pack");
    if (h) opened.current(h);
  }, [ready]);

  if (error)
    return (
      <p className="note bad">
        Couldn&apos;t load, and this phone has no copy of this week yet. Find
        signal and open Packing once. ({error})
      </p>
    );
  if (!data || !products)
    return (
      <>
        <WeekBar />
        <div className="empty">Loading...</div>
      </>
    );

  const today = todayISO();
  const dayLog = dayLotLog(data.dayLots, today);
  const pallets = routePallets(data);
  const openPallets = data.pallets.filter((p) => p.status === "open");
  const recent = locked
    ? locked.weights
    : [
        ...data.packing.orders.flatMap((o) =>
          o.weights.map((w) => ({ ...w, who: o.labelCustomer })),
        ),
        ...data.packing.unassigned.map((w) => ({ ...w, who: "Unassigned" })),
      ]
        .filter((w) => w.source !== "weigh")
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 8);

  return (
    <>
      <WeekBar inv={data.packing.invNumber} />
      <OfflineStatus savedAt={bundle.savedAt} fromPhone={bundle.fromPhone} />
      <NotSavedBanner data={data} onChanged={refresh} />
      <NotAssignedBanner
        boxes={notAssignedBoxes(data.packing.orders, data.packing.unassigned)}
        products={products}
        canPack={canPack}
        onAssign={(box) => setMoving({ box, focus: "store" })}
      />
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto">Scan boxes</h2>
        {/* Plain links, so they open from the phone's copy with no signal. */}
        <a href="/packing/pallets" className="btn ghost">
          Pallets
        </a>
        <a href="/packing" className="btn ghost">
          Back to Packing
        </a>
      </div>
      {!canPack && <p className="note">You can look, but not pack.</p>}

      <div className="panel mt-3 grid gap-2">
        {locked ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[1.15rem]">
              🔒 Locked to <b>{locked.labelCustomer}</b>
            </span>
            <span className="flex-1" />
            <button
              type="button"
              className="btn ghost"
              disabled={checking}
              onClick={() => {
                setLockId("");
                setLastProduct(null);
              }}
            >
              Unlock
            </button>
          </div>
        ) : (
          <label className="grid gap-1">
            <span className="lbl m-0">
              Each box goes to who needs it. Or lock to one customer:
            </span>
            <select
              className="field big"
              value=""
              disabled={checking}
              onChange={(e) => {
                setLockId(e.target.value);
                setShown(null);
                setPending(null);
              }}
            >
              <option value="">Lock to a customer...</option>
              {data.packing.orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.labelCustomer}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {locked && (
        <LineTotals
          order={locked}
          products={products}
          boxes={data.boxes}
          current={lastProduct}
        />
      )}

      {!pending && !question && <DayLotPanel key={today} log={dayLog} canPack={canPack} onSave={saveDayLot} />}

      {/* The scan area: the card or the result sits right above the camera, and the page scrolls here (Lucas, 10/26/26). */}
      <div ref={areaRef} className="scan-area">
        {checking && (
          <p className="note" role="status">
            Checking this label...
          </p>
        )}
        {pending && (
          <SuggestCard
            p={pending}
            data={data}
            labels={labels}
            pallets={pallets}
            canPack={canPack}
            onChange={setPending}
            onConfirm={() => void confirm(pending)}
            onCancel={() => {
              setPending(null);
              show({
                ok: false,
                title: "Not saved",
                detail: "Scan the box again when ready.",
              });
            }}
          />
        )}

        {maybe && (
          <MaybeFreezerCard
            base={maybe.base}
            boxes={maybe.boxes}
            products={data.packing.products}
            onPick={(fb) => {
              const b = maybe.base;
              setMaybe(null);
              routeBox({ ...b, freezer: { box: fb, label: true } });
            }}
            onNo={() => {
              const b = maybe.base;
              setMaybe(null);
              routeBox(b);
            }}
          />
        )}

        {fifoAsk && (
          <div className="route-card" role="alertdialog" aria-label="An older box is in the freezer">
            <p className="text-lg font-bold m-0">
              An older box is in the freezer: {fifoAsk.box.serial ?? `no barcode${fifoAsk.box.lot ? `, lot ${fifoAsk.box.lot}` : ""}`}
              {fifoAsk.box.pack_date ? `, packed ${shortDate(fifoAsk.box.pack_date)}` : ", pack date not recorded"}. Use this one anyway?
            </p>
            <p className="small mt-1">The labels say to pull that box first. Yes packs this one and puts the older box back as free stock.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const a = fifoAsk;
                  setFifoAsk(null);
                  void confirm({ ...a.p, fifoYes: true });
                }}
              >
                Yes, use this one
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setFifoAsk(null);
                  show({ ok: true, title: "Not saved", detail: "Get the older box, then scan it." });
                }}
              >
                No, I&apos;ll get the older box
              </button>
            </div>
          </div>
        )}
        {freezerAsk && (
          <div className="route-card" role="alertdialog" aria-label="A box from the freezer">
            <h3 className="mt-0 mb-1 text-[1.35rem]">
              This box is from the freezer. Add it to {freezerAsk.customer}&apos;s order?
            </h3>
            <p className="m-0 mb-2">
              {freezerAsk.customer} didn&apos;t order {products ? boxName(freezerAsk.p.base.productId, products) : "this"}. Yes packs it for them, and
              their invoice bills it by its weight, marked &quot;not on the order&quot;. No leaves it in the freezer.
            </p>
            <div className="grid gap-2">
              <button
                type="button"
                className="bigbtn mt-0!"
                onClick={() => {
                  const a = freezerAsk;
                  setFreezerAsk(null);
                  void confirm({ ...a.p, freezerYes: true });
                }}
              >
                Yes, add it to {freezerAsk.customer}&apos;s order
              </button>
              <button
                type="button"
                className="bigbtn alt mt-0!"
                onClick={() => {
                  setFreezerAsk(null);
                  show({ ok: true, title: "Left in the freezer", detail: "Nothing was saved." });
                }}
              >
                No, leave it in the freezer
              </button>
            </div>
          </div>
        )}

        {dup && returning && returnable(dup) && (
          <ReturnBox
            b={returnable(dup)!}
            product={products.get(returnable(dup)!.productId)}
            onReturn={(count) => void returnBox(returnable(dup)!, count)}
            onCancel={() => setReturning(false)}
          />
        )}

        {dup?.earlier && !moving && !returning && (
          <EarlierCard
            onReturn={canPack && returnable(dup) ? () => setReturning(true) : undefined}
            b={dup}
            products={products}
            canPack={canPack}
            onMove={() => setMoving({ box: dup, focus: "store" })}
            onClose={() => setDup(null)}
          />
        )}

        {dup && !dup.earlier && !moving && !returning && (
          <DupCard
            onReturn={canPack && returnable(dup) ? () => setReturning(true) : undefined}
            b={dup}
            data={data}
            canPack={canPack}
            onRight={() => setDup(null)}
            onStore={() => setMoving({ box: dup, focus: "store" })}
            onPallet={() => setMoving({ box: dup, focus: "pallet" })}
            onRemove={() => {
              if (
                window.confirm(
                  "Unassign this box? It will move to Not assigned at the top of Packing.",
                )
              )
                void moveBox(dup, { orderId: null, palletId: null });
            }}
          />
        )}

        {!pending && !maybe && !freezerAsk && !fifoAsk && !dup && !mode && (
          <div className="mt-3 grid gap-2">
            <p className="lbl m-0">How are you scanning?</p>
            <button
              type="button"
              className="scanbtn"
              disabled={!canPack}
              onClick={() => {
                unlockSound();
                setMode("bluetooth");
              }}
            >
              Bluetooth scanner
            </button>
            <button
              type="button"
              className="scanbtn alt"
              disabled={!canPack}
              onClick={() => {
                unlockSound();
                setMode("camera");
              }}
            >
              Phone camera
            </button>
          </div>
        )}
        {!pending && !maybe && !freezerAsk && !fifoAsk && !dup && mode && (
          <div className="scanmode mt-3">
            <span className="flex-1">
              <b>{mode === "bluetooth" ? "Bluetooth scanner" : "Phone camera"}</b>
              <span className="small block">
                {mode === "bluetooth" ? "Camera off. Scan a label." : "Hold a label in the frame."}
              </span>
            </span>
            <button type="button" className="btn ghost" onClick={() => setMode(mode === "bluetooth" ? "camera" : "bluetooth")}>
              {mode === "bluetooth" ? "Use the camera" : "Use the scanner"}
            </button>
            <button type="button" className="btn" onClick={() => setMode("")}>
              Done scanning
            </button>
          </div>
        )}
        {mode === "bluetooth" && !pending && !maybe && !freezerAsk && !fifoAsk && !dup && (
          <ScannerBox
            inputRef={scanInput}
            label="Scanner reads into here"
            placeholder="Ready for the scanner"
            onRead={onRead}
          />
        )}
        {shown && !pending && !maybe && !freezerAsk && !fifoAsk && !dup && (
          <div
            className={`scanresult ${shown.ok ? "ok" : "bad"}`}
            role="status"
            aria-live="assertive"
          >
            {shown.big && <div className="route-done">{shown.big}</div>}
            <b>
              {shown.ok ? "✓ " : "✕ "}
              {shown.title}
            </b>
            {shown.detail && <div>{shown.detail}</div>}
            {shown.warnings?.map((w) => (
              <div key={w} className="scanwarn">
                ⚠ {w}
              </div>
            ))}
          </div>
        )}
        <CameraScanner
          active={mode === "camera" && !pending && !maybe && !freezerAsk && !fifoAsk && !dup && !moving}
          onRead={onRead}
        />
      </div>

      {moving && (
        <MoveSheet
          b={moving.box}
          focus={moving.focus}
          data={data}
          labels={labels}
          onClose={() => setMoving(null)}
          onSave={(to) => void moveBox(moving.box, to)}
          onFreezer={
            canPack
              ? (count, unit) => {
                  const b = moving.box;
                  void sendToFreezer(enqueue, week, b, count, unit)
                    .then(() => {
                      setMoving(null);
                      setDup(null);
                      goodScan();
                      show({ ok: true, title: "Put in the freezer", detail: "It's off Packing and in freezer inventory." });
                    })
                    .catch(() => toast("Couldn't save on this phone. Try again."));
                }
              : undefined
          }
        />
      )}

      {question && (
        <QuestionCard
          key={question.step.kind}
          q={question}
          products={products}
          isAdmin={isAdmin}
          onCancel={() => {
            setQuestion(null);
            show({
              ok: false,
              title: "Not saved",
              detail: "Scan the box again when ready.",
            });
          }}
          onAnswer={(a) => {
            const next = { ...question.answers, ...a };
            busy.current = true;
            void handle(question.raw, next).finally(() => {
              busy.current = false;
            });
          }}
          onDayLot={async (lot) => {
            if (await saveDayLot(lot)) await handle(question.raw, question.answers);
          }}
          onMap={async (gtin, productId) => {
            await enqueue({ type: "gtin-map", gtin, product_id: productId });
            const next = { ...question.answers, productId };
            void handle(question.raw, next);
          }}
        />
      )}

      {!pending && (
        <>
          {mode !== "bluetooth" && (
            <ScannerBox label="Or type the label" placeholder="Tap here to type" onRead={onRead} />
          )}

          <button
            type="button"
            className="btn ghost mt-3"
            disabled={!canPack}
            onClick={() => setManual(true)}
          >
            Label won&apos;t scan
          </button>
        </>
      )}

      {openPallets.length > 0 && (
        <div className="panel mt-3">
          <h3>Open pallets</h3>
          <ul className="m-0 mt-1 grid list-none gap-1 p-0">
            {openPallets.map((pl) => {
              const n = pallets.find((x) => x.id === pl.id)?.boxes.length ?? 0;
              return (
                <li
                  key={pl.id}
                  className="flex flex-wrap items-center gap-3 border-b border-line py-2"
                >
                  <b className="text-[1.6rem] leading-none">{pl.tag}</b>
                  <span className="flex-1">
                    {shipNames(pl.shipKeys, data)} · {n} box
                    {n === 1 ? "" : "es"}
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={!canPack}
                    onClick={() =>
                      void enqueue({
                        type: "pallet-status",
                        id: pl.id,
                        status: "full",
                      })
                        .then(() =>
                          toast(
                            `${pl.tag} is full. The next box for it asks for a new tag.`,
                          ),
                        )
                        .catch(() =>
                          toast("Couldn't save on this phone. Try again."),
                        )
                    }
                  >
                    Pallet full
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <RecentBoxes
        title={
          locked ? `Boxes for ${locked.labelCustomer}` : "Last boxes scanned"
        }
        boxes={recent}
        products={products}
        pallets={data.pallets}
        isAdmin={isAdmin}
        canPack={canPack}
        db={db}
        onChanged={refresh}
        onMove={(w) => {
          const b = findBox(data, w.gtin, w.serial, w.id);
          if (b) setMoving({ box: b, focus: "store" });
        }}
      />

      {manual && (
        <ManualBox
          products={products}
          onOrder={locked ? Object.keys(locked.lines) : null}
          week={week}
          dayLot={dayLog[0]?.lot ?? null}
          onClose={() => setManual(false)}
          onReady={(base) => {
            setManual(false);
            routeBox(base);
          }}
        />
      )}
    </>
  );
}

/**
 * A 6-digit lot. A Bluetooth scanner types like a keyboard, so a box scanned
 * while this has the cursor would leave the barcode's first 6 digits as the
 * lot: anything longer than 6 is refused instead of cut short (12/21/26).
 */
function LotForm({
  label,
  save,
  autoFocus,
  onSave,
  onCancel,
}: {
  label: string;
  save: string;
  autoFocus?: boolean;
  onSave: (lot: string) => void;
  onCancel?: () => void;
}) {
  const [lot, setLot] = useState("");
  const [long, setLong] = useState(false);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (LOT_PATTERN.test(lot)) return onSave(lot);
        setLong(lot.length > 6);
        setLot("");
      }}
    >
      <input
        className="field big num w-[10ch]"
        inputMode="numeric"
        autoComplete="off"
        autoFocus={autoFocus}
        aria-label={label}
        placeholder="000000"
        value={lot}
        onChange={(e) => {
          setLong(false);
          setLot(e.target.value.replace(/\D/g, ""));
        }}
      />
      <button type="submit" className="btn" disabled={!lot}>
        {save}
      </button>
      {onCancel && (
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      )}
      {(long || lot.length > 6) && <p className="scanwarn m-0 w-full">A lot is 6 digits. That looks like a barcode.</p>}
    </form>
  );
}

/** The day's lot (12/21/26): asked for once, shown all day, with who set it and every change. */
function DayLotPanel({ log, canPack, onSave }: { log: DayLotRow[]; canPack: boolean; onSave: (lot: string) => Promise<boolean> }) {
  const [changing, setChanging] = useState(false);
  const now = log[0];
  const who = (r: DayLotRow) => `${r.by ?? "this phone"}, ${formatWhen(r.set_at)}`;
  const changes = log.filter((r) => r.old_lot && r.old_lot !== r.lot);
  return (
    <div className="panel mt-3" aria-label="Today's lot">
      {now ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[1.15rem]">
            Today&apos;s lot: <b className="text-[1.6rem] leading-none">{now.lot}</b>
          </span>
          <span className="small muted flex-1">Set by {who(now)}</span>
          {canPack && !changing && (
            <button type="button" className="btn ghost" onClick={() => setChanging(true)}>
              Change
            </button>
          )}
        </div>
      ) : (
        <>
          <h3 className="mt-0 mb-1">What&apos;s today&apos;s lot?</h3>
          <p className="small m-0 mb-2">Type the 6 digits on the labels. Every box packed today uses it. Freezer boxes keep their own lot.</p>
          {canPack && <LotForm label="Today's lot" save="Save today's lot" onSave={(lot) => void onSave(lot)} />}
        </>
      )}
      {now && changing && (
        <div className="mt-2">
          <LotForm
            label="New lot for today"
            save="Use for the next boxes"
            autoFocus
            onCancel={() => setChanging(false)}
            onSave={(lot) => void onSave(lot).then((ok) => ok && setChanging(false))}
          />
          <p className="small muted m-0 mt-1">Boxes already scanned keep the lot they have. To fix one, use Change lot in the list below.</p>
        </div>
      )}
      {changes.map((r) => (
        <p key={r.id} className="small muted m-0 mt-1">
          Changed from {r.old_lot} to {r.lot} by {who(r)}
        </p>
      ))}
    </div>
  );
}

type ScanMode = "" | "bluetooth" | "camera";
const MODE_KEY = "uvl-scan-mode";
function readMode(): ScanMode {
  try {
    const v = typeof window === "undefined" ? null : sessionStorage.getItem(MODE_KEY);
    return v === "bluetooth" || v === "camera" ? v : "";
  } catch {
    return "";
  }
}

/**
 * The box a Bluetooth scanner (HID, keyboard mode) types into: it types the
 * label and presses Enter. No on-screen keyboard unless "Type it" is tapped.
 */
function ScannerBox({
  inputRef,
  label,
  placeholder,
  onRead,
}: {
  inputRef?: React.RefObject<HTMLInputElement | null>;
  label: string;
  placeholder: string;
  onRead: (text: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [keyboard, setKeyboard] = useState(false);
  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const t = typed;
        setTyped("");
        if (t.trim()) onRead(t);
      }}
    >
      <label className="grid flex-1 gap-1">
        <span className="lbl m-0">{label}</span>
        <input
          ref={inputRef}
          className="field"
          value={typed}
          inputMode={keyboard ? "numeric" : "none"}
          autoComplete="off"
          placeholder={placeholder}
          onChange={(e) => setTyped(e.target.value)}
        />
      </label>
      <button type="button" className="btn ghost" onClick={() => setKeyboard((k) => !k)}>
        {keyboard ? "Hide keys" : "Type it"}
      </button>
      <button type="submit" className="btn ghost">
        Enter
      </button>
    </form>
  );
}

/**
 * The card after a scan. More than one store needs the product: big store
 * buttons sorted by PCC number, each with its label number, and nothing is
 * chosen until Chris taps the store on the box's label. One store: chosen for
 * him. Then the pallet very large, and one tap to confirm. Going over what
 * the store ordered stops for a yes first (10/26/26).
 */
function SuggestCard({
  p,
  data,
  labels,
  pallets,
  canPack,
  onChange,
  onConfirm,
  onCancel,
}: {
  p: Pending;
  data: PackingBundle;
  labels: SheetLabel[];
  pallets: RoutePallet[];
  canPack: boolean;
  onChange: (p: Pending) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [lotOpen, setLotOpen] = useState(false);
  const setLot = (lot: string) => {
    onChange({ ...p, base: { ...p.base, upload: { ...p.base.upload, lot }, lotFrom: "typed", otherLot: null } });
    setLotOpen(false);
  };
  const product = data.packing.products.get(p.base.productId);
  const weight = p.base.upload.weight;
  const order = p.pick
    ? data.packing.orders.find((o) => o.id === p.pick)
    : undefined;
  const ro = order ? routeOrder(order, p.base.productId, data, labels, p.base.upload.weight) : null;
  const pallet = ro ? chosenPallet(p, ro, pallets) : null;
  // The shipment's other open pallets, with the stores on each: "Different pallet".
  const others2 = ro
    ? shipmentPallets(ro, pallets).filter((x) => x.id !== pallet?.id)
    : [];
  const storesOn = (pl: RoutePallet) => {
    // "#10 Issaquah, #11 Fremont": the stores already on it (the location, or the customer).
    const names = [
      ...new Set(pl.boxes.map((b) => b.customerId).filter(Boolean)),
    ].map((id) => {
      const o = data.packing.orders.find((x) => x.customerId === id);
      return o?.labelLocation || o?.labelCustomer || "";
    });
    return names.length
      ? names.slice(0, 4).join(", ") +
          (names.length > 4 ? `, +${names.length - 4}` : "")
      : "empty";
  };
  const box = order
    ? boxFor(order, p.base.productId, data.packing, labels, new Set())
    : null;
  const tagUsed =
    !pallet &&
    p.tag.trim() &&
    data.pallets.some(
      (x) => x.tag.trim().toUpperCase() === p.tag.trim().toUpperCase(),
    );
  const choosing = p.pick === "";
  const several = p.list.length > 1;
  const over = !!order && !!ro && overOrder(ro.need, weight);
  const pick = (orderId: string, route: Route) =>
    onChange({ ...p, pick: orderId, route, palletPick: null });

  return (
    <div className="route-card" role="dialog" aria-label="Where this box goes">
      <p className="m-0 text-[1.1rem]">
        <b>{product ? boxName(product.id, data.packing.products, order?.lines) : "Box"}</b> · {fmt(weight)} lb
      </p>
      {/* The box's lot (12/21/26): the day's, unless this box is different. A freezer box keeps its own. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[1.1rem]">
          Lot <b>{p.base.upload.lot}</b>
          {p.base.lotFrom === "day" && " · today's lot"}
          {p.base.lotFrom === "typed" && p.base.upload.pack_date === todayISO() && " · this box only"}
          {p.base.lotFrom === "freezer" && " · its own lot, from the freezer"}
        </span>
        {!p.base.freezer && !lotOpen && (
          <button type="button" className="copy text-[.9rem]" onClick={() => setLotOpen(true)}>
            Different lot for this box
          </button>
        )}
      </div>
      {p.base.otherLot && !lotOpen && (
        <div className="scanwarn">
          ⚠ The last box of this product was lot {p.base.otherLot}. Check this label.{" "}
          <button type="button" className="btn ghost" onClick={() => setLot(p.base.otherLot!)}>
            This box is {p.base.otherLot} too
          </button>
        </div>
      )}
      {lotOpen && <LotForm label="Lot for this box" save="Use for this box" autoFocus onSave={setLot} onCancel={() => setLotOpen(false)} />}
      {p.base.freezer && (
        <div className="scanwarn">
          From the freezer (in since {niceDate(p.base.freezer.box.added_on)}). Saved to a store, it comes out of the freezer.
          {p.base.upload.raw_scan && (
            <a href="/freezer/scan" className="copy block min-h-[44px] py-2" onClick={() => handOver("box", p.base.upload.raw_scan!, "")}>
              Not for an order
            </a>
          )}
        </div>
      )}
      {p.base.warnings.map((w) => (
        <div key={w} className="scanwarn">
          ⚠ {w}
        </div>
      ))}

      {choosing ? (
        <>
          <h3 className="mt-2 mb-1 text-[1.35rem]">
            Which store is on the label?
          </h3>
          <p className="small m-0 mb-2">
            {p.list.length} stores need this. Tap the one on the box&apos;s
            label.
          </p>
          <div className="grid gap-2">
            {[...p.list].sort(byStoreNumber).map((r) => {
              const o = data.packing.orders.find((x) => x.id === r.orderId)!;
              const b = boxFor(
                o,
                p.base.productId,
                data.packing,
                labels,
                new Set(),
              );
              const pl = palletFor(r, p.base.productId, pallets);
              return (
                <button
                  key={r.orderId}
                  type="button"
                  className="route-store"
                  onClick={() => pick(r.orderId, "other")}
                >
                  <span className="route-store-name">
                    {o.labelLocation || o.labelCustomer}
                  </span>
                  <span className="route-store-label">
                    {b.label_no != null ? `Label ${b.label_no}` : ""}
                  </span>
                  <small>
                    {o.labelLocation ? `${o.labelName} · ` : ""}
                    {r.need ? needWords(r.need) : ""}
                    {pl ? ` · → ${pl.tag}` : ""}
                  </small>
                </button>
              );
            })}
          </div>
        </>
      ) : !order ? (
        <>
          <div className="route-tag none">{p.base.freezer ? "Stays in the freezer" : "Unassigned"}</div>
          <p className="m-0 text-[1.1rem]">
            {p.base.freezer
              ? `${p.list.length ? "" : "No open orders need this product. "}Leave it in the freezer, or pick a customer.`
              : p.list.length
                ? "Kathy will choose who it goes to."
                : "No open orders need this product."}
          </p>
        </>
      ) : (
        <>
          {pallet ? (
            <div className="route-tag">→ {pallet.tag}</div>
          ) : (
            <label className="mt-2 grid gap-1">
              <span className="text-[1.1rem] font-semibold">
                Start pallet for {ro!.shipName}
              </span>
              <span className="small">
                Write a tag on the pallet, then type it here.
              </span>
              <input
                className="field big route-taginput"
                value={p.tag}
                autoFocus
                aria-label="Tag for the new pallet"
                onChange={(e) =>
                  onChange({
                    ...p,
                    tag: e.target.value.toUpperCase().slice(0, 12),
                  })
                }
              />
              {tagUsed && (
                <span className="scanwarn">
                  ⚠ {p.tag} is already used this week. Use a different tag.
                </span>
              )}
            </label>
          )}
          <div className="route-who">{order.labelCustomer}</div>
          <p className="m-0 text-[1.1rem]">
            {box?.label_no != null ? `Label ${box.label_no} · ` : ""}
            {ro!.need ? needWords(ro!.need) : "not on their order"}
          </p>
          {ro!.via && <p className="small muted m-0">via {ro!.via}</p>}
          {over && (
            <div className="route-over" role="alert">
              <b>Over the order.</b> {order.labelCustomer} ordered{" "}
              {orderedText(order, p.base.productId, data)}
              {ro!.need ? ` and has ${filledText(ro!.need)}` : ""}. Is this box
              for a different store?
            </div>
          )}
          {!over && (others2.length > 0 || pallet) && (
            <div className="mt-2">
              <p className="small m-0 mb-1">Different pallet:</p>
              <div className="flex flex-wrap gap-2">
                {others2.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className="route-alt"
                    onClick={() => onChange({ ...p, palletPick: x.id })}
                  >
                    {x.tag}
                    <small>{storesOn(x)}</small>
                  </button>
                ))}
                {pallet && (
                  <button
                    type="button"
                    className="route-alt"
                    onClick={() =>
                      onChange({
                        ...p,
                        palletPick: "new",
                        tag: nextTag(data.pallets),
                      })
                    }
                  >
                    New pallet
                    <small>for {ro!.shipName}</small>
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {!choosing && (
        <div className="mt-3 grid gap-2">
          {over && (
            <button
              type="button"
              className="bigbtn mt-0!"
              onClick={() =>
                several
                  ? onChange({
                      ...p,
                      pick: "",
                      route: "other",
                      palletPick: null,
                    })
                  : setPicking(true)
              }
            >
              Pick a different store
            </button>
          )}
          <button
            type="button"
            className={`bigbtn mt-0! ${over ? "alt" : ""}`}
            disabled={!canPack || (!!order && !pallet && !p.tag.trim())}
            onClick={onConfirm}
          >
            {order
              ? `${over ? "Yes, add it anyway: " : ""}${pallet ? `Put on ${pallet.tag}` : `Start ${p.tag.trim() || "pallet"} and put it on`}`
              : p.base.freezer
                ? "Leave it in the freezer"
                : "Save as unassigned"}
          </button>
          {several && !over && (
            <button
              type="button"
              className="btn ghost"
              onClick={() =>
                onChange({ ...p, pick: "", route: "other", palletPick: null })
              }
            >
              Wrong store? Choose again
            </button>
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {!picking ? (
          <button
            type="button"
            className="btn ghost"
            onClick={() => setPicking(true)}
          >
            Pick customer anyway
          </button>
        ) : (
          <select
            className="field big"
            value=""
            autoFocus
            onChange={(e) => {
              if (!e.target.value) return;
              pick(e.target.value, "picked");
              setPicking(false);
            }}
          >
            <option value="">Who is it for?</option>
            {[...data.packing.orders]
              .sort((a, b) =>
                byStoreNumber(
                  { name: a.labelCustomer },
                  { name: b.labelCustomer },
                ),
              )
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.labelCustomer}
                </option>
              ))}
          </select>
        )}
        {p.pick !== null && (
          <button
            type="button"
            className="btn ghost"
            onClick={() =>
              onChange({
                ...p,
                pick: null,
                route: "unassigned",
                palletPick: null,
              })
            }
          >
            {p.base.freezer ? "Leave it in the freezer" : "Unassigned (extras)"}
          </button>
        )}
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel, scan again
        </button>
      </div>
    </div>
  );
}

/**
 * The scanned box may be one typed into the freezer with no label: the same
 * product (or packed with it) and lot (Lucas, 11/30/26). Closest weight first.
 */
function MaybeFreezerCard({
  base,
  boxes,
  products,
  onPick,
  onNo,
}: {
  base: Base;
  boxes: ScanFreezerBox[];
  products: Map<string, PackProduct>;
  onPick: (b: ScanFreezerBox) => void;
  onNo: () => void;
}) {
  const name = boxName(base.productId, products);
  const one = boxes.length === 1 ? boxes[0] : null;
  const lb = (b: ScanFreezerBox) => (b.weight_lb != null ? `${fmt(b.weight_lb)} lb` : "unweighed");
  return (
    <div className="route-card" role="dialog" aria-label="A box from the freezer?">
      <p className="m-0 text-[1.1rem]">
        <b>{name}</b> · {fmt(base.upload.weight)} lb · lot {base.upload.lot}
      </p>
      <h3 className="mt-2 mb-1 text-[1.35rem]">
        {one ? `Is this the ${lb(one)} ${products.get(one.product_id)?.name ?? name} box from the freezer?` : "Is this a box from the freezer?"}
      </h3>
      <p className="small m-0 mb-2">
        {one
          ? `It went in ${niceDate(one.added_on)} without its label scanned.`
          : `The freezer has ${boxes.length} boxes of this lot without their labels scanned. Tap the one this is (closest weight first).`}
      </p>
      <div className="grid gap-2">
        {one ? (
          <button type="button" className="bigbtn mt-0!" onClick={() => onPick(one)}>
            Yes, it&apos;s from the freezer
          </button>
        ) : (
          boxes.slice(0, 6).map((b) => (
            <button key={b.id} type="button" className="route-store" onClick={() => onPick(b)}>
              <span className="route-store-name">{lb(b)}</span>
              <small>
                {products.get(b.product_id)?.name ?? ""} · in {niceDate(b.added_on)}
              </small>
            </button>
          ))
        )}
        <button type="button" className="bigbtn alt mt-0!" onClick={onNo}>
          No, it&apos;s a new box
        </button>
      </div>
    </div>
  );
}

/** A label recorded in an earlier week: where that box is now, and moving it here (11/18/26). */
function EarlierCard({
  b,
  products,
  canPack,
  onReturn,
  onMove,
  onClose,
}: {
  b: FoundBox;
  products: Map<string, PackProduct>;
  canPack: boolean;
  /** It shipped to a store and can come back (12/22/26). */
  onReturn?: () => void;
  onMove: () => void;
  onClose: () => void;
}) {
  const from = b.earlier!;
  return (
    <div className="route-card dup" role="alertdialog" aria-label="Label already used">
      <h3 className="m-0 text-[1.4rem]">✕ Label already used</h3>
      <dl className="dup-facts">
        <dt>Product</dt>
        <dd>{boxName(b.w.product_id, products)}</dd>
        <dt>Weight</dt>
        <dd>{fmt(b.w.weight)} lb</dd>
        <dt>Lot</dt>
        <dd>{b.w.lot ?? ""}</dd>
        <dt>Case</dt>
        <dd>{b.w.case_no ?? ""}</dd>
        <dt>Now with</dt>
        <dd>
          <b>{from.customer ?? "Unassigned boxes"}</b>, packing {weekName(from.week)}
        </dd>
      </dl>
      <p className="mt-3 mb-0 text-[1.05rem]">
        Is this that same box, going to a store this week? Move it. It comes off {from.customer ?? "unassigned boxes"}.
      </p>
      <div className="mt-3 grid gap-2">
        <button type="button" className="bigbtn mt-0!" disabled={!canPack} onClick={onMove}>
          Move it to this week
        </button>
        {onReturn && <ReturnButton onClick={onReturn} />}
        <button type="button" className="bigbtn alt mt-0!" onClick={onClose}>
          It&apos;s a different box
        </button>
      </div>
      <p className="small mt-2 mb-0">A different box has the wrong label. Type it in with Label won&apos;t scan.</p>
    </div>
  );
}

function ReturnButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="bigbtn alt mt-0!" onClick={onClick}>
      Return to inventory
      <span className="block text-[0.9rem] font-normal">It shipped and came back</span>
    </button>
  );
}

/** A box scanned again: what's recorded, and big buttons to put it right (10/26/26). */
function DupCard({
  b,
  data,
  canPack,
  onRight,
  onStore,
  onPallet,
  onRemove,
  onReturn,
}: {
  b: FoundBox;
  data: PackingBundle;
  canPack: boolean;
  /** It shipped to a store and can come back (12/22/26). */
  onReturn?: () => void;
  onRight: () => void;
  onStore: () => void;
  onPallet: () => void;
  onRemove: () => void;
}) {
  const o = b.orderId
    ? data.packing.orders.find((x) => x.id === b.orderId)
    : undefined;
  const tag = b.w.pallet_id
    ? data.pallets.find((x) => x.id === b.w.pallet_id)?.tag
    : undefined;
  return (
    <div
      className="route-card dup"
      role="alertdialog"
      aria-label="Already scanned"
    >
      <h3 className="m-0 text-[1.4rem]">✕ Already scanned</h3>
      <dl className="dup-facts">
        <dt>Product</dt>
        <dd>
          {boxName(b.w.product_id, data.packing.products, data.packing.orders.find((o) => o.id === b.orderId)?.lines)}
        </dd>
        <dt>Weight</dt>
        <dd>{fmt(b.w.weight)} lb</dd>
        <dt>Lot</dt>
        <dd>{b.w.lot ?? ""}</dd>
        <dt>Store</dt>
        <dd>
          <b>{o?.labelCustomer ?? "Unassigned"}</b>
          {b.w.label_no != null ? ` · label ${b.w.label_no}` : ""}
        </dd>
        <dt>Pallet</dt>
        <dd>
          <b>{tag ?? "none"}</b>
        </dd>
      </dl>
      <div className="mt-3 grid gap-2">
        <button type="button" className="bigbtn mt-0!" onClick={onRight}>
          That&apos;s right
        </button>
        <button
          type="button"
          className="bigbtn alt mt-0!"
          disabled={!canPack}
          onClick={onStore}
        >
          Wrong store
        </button>
        <button
          type="button"
          className="bigbtn alt mt-0!"
          disabled={!canPack || !o}
          onClick={onPallet}
        >
          Wrong pallet
        </button>
        <button
          type="button"
          className="bigbtn danger mt-0!"
          disabled={!canPack || !o}
          onClick={onRemove}
        >
          Remove scan
        </button>
        {onReturn && <ReturnButton onClick={onReturn} />}
      </div>
    </div>
  );
}

/** The pallet for the card: the one Chris chose, a new one ("new" gives null, so a tag is asked for), or the app's choice. */
function chosenPallet(
  p: Pending,
  ro: RouteOrder,
  pallets: RoutePallet[],
): RoutePallet | null {
  if (p.palletPick === "new") return null;
  if (p.palletPick)
    return (
      pallets.find((x) => x.id === p.palletPick) ??
      palletFor(ro, p.base.productId, pallets)
    );
  return palletFor(ro, p.base.productId, pallets);
}

/** "PCC distributor", "Key City". */
function shipNames(keys: string[], data: PackingBundle): string {
  return keys
    .map((k) => {
      const [kind, id] = k.split(":");
      if (kind === "route") return data.packing.routes?.find((r) => r.id === id)?.name ?? "Route";
      if (kind === "point") return data.packing.points.get(id) ?? "Distributor";
      return (
        data.packing.orders.find((o) => o.customerId === id)?.labelCustomer ??
        "A customer"
      );
    })
    .join(", ");
}

/** For the locked customer: each product ordered, boxes and pounds scanned so far. */
function LineTotals({
  order,
  products,
  boxes,
  current,
}: {
  order: PackOrder;
  products: Map<string, PackProduct>;
  boxes: BoxSetup;
  current: string | null;
}) {
  const rows = Object.entries(order.lines).map(([pid, qty]) => {
    const p = products.get(pid);
    const ws = order.weights.filter((w) => w.product_id === pid);
    const lb = ws.reduce((s, w) => s + num(w.weight), 0);
    const unit = order.units[pid] ?? p?.unit ?? "each";
    // Mohawk leaves pieces at 0, so pieces come from the box plan: the boxes
    // scanned so far, filled as planned (full boxes first).
    const plan =
      p && unit !== "lb"
        ? planBoxes(
            num(qty),
            p,
            boxes.limits.get(pid) ?? [],
            boxes.types,
            boxes.capLb,
          )
        : null;
    const pcs =
      plan && plan.boxes.length
        ? plan.boxes.slice(0, ws.length).reduce((n, b) => n + b.amount, 0)
        : null;
    return { pid, name: p?.name ?? pid, qty, unit, boxes: ws.length, lb, pcs };
  });
  return (
    <div className="panel mt-3">
      <table className="simple w-full">
        <thead>
          <tr>
            <th>Product</th>
            <th className="num">Ordered</th>
            <th className="num">Boxes</th>
            <th className="num">lb</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.pid}
              className={r.pid === current ? "scancur" : undefined}
            >
              <td>{r.name}</td>
              <td className="num">{qtyText(r.qty, r.unit)}</td>
              <td className="num">
                {r.boxes}
                {r.pcs != null && (
                  <span className="small muted">
                    {" "}
                    (≈{fmt(r.pcs)} {unitWord(r.unit, r.pcs)})
                  </span>
                )}
              </td>
              <td className="num">
                {r.lb ? fmt(Math.round(r.lb * 100) / 100) : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One question about the box just scanned. */
function QuestionCard({
  q,
  products,
  isAdmin,
  onCancel,
  onAnswer,
  onDayLot,
  onMap,
}: {
  q: Question;
  products: Map<string, PackProduct>;
  isAdmin: boolean;
  onCancel: () => void;
  onAnswer: (a: Answers) => void;
  onDayLot: (lot: string) => Promise<void>;
  onMap: (gtin: string, productId: string) => Promise<void>;
}) {
  const [choosing, setChoosing] = useState(false);
  const [pick, setPick] = useState("");
  const s = q.step;
  const box: Gs1Box = s.box;

  return (
    <div className="scanq" role="dialog" aria-label="Question about this box">
      <p className="m-0 font-semibold">{s.message}</p>
      <p className="small muted mt-1 mb-2">
        GTIN {box.gtin}
        {box.weightLb != null && ` · ${fmt(box.weightLb)} lb`}
        {box.packDate && ` · packed ${box.packDate}`}
        {box.caseNo && ` · case ${box.caseNo}`}
      </p>

      {s.kind === "unknown-gtin" &&
        (!choosing ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={onCancel}>
              Scan again
            </button>
            {isAdmin ? (
              <button
                type="button"
                className="btn ghost"
                onClick={() => setChoosing(true)}
              >
                The label is right: choose the product
              </button>
            ) : (
              <span className="small">
                If the label is right, ask an admin to add this product.
              </span>
            )}
          </div>
        ) : (
          <div className="grid gap-2">
            <select
              className="field big"
              value={pick}
              onChange={(e) => setPick(e.target.value)}
            >
              <option value="">Which product is this?</option>
              {[...products.values()]
                .filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn"
                disabled={!pick}
                onClick={() => void onMap(box.gtin, pick)}
              >
                Save and use
              </button>
              <Link
                href="/setup/products"
                className="btn ghost"
                target="_blank"
              >
                Add a new product in Setup
              </Link>
              <button type="button" className="btn ghost" onClick={onCancel}>
                Cancel
              </button>
            </div>
            <p className="small muted m-0">
              Every box with this GTIN will be this product from now on.
            </p>
          </div>
        ))}

      {s.kind === "off-order" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel, wrong box
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() =>
              onAnswer({ addOffOrder: true, productId: s.productId })
            }
          >
            Add it to this order anyway
          </button>
        </div>
      )}

      {s.kind === "need-lot" && (
        <>
          <LotForm label="Lot from the label" save="Save box" autoFocus onSave={(lot) => onAnswer({ lot, productId: s.productId })} onCancel={onCancel} />
          <p className="small muted m-0 mt-1">
            Later boxes of this product packed the same day fill this in by
            themselves.
          </p>
        </>
      )}

      {s.kind === "need-day-lot" && (
        <>
          <LotForm label="Today's lot" save="Save today's lot" autoFocus onSave={(lot) => void onDayLot(lot)} onCancel={onCancel} />
          <p className="small muted m-0 mt-1">Every box packed today uses it. Freezer boxes keep their own lot.</p>
        </>
      )}
    </div>
  );
}

/** Boxes scanned or typed, newest first: who, which pallet. Admins can fix a lot. */
function RecentBoxes({
  title,
  boxes,
  products,
  pallets,
  isAdmin,
  canPack,
  db,
  onChanged,
  onMove,
}: {
  title: string;
  boxes: (PackWeight & { who?: string })[];
  products: Map<string, PackProduct>;
  pallets: { id: string; tag: string; status: string }[];
  isAdmin: boolean;
  canPack: boolean;
  db: SupabaseClient;
  onChanged: () => void;
  onMove: (w: PackWeight) => void;
}) {
  const toast = useToast();
  // A store's boxes include ones typed in (weigh panel, Type in from paper), so they can be moved to a pallet (11/9/26).
  const list = boxes.slice().sort((a, b) => b.at.localeCompare(a.at));
  if (!list.length) return null;
  const tag = (id: string | null) =>
    id ? pallets.find((p) => p.id === id)?.tag : undefined;
  return (
    <div className="panel mt-3">
      <h3>{title}</h3>
      <ul className="m-0 mt-2 list-none p-0">
        {list.map((w) => (
          <li
            key={w.id}
            className="flex flex-wrap items-center gap-2 border-b border-line py-2"
          >
            <span className="flex-1">
              {tag(w.pallet_id) && <b>{tag(w.pallet_id)} · </b>}
              {w.who && <>{w.who} · </>}
              {w.label_no != null ? <>Label {w.label_no} · </> : null}
              {boxName(w.product_id, products)} ·{" "}
              {fmt(w.weight)} lb{w.source === "weigh" && " · typed in"}
              {w.lot ? <> · Lot {w.lot}</> : <b> · no lot</b>}
              {!w.pallet_id && <b> · no pallet</b>}
              {w.case_no && (
                <span className="small muted"> · case {w.case_no}</span>
              )}
              {w.source === "manual" && (
                <span className="small muted"> · typed</span>
              )}
            </span>
            {isLocal(w) && <span className="small muted">on this phone</span>}
            {canPack && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => onMove(w)}
              >
                Move
              </button>
            )}
            {/* Typed-in boxes too: they have no lot until someone sets one (11/17/26). */}
            {isAdmin && !isLocal(w) && (
              <button
                type="button"
                className="copy text-[.9rem]"
                onClick={() => {
                  const v = window.prompt(
                    `New lot for this box (now ${w.lot ?? "none"}):`,
                    w.lot ?? "",
                  );
                  if (v == null || v.trim() === (w.lot ?? "")) return;
                  if (!LOT_PATTERN.test(v.trim()))
                    return toast("A lot is 6 digits.");
                  void setBoxLot(db, w.id, v.trim()).then((e) => {
                    if (e) toast(`Couldn't change it: ${e}`);
                    else toast("Lot changed");
                    onChanged();
                  });
                }}
              >
                Change lot
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A label that won't scan: product, weight, and lot by hand, with an optional photo. Then it's routed like a scan. */
function ManualBox({
  products,
  onOrder,
  week,
  dayLot,
  onClose,
  onReady,
}: {
  products: Map<string, PackProduct>;
  /** The locked customer's products, listed first; null when routing. */
  onOrder: string[] | null;
  week: string;
  /** The day's lot, filled in to start with (12/21/26). */
  dayLot: string | null;
  onClose: () => void;
  onReady: (base: Base) => void;
}) {
  const active = [...products.values()].filter((p) => p.active);
  const first = onOrder ? active.filter((p) => onOrder.includes(p.id)) : active;
  const rest = onOrder ? active.filter((p) => !onOrder.includes(p.id)) : [];
  const [productId, setProductId] = useState(first[0]?.id ?? "");
  const [weight, setWeight] = useState("");
  const [lot, setLot] = useState(dayLot ?? "");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const ok = !!productId && num(weight) > 0 && LOT_PATTERN.test(lot);

  async function next() {
    setBusy(true);
    const clientId = crypto.randomUUID();
    // The photo is kept on the phone with the box and uploads first.
    const photoPath = photo ? `${week}/${clientId}.jpg` : null;
    const blob = photo ? await shrink(photo) : null;
    setBusy(false);
    onReady({
      productId,
      upload: {
        client_id: clientId,
        product_id: productId,
        source: "manual",
        weight: num(weight),
        lot,
        photo_path: photoPath,
        scanned_at: new Date().toISOString(),
      },
      photo: blob && photoPath ? { path: photoPath, blob } : undefined,
      warnings: [],
      serialKey: null,
    });
  }

  return (
    <Sheet title="Label won't scan" onClose={onClose}>
      <p className="small muted -mt-2">
        Type what&apos;s printed on the label.
      </p>
      <label className="lbl" htmlFor="mb-product">
        Product
      </label>
      <select
        id="mb-product"
        className="field big"
        value={productId}
        onChange={(e) => setProductId(e.target.value)}
      >
        {first.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        {rest.length > 0 && (
          <optgroup label="Not on this order">
            {rest.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <label className="lbl" htmlFor="mb-weight">
        Net weight (lb)
      </label>
      <input
        id="mb-weight"
        className="field big num"
        inputMode="decimal"
        value={weight}
        onChange={(e) => setWeight(e.target.value.replace(/[^0-9.]/g, ""))}
      />
      <label className="lbl" htmlFor="mb-lot">
        Lot (6 digits)
      </label>
      <input
        id="mb-lot"
        className="field big num"
        inputMode="numeric"
        maxLength={6}
        value={lot}
        onChange={(e) => setLot(e.target.value.replace(/\D/g, "").slice(0, 6))}
      />
      {dayLot && lot === dayLot && <p className="small muted m-0 mt-1">This is today&apos;s lot. If the label says something else, change it.</p>}
      <label className="lbl" htmlFor="mb-photo">
        Photo of the label (optional)
      </label>
      <input
        id="mb-photo"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
      />
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          className="btn"
          disabled={!ok || busy}
          onClick={() => void next()}
        >
          {busy ? "One moment..." : "Next: where it goes"}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

/** Shrink a phone photo to about 1280 px JPEG before upload. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res) =>
      c.toBlob((b) => res(b ?? file), "image/jpeg", 0.7),
    );
  } catch {
    return file;
  }
}
