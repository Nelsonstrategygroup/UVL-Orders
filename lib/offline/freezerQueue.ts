// The freezer copy on the phone, with everything still waiting to upload put
// on top (Add to freezer and counts work with no signal, 11/20/26). Pure.

import type { CountItem } from "../calc/freezer";
import { lastTake, type TakenBox } from "../calc/boxStatus";
import { NO_SCAN_COPY, type FreezerBoxRow, type FreezerBundle, type HeldBox, type ScanCopy } from "../db/freezer";
import { pacificDate } from "../dates";
import type { Queued } from "./outbox";

export const isLocalBox = (b: Pick<FreezerBoxRow, "id">) => b.id.startsWith("local:");

export function applyFreezerQueue(b: FreezerBundle, queue: Queued[]): FreezerBundle & { scan: ScanCopy; waitingCount: number; waitingAdds: number } {
  const waiting = queue.filter((q) => !q.stuck);
  const boxes = [...b.boxes];
  const onHand = { ...b.onHand };
  const gtins = [...b.gtins];
  const held = [...b.held];
  const copy = b.scan ?? NO_SCAN_COPY;
  const takes = [...copy.takes];
  const loose = [...copy.loose];
  const grinds = [...copy.grinds];
  const add = (id: string, qty: number) => (onHand[id] = Math.round(((onHand[id] ?? 0) + qty) * 1000) / 1000);
  /** Its own record goes back in (12/29/26). */
  const restore = (t: TakenBox) => {
    const i = takes.findIndex((x) => x.id === t.id || (!!t.client_id && x.client_id === t.client_id));
    if (i < 0) return;
    const was = takes.splice(i, 1)[0];
    const j = boxes.findIndex((x) => x.id === was.box.id || (!!was.box.client_id && x.client_id === was.box.client_id));
    if (j >= 0) boxes[j] = { ...boxes[j], qty_left: boxes[j].qty_left + was.qty };
    else boxes.push({ ...was.box, qty_left: was.qty });
    add(was.box.product_id, was.qty);
  };
  /** Freezer boxes packed on this phone, by the packing box's id. */
  const packedHere = new Map<string, FreezerBoxRow>();
  let count = b.count;
  const items: CountItem[] = [...b.items];
  let waitingCount = 0;
  let waitingAdds = 0;
  for (const q of waiting) {
    const a = q.action;
    if (a.type === "box-to-freezer") {
      const i = loose.findIndex((x) => (a.weight_id && x.weightId === a.weight_id) || (a.weight_client_id && x.clientId === a.weight_client_id));
      const l = i >= 0 ? loose.splice(i, 1)[0] : null;
      const t = l && (takes.find((x) => x.packing_weight_id === l.weightId) ?? lastTake(takes, l.gtin, l.serial));
      // It came from the freezer: the same record goes back, not a new box.
      if (t) {
        waitingAdds++;
        restore(t);
        continue;
      }
    }
    if (a.type === "freezer-take") {
      waitingAdds++;
      if (a.grind && !grinds.some((g) => g.id === a.grind!.id))
        grinds.unshift({ id: a.grind.id, going_into: a.grind.into, note: a.grind.note, started_at: a.at, started_by_name: a.by });
      if (takes.some((t) => t.client_id === a.client_id)) continue;
      const i = boxes.findIndex((x) => x.id === a.box.id || (!!a.box.client_id && x.client_id === a.box.client_id));
      if (i < 0) continue;
      const box = { ...boxes[i], lot: boxes[i].lot ?? a.lot };
      boxes.splice(i, 1);
      add(box.product_id, -box.qty_left);
      takes.push({
        id: `local:${a.client_id}`,
        client_id: a.client_id,
        reason: a.reason,
        note: a.note,
        qty: box.qty_left,
        taken_on: pacificDate(a.at),
        created_at: a.at,
        by: a.by,
        packing_weight_id: null,
        half_whole_order_id: null,
        source_log_id: null,
        grind_id: a.grind?.id ?? null,
        into: a.grind?.into ?? null,
        box: { ...box, qty_left: 0 },
      });
    } else if (a.type === "freezer-put-back") {
      waitingAdds++;
      if (a.take.reason !== "sold") restore(a.take);
      else {
        const i = takes.findIndex((x) => x.id === a.take.id || (!!a.take.client_id && x.client_id === a.take.client_id));
        if (i >= 0) takes.splice(i, 1);
        if (boxes.some((x) => x.client_id === a.client_id)) continue;
        const box = a.take.box;
        boxes.push({ ...box, id: `local:${a.client_id}`, client_id: a.client_id, qty: a.take.qty, qty_left: a.take.qty, reason: "returned", note: "Came back from a sale", added_on: pacificDate(a.at), week_id: "", counts_as_income: false, created_at: a.at });
        add(box.product_id, a.take.qty);
      }
    } else if (a.type === "grind-note") {
      const i = grinds.findIndex((g) => g.id === a.id);
      if (i >= 0) grinds[i] = { ...grinds[i], note: a.note };
    } else if (a.type === "box") {
      // Packed on this phone, not uploaded yet.
      const x = a.box;
      if (!x.gtin || !x.serial || held.some((h) => h.clientId === x.client_id) || loose.some((l) => l.clientId === x.client_id)) continue;
      const i = boxes.findIndex((f) => f.gtin === x.gtin && f.serial === x.serial);
      if (i >= 0) {
        packedHere.set(x.client_id, boxes[i]);
        add(boxes[i].product_id, -boxes[i].qty_left);
        boxes.splice(i, 1);
      }
      const at = x.scanned_at ?? q.queuedAt;
      const o = x.order_id ? copy.orders[x.order_id] : undefined;
      if (x.order_id)
        held.push({ gtin: x.gtin, serial: x.serial, customer: o?.customer ?? "a customer", week_id: o?.week ?? "", clientId: x.client_id, weightId: `local:${x.client_id}`, productId: x.product_id, weight: x.weight, lot: x.lot, packDate: x.pack_date ?? null, at, pallet: x.pallet_id ? (copy.pallets[x.pallet_id] ?? null) : null });
      else loose.push({ weightId: `local:${x.client_id}`, clientId: x.client_id, gtin: x.gtin, serial: x.serial, productId: x.product_id, weight: x.weight, lot: x.lot, packDate: x.pack_date ?? null, caseNo: x.case_no ?? null, week: "", at });
    } else if (a.type === "weight-remove") {
      const hit = (h: HeldBox) => (!!a.weight_id && h.weightId === a.weight_id) || (!!a.client_id && h.clientId === a.client_id);
      const i = held.findIndex(hit);
      if (i < 0) continue;
      const h = held.splice(i, 1)[0];
      const t = takes.find((x) => x.packing_weight_id === h.weightId);
      const box = packedHere.get(h.clientId ?? "");
      // A freezer box taken off its order is back in the freezer.
      if (t) restore(t);
      else if (box) {
        boxes.push(box);
        add(box.product_id, box.qty_left);
      }
    } else if (a.type === "weight-move") {
      const hit = (h: { weightId?: string; clientId?: string | null }) => (!!a.weight_id && h.weightId === a.weight_id) || (!!a.client_id && h.clientId === a.client_id);
      const o = a.order_id ? copy.orders[a.order_id] : undefined;
      const i = held.findIndex(hit);
      const j = loose.findIndex(hit);
      const h = i >= 0 ? held.splice(i, 1)[0] : null;
      const l = j >= 0 ? loose.splice(j, 1)[0] : null;
      const pallet = a.pallet_id ? (copy.pallets[a.pallet_id] ?? null) : null;
      if (a.order_id && (h || l))
        held.push({ ...(h ?? { gtin: l!.gtin, serial: l!.serial, weightId: l!.weightId, clientId: l!.clientId, productId: l!.productId, weight: l!.weight, lot: l!.lot, packDate: l!.packDate, at: l!.at }), customer: o?.customer ?? "a customer", week_id: o?.week ?? h?.week_id ?? "", pallet });
      else if (l) loose.push(l);
      else if (h) loose.push({ weightId: h.weightId ?? "", clientId: h.clientId ?? null, gtin: h.gtin, serial: h.serial, productId: h.productId ?? "", weight: h.weight ?? 0, lot: h.lot ?? null, packDate: h.packDate ?? null, caseNo: null, week: h.week_id, at: h.at ?? q.queuedAt });
    } else if (a.type === "freezer-add" || a.type === "box-to-freezer") {
      waitingAdds++;
      if (boxes.some((x) => x.client_id === a.box.client_id)) continue;
      const x = a.box;
      boxes.push({
        id: `local:${x.client_id}`,
        client_id: x.client_id,
        product_id: x.product_id,
        qty: x.qty,
        qty_left: x.qty,
        weight_lb: x.weight_lb,
        gtin: x.gtin,
        serial: x.serial,
        serial_date: x.serial_date,
        case_no: x.case_no,
        pack_date: x.pack_date,
        lot: x.lot,
        product_confirmed: x.product_confirmed,
        source: x.source,
        reason: x.reason,
        note: x.note,
        added_on: x.added_on,
        week_id: x.week_id ?? "",
        counts_as_income: x.counts_as_income,
        created_by: null,
        created_at: x.at,
        count_in_box: x.count_in_box ?? null,
      });
      onHand[x.product_id] = (onHand[x.product_id] ?? 0) + x.qty;
    } else if (a.type === "box-return") {
      // Back in stock straight away, and no longer packed for the customer.
      waitingAdds++;
      const i = held.findIndex((h) => h.weightId === a.box.weightId);
      if (i >= 0) held.splice(i, 1);
      if (boxes.some((x) => x.client_id === a.client_id)) continue;
      boxes.push({
        id: `local:${a.client_id}`,
        client_id: a.client_id,
        product_id: a.box.productId,
        qty: a.qty,
        qty_left: a.qty,
        weight_lb: a.box.weight,
        gtin: a.box.gtin,
        serial: a.box.serial,
        serial_date: null,
        case_no: null,
        pack_date: a.box.packDate,
        lot: a.box.lot,
        product_confirmed: true,
        source: "scan",
        reason: "returned",
        note: `From ${a.box.customer}`,
        added_on: pacificDate(a.at),
        week_id: "",
        counts_as_income: false,
        created_by: null,
        created_at: a.at,
        count_in_box: a.count_in_box,
      });
      onHand[a.box.productId] = (onHand[a.box.productId] ?? 0) + a.qty;
    } else if (a.type === "freezer-remove") {
      const i = boxes.findIndex((x) => x.client_id === a.client_id);
      if (i >= 0) {
        onHand[boxes[i].product_id] = (onHand[boxes[i].product_id] ?? 0) - boxes[i].qty_left;
        boxes.splice(i, 1);
      }
    } else if (a.type === "gtin-map") {
      const i = gtins.findIndex((g) => g.gtin === a.gtin);
      if (i >= 0) gtins[i] = { gtin: a.gtin, product_id: a.product_id };
      else gtins.push({ gtin: a.gtin, product_id: a.product_id });
    } else if (a.type === "count-start") {
      waitingCount++;
      if (!count || count.id !== a.count.id)
        count = {
          ...a.count,
          status: "open",
          note: "",
          started_by: null,
          started_at: q.queuedAt,
          applied_by: null,
          applied_at: null,
          applied_anyway: false,
          results: null,
        };
    } else if (a.type === "count-item") {
      waitingCount++;
      if (!items.some((i) => i.id === a.item.id))
        items.push({
          id: a.item.id,
          kind: a.item.kind,
          product_id: a.item.product_id,
          qty: a.item.qty,
          weight_lb: a.item.weight_lb,
          gtin: a.item.gtin,
          serial: a.item.serial,
          lot: a.item.lot,
          pack_date: a.item.pack_date,
          product_confirmed: a.item.product_confirmed,
          decision: a.item.decision,
          voided: false,
          scanned_at: a.item.scanned_at,
          device_id: a.item.device_id,
          count_in_box: a.item.count_in_box ?? null,
        });
    } else if (a.type === "count-item-set") {
      waitingCount++;
      const i = items.findIndex((x) => x.id === a.id);
      if (i >= 0) items[i] = { ...items[i], ...a.patch } as CountItem;
    }
  }
  // Items of a count that's no longer the open one (another phone applied it) aren't shown.
  const shownItems = count ? items : [];
  return { ...b, boxes, onHand, gtins, held, scan: { ...copy, takes, loose, grinds }, count, items: shownItems, waitingCount, waitingAdds };
}
