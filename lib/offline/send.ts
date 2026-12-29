// Uploading one outbox action to Supabase (SPEC 11.7), and sorting the result
// into: done, no signal (try later), login ran out, or refused (kept, shown).
// Every write is safe to repeat: weights and boxes carry the phone's client_id,
// marks and pallet notes are "set to this", GTINs and pallets are upserts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { recordBox } from "../db/scanning";
import { pacificDate } from "../dates";
import { olderThanCopy } from "../scan/lookup";
import { isAuthError, isNetworkError, sourceOf, type Action, type Outcome } from "./outbox";
import { SOURCE_HEADER } from "../db/source";

type PgError = { message: string; code?: string; status?: number } | null;

const TIMEOUT_MS = 15000;

function classify(error: PgError, status?: number): Outcome {
  if (!error) return { kind: "done" };
  if (isNetworkError(error.message)) return { kind: "network" };
  if (isAuthError(error.message, status ?? error.status)) return { kind: "auth" };
  return { kind: "refused", message: error.message };
}

/** A slow upload in a dead spot counts as no signal; the action stays and is retried. */
function withTimeout<T>(p: PromiseLike<T>): Promise<T> {
  return Promise.race([
    Promise.resolve(p),
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("The request timed out")), TIMEOUT_MS)),
  ]);
}

export async function sendAction(db: SupabaseClient, a: Action): Promise<Outcome> {
  // Which screen or action it came from, for the audit log (11/10/26).
  const src = sourceOf(a);
  switch (a.type) {
    case "weight-add": {
      const r = await withTimeout(
        db.from("packing_weights").upsert(
          {
            client_id: a.client_id,
            order_id: a.order_id,
            product_id: a.product_id,
            weight: a.weight,
            box_no: a.box_no,
            slot: a.slot ?? null,
            label_no: a.label_no ?? null,
            pallet_id: a.pallet_id ?? null,
          },
          { onConflict: "client_id", ignoreDuplicates: true },
        ).setHeader(SOURCE_HEADER, src),
      );
      // The order was deleted while the phone was offline.
      if (r.error?.code === "23503") return { kind: "done", note: "A weight was for an order that no longer exists. Kathy should check it." };
      return classify(r.error, r.status);
    }
    case "weight-unassigned": {
      // No store and no lot: weighed and typed in from paper, like the other paper weights (a scanned box needs a lot).
      const r = await withTimeout(
        db.from("packing_weights").upsert(
          { client_id: a.client_id, order_id: null, week_id: a.week_id, product_id: a.product_id, weight: a.weight, route: "unassigned" },
          { onConflict: "client_id", ignoreDuplicates: true },
        ).setHeader(SOURCE_HEADER, src),
      );
      return classify(r.error, r.status);
    }
    case "weight-edit": {
      let query = db.from("packing_weights").update({ weight: a.weight, label_no: a.label_no });
      query = a.weight_id ? query.eq("id", a.weight_id) : query.eq("client_id", a.client_id ?? "");
      const r = await withTimeout(query.setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "weight-extra-ok": {
      let query = db.from("packing_weights").update({ extra_ok_by: a.ok ? a.by : null, extra_ok_at: a.ok ? a.at : null });
      query = a.weight_id ? query.eq("id", a.weight_id) : query.eq("client_id", a.client_id ?? "");
      const r = await withTimeout(query.setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "weight-move": {
      let query = db.from("packing_weights").update({
        order_id: a.order_id,
        week_id: a.order_id ? null : a.week_id,
        pallet_id: a.pallet_id,
        slot: a.slot,
        label_no: a.label_no,
        off_order: a.off_order,
      });
      query = a.weight_id ? query.eq("id", a.weight_id) : query.eq("client_id", a.client_id ?? "");
      const r = await withTimeout(query.setHeader(SOURCE_HEADER, src));
      // The store's order was deleted meanwhile.
      if (r.error?.code === "23503") return { kind: "done", note: "A box was moved to an order that no longer exists. Kathy should check it." };
      return classify(r.error, r.status);
    }
    case "weight-pallet": {
      let query = db.from("packing_weights").update({ pallet_id: a.pallet_id });
      query = a.weight_id ? query.eq("id", a.weight_id) : query.eq("client_id", a.client_id ?? "");
      const r = await withTimeout(query.setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "weight-remove": {
      // A full copy first (deleted_records, 12/7/26), so a removed box can be put back.
      const del = await withTimeout(
        db.rpc("delete_box", { p_box: a.weight_id ?? null, p_client_id: a.weight_id ? null : (a.client_id ?? null), p_reason: src || null }),
      );
      const freezerBox = del.error?.message?.includes("came out of the freezer");
      // Before the migration (no delete_box), and for a box from the freezer (removing it puts it back there): as before.
      if (!del.error || (!freezerBox && del.error.code !== "PGRST202")) return classify(del.error, del.status);
      let query = db.from("packing_weights").delete();
      query = a.weight_id ? query.eq("id", a.weight_id) : query.eq("client_id", a.client_id ?? "");
      const r = await withTimeout(query.setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "mark": {
      const m = a.mark;
      const r = await withTimeout(
        db.from("packing_lines").upsert(
          {
            order_id: a.order_id,
            product_id: a.product_id,
            packed_qty: m.count,
            shorted: m.shorted,
            flagged: m.flagged,
            flag_note: m.flagNote,
          },
          { onConflict: "order_id,product_id" },
        ).setHeader(SOURCE_HEADER, src),
      );
      if (r.error?.code === "23503") return { kind: "done", note: "A mark was for an order that no longer exists." };
      return classify(r.error, r.status);
    }
    case "pallet-text": {
      const r = await withTimeout(db.from("packing_orders").upsert({ order_id: a.order_id, pallet: a.pallet }, { onConflict: "order_id" }).setHeader(SOURCE_HEADER, src));
      if (r.error?.code === "23503") return { kind: "done" };
      return classify(r.error, r.status);
    }
    case "gtin-map": {
      const r = await withTimeout(db.from("gtin_products").upsert({ gtin: a.gtin, product_id: a.product_id }, { onConflict: "gtin" }).setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "day-lot": {
      const r = await withTimeout(
        db.from("day_lots").upsert({ id: a.id, day: a.day, lot: a.lot, set_at: a.set_at }, { onConflict: "id", ignoreDuplicates: true }).setHeader(SOURCE_HEADER, src),
      );
      return classify(r.error, r.status);
    }
    case "pallet-add": {
      const r = await withTimeout(
        db
          .from("pallets")
          .upsert({ id: a.id, week_id: a.week_id, ship_date: a.ship_date, number: a.number, label: a.label }, { onConflict: "id", ignoreDuplicates: true }).setHeader(SOURCE_HEADER, src),
      );
      return classify(r.error, r.status);
    }
    case "pallet-start": {
      const r = await withTimeout(
        db.rpc("start_pallet", {
          p: { id: a.id, week_id: a.week_id, tag: a.tag, ship_to_customer_id: a.ship_to_customer_id, ship_to_point_id: a.ship_to_point_id, route_id: a.route_id ?? null, status: a.status ?? "open" },
        }).setHeader(SOURCE_HEADER, src),
      );
      return classify(r.error, r.status);
    }
    case "pallet-customer": {
      // One pallet per customer a week: take it off the week's other pallets first.
      const week = await withTimeout(db.from("pallets").select("id").eq("week_id", a.week_id));
      if (week.error) return classify(week.error, week.status);
      const ids = ((week.data ?? []) as { id: string }[]).map((p) => p.id);
      if (ids.length) {
        const off = await withTimeout(db.from("pallet_customers").delete().eq("customer_id", a.customer_id).in("pallet_id", ids).setHeader(SOURCE_HEADER, src));
        if (off.error) return classify(off.error, off.status);
      }
      if (!a.on) return { kind: "done" };
      const r = await withTimeout(db.from("pallet_customers").upsert({ pallet_id: a.pallet_id, customer_id: a.customer_id }, { onConflict: "pallet_id,customer_id", ignoreDuplicates: true }).setHeader(SOURCE_HEADER, src));
      // The pallet was deleted meanwhile.
      if (r.error?.code === "23503") return { kind: "done" };
      return classify(r.error, r.status);
    }
    case "pallet-delete": {
      // Only an empty pallet: a box may have gone on it from another phone meanwhile.
      const used = await withTimeout(db.from("packing_weights").select("id", { count: "exact", head: true }).eq("pallet_id", a.id));
      if (used.error) return classify(used.error, used.status);
      if ((used.count ?? 0) > 0) return { kind: "done", note: `${a.tag} has boxes on it now, so it wasn't deleted.` };
      const r = await withTimeout(db.from("pallets").delete().eq("id", a.id).setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "pallet-status": {
      const r = await withTimeout(db.from("pallets").update({ status: a.status }).eq("id", a.id).setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "box": {
      if (a.photo) {
        const up = await withTimeout(
          db.storage.from("box-photos").upload(a.photo.path, a.photo.blob, { contentType: a.photo.blob.type || "image/jpeg", upsert: false }),
        );
        // Sent before, then the signal dropped: the photo is already there.
        if (up.error && !/exists|duplicate/i.test(up.error.message)) {
          const o = classify({ message: up.error.message });
          if (o.kind !== "refused") return o;
          // The photo was refused; save the box without it rather than lose the box.
          a = { ...a, box: { ...a.box, photo_path: null }, photo: undefined };
        }
      }
      const r = await withTimeout(recordBox(db, a.box, src));
      if (r.status === "saved" || r.status === "already") return { kind: "done" };
      if (r.status === "duplicate")
        return { kind: "done", note: `A scan wasn't saved: its label was already used for ${r.customer}. It's listed at the top of Packing.` };
      if (r.status === "gone") return { kind: "done", note: "A box was for an order that no longer exists. Kathy will see it." };
      return classify({ message: r.message });
    }
    case "freezer-add": {
      const { at: _at, ...box } = a.box;
      const r = await withTimeout(db.rpc("add_to_freezer", { p: box }).setHeader(SOURCE_HEADER, src));
      // Packed for a customer long ago, scanned with no signal (12/29/26): kept on the phone, so it's still there to be returned.
      if (r.error?.code === "23505" && / is packed for /.test(r.error.message) && olderThanCopy(box.pack_date, pacificDate(_at)))
        return { kind: "refused", message: `${r.error.message} If it shipped and came back, scan it again and tap Return to inventory. Then remove this.` };
      // Already in the freezer, or packed for a customer (another phone, or since): nothing to add.
      if (r.error?.code === "23505") return { kind: "done", note: `Not added to the freezer: ${r.error.message}` };
      return classify(r.error, r.status);
    }
    case "box-to-freezer": {
      const r = await withTimeout(
        db
          .rpc("put_box_in_freezer", {
            p: { weight_id: a.weight_id ?? null, weight_client_id: a.weight_client_id ?? null, client_id: a.box.client_id, qty: a.box.qty, count_in_box: a.box.count_in_box ?? null, note: a.box.note },
          })
          .setHeader(SOURCE_HEADER, src),
      );
      // Gone from Packing, or put on a store since (another phone): nothing to move.
      if (r.error?.code === "P0002" || r.error?.code === "55000") return { kind: "done", note: `Not put in the freezer: ${r.error.message}` };
      return classify(r.error, r.status);
    }
    case "box-return": {
      const r = await withTimeout(
        db
          .rpc("return_box_to_inventory", { p: { client_id: a.client_id, weight_id: a.box.weightId, count_in_box: a.count_in_box, at: a.at } })
          .setHeader(SOURCE_HEADER, src),
      );
      // Returned already (another phone), gone, or not shipped: nothing to do.
      if (r.error && ["23505", "P0002", "55000"].includes(r.error.code)) return { kind: "done", note: `Not returned to inventory: ${r.error.message}` };
      return classify(r.error, r.status);
    }
    case "freezer-take": {
      const r = await withTimeout(
        db
          .rpc("take_from_freezer", {
            p: {
              client_id: a.client_id,
              // Added on this phone too: the server knows it by the phone's id.
              ...(a.box.id.startsWith("local:") ? { box_client_id: a.box.client_id } : { box_id: a.box.id }),
              reason: a.reason,
              note: a.note,
              lot: a.lot,
              grind: a.grind,
              release: a.release,
              at: a.at,
            },
          })
          .setHeader(SOURCE_HEADER, src),
      );
      return classify(r.error, r.status);
    }
    case "freezer-put-back": {
      const r = await withTimeout(
        db
          .rpc("put_back_in_freezer", {
            p: {
              client_id: a.client_id,
              ...(a.take.id.startsWith("local:") ? { take_client_id: a.take.client_id } : { take_id: a.take.id }),
              came_back: a.take.reason === "sold",
              at: a.at,
            },
          })
          .setHeader(SOURCE_HEADER, src),
      );
      // Back already, from another phone: it's where it should be.
      if (r.error?.code === "23505") return { kind: "done", note: r.error.message };
      return classify(r.error, r.status);
    }
    case "grind-note": {
      const r = await withTimeout(db.rpc("set_grind_note", { p_id: a.id, p_note: a.note }).setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "freezer-label": {
      const { type: _t, ...p } = a;
      void _t;
      const r = await withTimeout(db.rpc("label_freezer_box", { p }).setHeader(SOURCE_HEADER, src));
      // Gone, taken out or labelled since (another phone): the box is saved as usual.
      if (r.error && ["P0002", "55000", "23505"].includes(r.error.code ?? ""))
        return { kind: "done", note: `A freezer box wasn't matched: ${r.error.message}` };
      return classify(r.error, r.status);
    }
    case "freezer-skip": {
      const r = await withTimeout(db.rpc("record_freezer_skip", { p_client_id: a.client_id, p_box_id: a.box_id }).setHeader(SOURCE_HEADER, src));
      // The box didn't save (a duplicate, say), or the database is from before 12/13/26: nothing to note.
      if (r.error && ["P0002", "PGRST202", "42883"].includes(r.error.code ?? ""))
        return { kind: "done", note: `A newer freezer box wasn't noted: ${r.error.message}` };
      return classify(r.error, r.status);
    }
    case "freezer-remove": {
      const found = await withTimeout(db.from("freezer_boxes").select("id").eq("client_id", a.client_id).maybeSingle());
      if (found.error) return classify(found.error, found.status);
      if (!found.data) return { kind: "done" };
      const r = await withTimeout(db.rpc("remove_freezer_box", { p_id: found.data.id }).setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
    case "count-start": {
      const r = await withTimeout(
        db.from("freezer_counts").upsert({ ...a.count, status: "open" }, { onConflict: "id", ignoreDuplicates: true }).setHeader(SOURCE_HEADER, src),
      );
      if (r.error?.code === "23505")
        return { kind: "refused", message: "Another freezer count is already open. Finish or throw away that one first." };
      return classify(r.error, r.status);
    }
    case "count-item": {
      const r = await withTimeout(
        db.from("freezer_count_items").upsert(a.item, { onConflict: "id", ignoreDuplicates: true }).setHeader(SOURCE_HEADER, src),
      );
      // The same box counted on another phone: it's counted once.
      if (r.error?.code === "23505") return { kind: "done" };
      return classify(r.error, r.status);
    }
    case "count-item-set": {
      const r = await withTimeout(db.from("freezer_count_items").update(a.patch).eq("id", a.id).setHeader(SOURCE_HEADER, src));
      return classify(r.error, r.status);
    }
  }
}
